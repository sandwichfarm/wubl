import { afterEach, expect, it, vi } from 'vitest';
import { deviceFlow } from '../../../tests/fixtures/device-flow.ts';
import { legacyDeviceApi, type ChannelHandle, type FlowValue } from '../src/index.ts';

afterEach(() => { vi.unstubAllGlobals(); });

function initial() {
  const { api, connect } = deviceFlow<FlowValue>();
  const onLegacyHello = vi.fn(), onViolation = vi.fn();
  const legacy = legacyDeviceApi(api, { onLegacyHello, onViolation });
  expect(api.onOpened).not.toHaveBeenCalled();
  let channel!: ChannelHandle;
  const subscription = legacy.channel.onOpened((handle) => { channel = handle; });
  const session = connect('old');
  return { ...session, onLegacyHello, onViolation, channel, subscription };
}

const payload = { type: 'render', t0: 12, frames: 2, events: [] };
const pull = { id: 'one', start: 12, length: 2, payload };

it('uses only the host-opened flow for a previous SDK, annotates its hello and snapshots borrowed f32', () => {
  const { channel, handle, replies, onLegacyHello, onViolation, send, pull: render } = initial();
  expect(channel).toMatchObject({ id: 'old', peer: 'shell' });
  const hello = { type: 'hello', protocol: '0.3.0', transport: 'flow', optional: undefined };
  channel.emit(hello);
  expect(hello.transport).toBe('flow');
  expect(replies[0]).toStrictEqual({ type: 'hello', protocol: '0.3.0', transport: 'legacy' });
  expect(onLegacyHello).toHaveBeenCalledOnce();
  const scratch = new Float32Array(4);
  const events = vi.fn();
  channel.on(events);
  channel.on(({ payload: value }) => {
    if ((value as { type: string }).type === 'render') {
      scratch.fill(0.375);
      channel.emit({ type: 'block', t0: 12, frames: 2, pcm: scratch });
      scratch.fill(-1);
    } else channel.emit({ type: 'ready' });
  });
  const configure = { type: 'configure', encoding: 'f32' };
  send(configure);
  send(payload);
  expect(events).toHaveBeenCalledExactlyOnceWith({ channelId: 'old', sender: 'shell', payload: configure });
  render(pull);
  expect(handle.signal).toHaveBeenCalledTimes(2);
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('one', expect.objectContaining({ type: 'block' }));
  expect(replies[2]).toStrictEqual({ type: 'block', t0: 12, frames: 2, pcm: new Float32Array(4).fill(0.375) });
  expect(scratch.byteLength).toBe(16);
  expect(onViolation).not.toHaveBeenCalled();
});

it('binds only the synchronous answer for each pull, including on repeated intervals and historical i16b64', () => {
  const { channel, handle, onViolation, pull: render } = initial();
  const block = { type: 'block', t0: 12, frames: 2, pcm: 'AAAAAAAAAAA=' };
  channel.emit(block);
  channel.on(() => {
    channel.emit({ ...block, t0: 0 });
    channel.emit({ ...block, frames: 1 });
    channel.emit(block);
    channel.emit(block);
  });
  render(pull);
  render({ ...pull, id: 'after-seek' });
  channel.emit(block);
  expect(handle.reply.mock.calls).toEqual([['one', block], ['after-seek', block]]);
  expect(handle.fail).not.toHaveBeenCalled();
  expect(handle.signal).not.toHaveBeenCalled();
  expect(onViolation).toHaveBeenCalledTimes(8);
});

it('declines malformed intervals, fails silent devices and drops cancelled or closed work', () => {
  const { channel, handle, cancel, pull: render, onViolation } = initial();
  const listener = vi.fn();
  const events = channel.on(listener);
  render({ ...pull, start: 13 });
  expect(listener).not.toHaveBeenCalled();
  render(pull);
  expect(handle.fail.mock.calls).toEqual([['one', 'Invalid render interval'], ['one', 'Device returned no block']]);
  events.close();
  channel.on(() => {
    cancel('cancelled');
    channel.emit({ type: 'block', t0: 12, frames: 2, pcm: new Float32Array(4) });
  });
  render({ ...pull, id: 'cancelled' });
  expect(listener).toHaveBeenCalledOnce();
  expect(onViolation).toHaveBeenCalledOnce();
  expect(handle.reply).not.toHaveBeenCalled();
  expect(handle.fail).toHaveBeenCalledTimes(2);
  const closed = vi.fn(), removed = vi.fn();
  channel.onClosed(removed).close();
  channel.onClosed(closed);
  channel.close();
  channel.emit({ type: 'hello' });
  channel.onClosed(closed);
  expect(closed.mock.calls).toEqual(Array(2).fill([{ channelId: 'old', reason: 'closed' }]));
  expect(removed).not.toHaveBeenCalled();
  expect(handle.signal).not.toHaveBeenCalled();
});

it('declines unrelated formats and unsubscribes old guest listeners independently of the flow', () => {
  const { api, connect } = deviceFlow<FlowValue>();
  const listener = vi.fn();
  const sub = legacyDeviceApi(api).channel.onOpened(listener);
  expect(connect('other', { format: 'non-device' }).handle.close).toHaveBeenCalledOnce();
  sub.close();
  connect('new');
  expect(listener).not.toHaveBeenCalled();
});

it('reports actual accepted hellos only and keeps independent signals outside the render path', () => {
  const { channel, handle, replies, cancel, onLegacyHello, pull: render } = initial();
  handle.signal.mockReturnValueOnce(false);
  channel.emit({ type: 'hello' });
  expect(onLegacyHello).not.toHaveBeenCalled();
  channel.emit(null);
  expect(replies).toEqual([null]);
  handle.reply.mockReturnValueOnce(false);
  channel.on(() => {
    cancel('previous');
    channel.emit({ type: 'block', t0: 12, frames: 2, pcm: new Float32Array(4) });
  });
  render(pull);
  expect(handle.fail).toHaveBeenCalledOnce();
  channel.close();
  channel.on(vi.fn()).close();
  expect(handle.onPull).toHaveBeenCalledOnce();
});
