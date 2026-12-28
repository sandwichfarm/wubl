import { afterEach, expect, it, vi } from 'vitest';
import { deviceFlow } from '../../../tests/fixtures/device-flow.ts';
import { legacyDeviceApi, type ChannelHandle, type FlowValue } from '../src/index.ts';
import { legacyChannel } from '../src/legacy.ts';

afterEach(() => { vi.unstubAllGlobals(); });

function initial(diagnostics = true) {
  const { api, connect } = deviceFlow<FlowValue>();
  const onLegacyHello = vi.fn(), onViolation = vi.fn();
  const legacy = legacyDeviceApi(api, { onLegacyHello, onViolation: diagnostics ? onViolation : undefined });
  expect(api.onOpened).not.toHaveBeenCalled();
  let channel!: ChannelHandle;
  const subscription = legacy.channel.onOpened((handle) => { channel = handle; });
  const session = connect('old');
  return { ...session, onLegacyHello, onViolation, channel, subscription };
}

const payload = { type: 'render', t0: 12, frames: 2, events: [] };
const pull = { id: 'one', start: 12, length: 2, payload };

function request(id: string, start: number, length = 2) {
  return { id, start, length, payload: { type: 'render', t0: start, frames: length } };
}

function blockFor({ start, length }: { start: number; length: number }, sample = 0.25) {
  return { type: 'block', t0: start, frames: length, pcm: new Float32Array(length * 2).fill(sample) };
}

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

it('binds synchronous answers to the current callback, including on repeated intervals and historical i16b64', () => {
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

it('declines malformed intervals without imposing a callback deadline and drops cancelled or closed work', () => {
  const { channel, handle, cancel, pull: render, onViolation } = initial();
  const listener = vi.fn();
  const events = channel.on(listener);
  render({ ...pull, id: 'mismatch', start: 13 });
  expect(listener).not.toHaveBeenCalled();
  render(pull);
  expect(handle.fail.mock.calls).toEqual([['mismatch', 'Invalid render interval']]);
  events.close();
  const active = vi.fn();
  channel.on(() => {
    active();
    cancel('cancelled');
    channel.emit(blockFor(request('cancelled', 20)));
  });
  render(request('cancelled', 20));
  expect(active).toHaveBeenCalledOnce();
  expect(listener).toHaveBeenCalledOnce();
  expect(onViolation).not.toHaveBeenCalled();
  expect(handle.reply).not.toHaveBeenCalled();
  expect(handle.fail).toHaveBeenCalledOnce();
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
  expect(handle.fail).not.toHaveBeenCalled();
  channel.emit(blockFor(pull));
  expect(handle.reply).toHaveBeenCalledTimes(2);
  expect(replies[1]).toEqual(blockFor(pull));
  channel.close();
  channel.on(vi.fn()).close();
  expect(handle.onPull).toHaveBeenCalledOnce();
});

it('accepts a microtask reply, cloning reusable samples when the guest emits the block', async () => {
  const { channel, handle, replies, pull: render } = initial(false);
  const block = blockFor(pull);
  channel.on(() => queueMicrotask(() => {
    channel.emit(block);
    block.pcm.fill(-1);
  }));
  render(pull);
  expect(handle.fail).not.toHaveBeenCalled();
  expect(replies).toEqual([]);
  await Promise.resolve();
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('one', block);
  expect(replies).toEqual([blockFor(pull)]);
  expect(block.pcm.byteLength).toBe(16);
});

it('matches deferred blocks by both start and length while controls continue to flow', () => {
  const { channel, handle, send, replies, pull: render } = initial(false);
  const requests = [request('first', 0), request('long', 0, 4), request('next', 4)];
  channel.on(({ payload }) => {
    if ((payload as { type: string }).type === 'state.get') channel.emit({ type: 'state', id: 'read', state: 42 });
  });
  requests.forEach(render);
  send({ type: 'state.get', id: 'read' });
  channel.emit({ type: 'param', id: 'mix', value: 0.5 });
  for (const index of [2, 0, 1]) channel.emit(blockFor(requests[index]!));
  expect(replies.slice(0, 2)).toEqual([
    { type: 'state', id: 'read', state: 42 }, { type: 'param', id: 'mix', value: 0.5 },
  ]);
  expect(handle.reply.mock.calls.map(([id]) => id)).toEqual(['next', 'first', 'long']);
  expect(handle.fail).not.toHaveBeenCalled();
});

it('cannot deliver a cancelled block to a faster repeat at the same clock', async () => {
  const { channel, handle, cancel, pull: render } = initial(false);
  const work: Array<() => void> = [];
  channel.on(() => {
    const sample = work.length ? 1 : -1;
    work.push(() => channel.emit(blockFor(pull, sample)));
  });
  render(pull);
  cancel('one');
  render({ ...pull, id: 'replacement' });
  // An old listener has no request ID and can finish newer work first.
  work[1]?.();
  work[0]!();
  expect(handle.reply).not.toHaveBeenCalled();
  expect(work).toHaveLength(1);
  await Promise.resolve();
  work[1]!();
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('replacement', blockFor(pull, 1));
  expect(handle.signal).not.toHaveBeenCalled();
});

it('serializes repeats without nesting the next render inside a borrowed buffer handoff', async () => {
  const { channel, handle, onViolation, pull: render } = initial();
  const scratch = blockFor(pull);
  const defer = channel.on(vi.fn());
  render(pull);
  render({ ...pull, id: 'same' });
  render({ ...pull, id: 'immediate' });
  defer.close();
  let deliveries = 0;
  let borrowed = true;
  channel.on(() => {
    expect(borrowed).toBe(false);
    scratch.pcm.fill(++deliveries / 2);
    channel.emit(scratch);
    channel.emit(blockFor(pull, -1));
  });
  channel.emit(scratch);
  borrowed = false;
  expect(deliveries).toBe(0);
  await Promise.resolve();
  expect(onViolation).toHaveBeenCalledTimes(2);
  expect(handle.reply.mock.calls.map(([id]) => id)).toEqual(['one', 'same', 'immediate']);
  expect(deliveries).toBe(2);
});

it('cancels waiting work before delivery and drains an old reply before a seek', async () => {
  const { channel, handle, cancel, pull: render } = initial(false);
  const sub = channel.on(vi.fn());
  render(pull);
  render({ ...pull, id: 'expired' });
  handle.onCancel.mock.calls[0]![0]({ pullId: 'one', reason: 'cancelled' });
  cancel('expired');
  render({ ...pull, id: 'deferred' });
  sub.close();
  const listener = vi.fn(() => channel.emit(blockFor(pull, 1)));
  channel.on(listener);
  render({ ...pull, id: 'immediate' });
  channel.emit(blockFor(pull, -1));
  expect(listener).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(listener).toHaveBeenCalledTimes(2);
  expect(handle.reply.mock.calls).toEqual([['deferred', blockFor(pull, 1)], ['immediate', blockFor(pull, 1)]]);
  expect(handle.signal).not.toHaveBeenCalled();
  expect(handle.fail).not.toHaveBeenCalled();
});

it('keeps controls, sample views and subsequent renders in order behind the first collision', async () => {
  const { channel, handle, send, cancel, pull: render } = initial(false);
  const seen: unknown[] = [];
  channel.on(event => seen.push(event.payload));
  const next = request('next', 14);
  const sample = { type: 'sample.load', pcm: new Float32Array(2), bytes: new ArrayBuffer(4) };
  render(pull);
  cancel('one');
  render({ ...pull, id: 'same' });
  send(sample);
  send(null);
  render(next);
  await Promise.resolve();
  expect(seen).toEqual([payload]);
  channel.emit(blockFor(pull));
  await Promise.resolve();
  expect(seen).toEqual([payload, payload, sample, null, next.payload]);
  channel.emit(blockFor(next));
  channel.emit(blockFor(pull));
  expect(handle.reply.mock.calls.map(([id]) => id)).toEqual(['next', 'same']);
});

it('keeps a cancelled clock reserved after invalid audio and an unrelated completion', async () => {
  const { channel, handle, onViolation, cancel, pull: render } = initial();
  const deliveries = vi.fn();
  channel.on(deliveries);
  const other = request('other', 20);
  render(pull);
  render(other);
  cancel('one');
  render({ ...pull, id: 'retry' });
  channel.emit({ ...blockFor(pull), pcm: new Float32Array(1) });
  channel.emit(blockFor(other));
  await Promise.resolve();
  expect(deliveries).toHaveBeenCalledTimes(2);
  expect(onViolation).toHaveBeenCalledExactlyOnceWith('Invalid device block');
  channel.emit(blockFor(pull, -1));
  await Promise.resolve();
  channel.emit(blockFor(pull, 1));
  expect(handle.reply.mock.calls).toEqual([['other', blockFor(other)], ['retry', blockFor(pull, 1)]]);
});

it('releases the next independent input when a blocked repeat is cancelled', async () => {
  const { channel, handle, cancel, pull: render } = initial();
  const next = request('later', 24);
  const seen: unknown[] = [];
  channel.on(event => seen.push(event.payload));
  render(pull);
  render({ ...pull, id: 'repeat' });
  render(next);
  cancel('repeat');
  await Promise.resolve();
  expect(seen).toEqual([payload, next.payload]);
  channel.emit(blockFor(next));
  channel.emit(blockFor(pull));
  expect(handle.reply.mock.calls.map(([id]) => id)).toEqual(['later', 'one']);
});

it('flushes earlier controls and fails undispatched renders before configure', async () => {
  const { channel, handle, send, pull: render } = initial(false);
  const seen: unknown[] = [];
  const reset = { type: 'configure' };
  const state = { type: 'state.set', state: 1 };
  channel.on(event => seen.push(event.payload));
  render(pull);
  render({ ...pull, id: 'blocked' });
  send(state);
  send(reset);
  channel.emit(blockFor(pull));
  await Promise.resolve();
  expect(seen).toEqual([payload, state, reset]);
  expect(handle.fail).toHaveBeenCalledExactlyOnceWith('blocked', 'Device reconfigured before render');
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('one', blockFor(pull));
});

it('discards held work even when the channel closes between the old reply and the next callback', async () => {
  const { channel, handle, disconnect, send, pull: render } = initial();
  const listener = vi.fn();
  channel.on(listener);
  render(pull);
  render({ ...pull, id: 'blocked' });
  send({ type: 'state.get' });
  channel.emit(blockFor(pull));
  disconnect();
  await Promise.resolve();
  expect(listener).toHaveBeenCalledOnce();
  expect(handle.fail).not.toHaveBeenCalled();
});

it('retires a cancelled callback before a queued answer can reach its replacement', async () => {
  const { handle, cancel, pull: render } = deviceFlow<FlowValue>().connect('old');
  const channel = legacyChannel(handle);
  const old = channel.on(() => {
    queueMicrotask(() => channel.emit(blockFor(pull, -1)));
    cancel('one');
  });
  render(pull);
  old.close();
  channel.on(() => queueMicrotask(() => channel.emit(blockFor(pull, 1))));
  render({ ...pull, id: 'replacement' });
  await new Promise<void>(resolve => queueMicrotask(() => queueMicrotask(resolve)));
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('replacement', blockFor(pull, 1));
  expect(handle.signal).not.toHaveBeenCalled();
  expect(handle.fail).not.toHaveBeenCalled();
});

it('drops pending work on revocation, including during delivery', () => {
  const { channel, handle, disconnect, pull: render } = initial(false);
  const pending = channel.on(vi.fn());
  render(pull);
  pending.close();
  channel.on(() => disconnect());
  const next = request('later', 14);
  render(next);
  channel.emit(blockFor(pull));
  channel.emit(blockFor(next));
  expect(handle.reply).not.toHaveBeenCalled();
  expect(handle.signal).not.toHaveBeenCalled();
  expect(handle.fail).not.toHaveBeenCalled();
});

it('reports actual duplicate and forged blocks as faults when there is no conformance hook', async () => {
  const { channel, handle, pull: render } = initial(false);
  const block = blockFor(pull);
  channel.on(() => {
    channel.emit({ ...block, frames: 1 });
    channel.emit(block);
    channel.emit(block);
  });
  render(pull);
  await Promise.resolve();
  channel.emit(block);
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('one', block);
  expect(handle.signal.mock.calls).toEqual(Array(3).fill([{ type: 'fault', message: 'Unexpected or duplicate block' }]));
});

it('keeps malformed intervals and PCM from consuming a pending id', () => {
  const { channel, handle, onViolation, pull: render } = initial();
  channel.on(vi.fn());
  render(pull);
  const block = blockFor(pull);
  for (const t0 of [-1, 0.5, '12', NaN]) channel.emit({ ...block, t0 });
  for (const pcm of [null, new Float32Array(2), Uint8Array.of(1), 'invalid', 'AA==']) channel.emit({ ...block, pcm });
  expect(onViolation).toHaveBeenCalledTimes(9);
  expect(handle.signal).not.toHaveBeenCalled();
  expect(handle.reply).not.toHaveBeenCalled();
  channel.emit(block);
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('one', block);
});

it('propagates a handler exception and fails exactly the unanswered pull', () => {
  const { channel, handle, pull: render } = initial();
  const bad = channel.on(() => { throw Error('device exception'); });
  expect(() => render(pull)).toThrow('device exception');
  bad.close();
  channel.emit(blockFor(pull, -1));
  channel.on(() => {
    channel.emit(blockFor(pull));
    throw Error('after handoff');
  });
  expect(() => render({ ...pull, id: 'next' })).toThrow('after handoff');
  expect(handle.fail).toHaveBeenCalledExactlyOnceWith('one', 'Device render handler threw');
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('next', blockFor(pull));
});

it('allows a retry after the binding refunds a refused or uncloneable deferred answer', () => {
  const { channel, handle, replies, pull: render } = initial();
  channel.on(vi.fn());
  render(pull);
  handle.reply.mockReturnValueOnce(false).mockImplementationOnce(() => { throw new DOMException('uncloneable', 'DataCloneError'); });
  channel.emit(blockFor(pull));
  expect(() => channel.emit(blockFor(pull))).toThrow('uncloneable');
  channel.emit(blockFor(pull));
  expect(handle.reply.mock.calls.map(([id]) => id)).toEqual(['one', 'one', 'one']);
  expect(replies).toEqual([blockFor(pull)]);
  expect(handle.fail).not.toHaveBeenCalled();
});

it('bounds unanswered renders and cancelled clocks by host capacity and reuses retired slots', () => {
  const { channel, handle, cancel, pull: render } = initial(false);
  const listener = vi.fn();
  channel.on(listener);
  for (let i = 0; i < handle.capacity; i++) render(request(String(i), i * 2));
  const next = request('again', handle.capacity * 2);
  render({ ...next, id: 'over' });
  expect(handle.fail).toHaveBeenCalledExactlyOnceWith('over', 'Device render capacity exceeded');
  expect(listener).toHaveBeenCalledTimes(handle.capacity);
  cancel('1');
  render(next);
  channel.emit(blockFor(next));
  channel.emit(blockFor(request('first', 0)));
  expect(handle.reply.mock.calls.map(([id]) => id)).toEqual(['again', '0']);
  expect(handle.signal).not.toHaveBeenCalled();
});

it('isolates a deferred listener exception and consumes only its own late reply', async () => {
  const { channel, handle, send, pull: render } = initial();
  const report = vi.fn();
  vi.stubGlobal('reportError', report);
  const earlier = channel.on(vi.fn());
  render(pull);
  render({ ...pull, id: 'throws' });
  send({ type: 'state.get' });
  earlier.close();
  const err = Error('guest exception');
  let visits = 0;
  channel.on(() => {
    if (++visits === 1) {
      queueMicrotask(() => channel.emit(blockFor(pull, -1)));
      throw err;
    }
  });
  channel.emit(blockFor(pull));
  await Promise.resolve();
  expect(report).toHaveBeenCalledExactlyOnceWith(err);
  expect(visits).toBe(2);
  render({ ...pull, id: 'retry' });
  expect(visits).toBe(2);
  await new Promise<void>(resolve => queueMicrotask(resolve));
  expect(visits).toBe(3);
  channel.emit(blockFor(pull, 1));
  expect(handle.fail).toHaveBeenCalledExactlyOnceWith('throws', 'Device render handler threw');
  expect(handle.reply.mock.calls).toEqual([['one', blockFor(pull)], ['retry', blockFor(pull, 1)]]);
});

it('closes on a refused failure, since the binding would otherwise retain an unanswered request', () => {
  const { channel, handle, pull: render } = initial();
  handle.fail.mockReturnValueOnce(false);
  channel.on(vi.fn());
  render({ ...pull, start: -1 });
  expect(handle.close).toHaveBeenCalledOnce();
});

it('retires the channel before evicting any cancelled clock', () => {
  const { channel, handle, cancel, pull: render } = initial();
  channel.on(vi.fn());
  for (let i = 0; i <= handle.capacity; i++) {
    render(request(String(i), i * 2));
    cancel(String(i));
  }
  expect(handle.close).toHaveBeenCalledOnce();
  expect(handle.reply).not.toHaveBeenCalled();
});

it.each(['messages', 'bytes'])('retires the channel when held %s exceed the queue budget', (limit) => {
  const { channel, handle, send, pull: render } = initial();
  const view = new Float32Array(new ArrayBuffer(2 * 1024 * 1024), 0, 1);
  channel.on(vi.fn());
  render(pull);
  render({ ...pull, id: 'repeat' });
  const count = limit === 'messages' ? handle.capacity : 128;
  for (let i = 0; i < count - 1; i++) send(limit === 'messages' ? null : view);
  expect(handle.close).not.toHaveBeenCalled();
  send(limit === 'messages' ? null : view);
  expect(handle.close).toHaveBeenCalledOnce();
});

it('rejects oversized base64 before decoding and leaves the matching clock available', () => {
  const { handle, channel, onViolation, pull: render } = initial();
  channel.on(() => undefined);
  render(pull);
  const block = blockFor(pull);
  channel.emit({ ...block, pcm: 'AAAA'.repeat(1024) });
  expect(onViolation).toHaveBeenCalledExactlyOnceWith('Invalid device block');
  expect(handle.reply).not.toHaveBeenCalled();
  channel.emit(block);
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith(pull.id, block);
});
