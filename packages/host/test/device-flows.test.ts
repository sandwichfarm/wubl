import { fixture, frames, peers } from './device-binding.ts';
import { expect, it, vi } from 'vitest';
import { WUBL_FLOW } from '@wubl/protocol';
import { DeviceHost } from '../src/index.ts';
import { createRuntimeDeviceFlows, RuntimeDeviceClient } from '../src/runtime-device-flows.ts';

const render = { type: 'render', t0: 24, frames: 1, events: [], bpm: 105, playing: true };
const options = { title: 'keys', hash: 'c'.repeat(64) };

async function processor() {
  const host = new DeviceHost(document.createElement('main'));
  const handle = await host.mount('keys', '', options);
  return { handle, host, peer: peers[0]! };
}

it('settles repeated intervals independently by id and refuses replay or unsolicited blocks', async () => {
  const { handle, peer } = await processor();
  const delivered = vi.fn();
  handle.onMessage(delivered);
  for (let i = 0; i < 4; i++) handle.send(render);
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(4));
  const ids = peer.pulls.map(pull => pull.id);
  expect(new Set(ids).size).toBe(4);
  const pcm = Float32Array.of(0.125, -0.5);
  const block = { type: 'block', t0: 24, frames: 1, pcm };
  const envelope = { type: 'flow.pull.result', flowId: peer.flowId };
  peer.signal(block);
  peer.reply(peer.pulls[2]!, pcm);
  peer.reply(peer.pulls[2]!, Float32Array.of(1, 1));
  peer.post({ ...envelope, id: ids[1], error: 'declined' });
  peer.post({ ...envelope, id: ids[3], payload: { ...block, t0: 25 } });
  peer.post({ ...envelope, id: ids[0], payload: { ...block, frames: 2 } });
  peer.signal({ type: 'tail', frames: 0 });
  await vi.waitFor(() => expect(delivered).toHaveBeenCalledTimes(5));
  expect(delivered.mock.calls.flat()).toEqual([block,
    { type: 'fault', message: 'declined' },
    { type: 'fault', message: 'invalid block reply' },
    { type: 'fault', message: 'invalid block reply' },
    { type: 'tail', frames: 0 },
  ]);
  handle.close();
});

it('preserves outstanding credit and input ownership until a matching pull completes', async () => {
  const { handle, peer } = await processor();
  const received = vi.fn();
  handle.onMessage(received);
  for (let i = 0; i < WUBL_FLOW.capacity; i++) handle.send(render);
  const request = { ...render, input: Float32Array.of(0.75, -0.75) };
  expect(() => handle.send(request, true)).toThrow('pull refused');
  expect(request.input.byteLength).toBe(8);
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(256));
  peer.reply(peer.pulls[243]!, Float32Array.of(0, -0));
  await vi.waitFor(() => expect(received).toHaveBeenCalledOnce());
  handle.send(request, true);
  expect(request.input.byteLength).toBe(0);
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(257));
  expect(peer.pulls.at(-1)?.payload).toMatchObject({ input: Float32Array.of(0.75, -0.75) });
  handle.close();
});

it('rejects invalid intervals before any signal, pull or transfer', async () => {
  const { handle, peer } = await processor();
  const input = Float32Array.of(-1, 0);
  for (const [t0, frames] of [[undefined, 1], [-1, 1], [1.5, 2], [0, NaN], [0, 0], [1, -2],
    [1, 0.1], [Number.MAX_SAFE_INTEGER, 1], [Infinity, 8], [0, undefined]]) {
    expect(() => handle.send({ ...render, input, t0, frames }, true)).toThrow('invalid render interval');
  }
  expect(input.byteLength).toBe(8);
  handle.send({ type: 'state.get', id: 'barrier' });
  await vi.waitFor(() => expect(peer.messages).toHaveLength(2));
  expect(peer.messages.map(m => m.type)).toEqual(['flow.opened', 'flow.signal']);
  handle.close();
});

it('omits absent optional fields and snapshots nested aliases without detaching the owner', async () => {
  const { handle, peer } = await processor();
  const input = Float32Array.of(-0.25, 0.25);
  const event = { type: 'trigger', data: { raw: input.buffer, samples: input.subarray(1), gain: undefined } };
  const state = { name: 'before', optional: undefined };
  handle.send({ type: 'state.set', state });
  handle.send({ ...render, events: [event], input, sidechain: undefined }, true);
  input.fill(0);
  state.name = 'after';
  expect(Object.hasOwn(event.data, 'gain')).toBe(true);
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(1));
  const saved = peer.messages[1]!;
  expect(saved).toStrictEqual({ type: 'flow.signal', flowId: peer.flowId, payload: { type: 'state.set', state: { name: 'before' } } });
  const clean = Float32Array.of(-0.25, 0.25);
  expect(peer.pulls[0]!.payload).toStrictEqual({ ...render, input: clean, events: [
    { type: 'trigger', data: { raw: clean.buffer, samples: clean.subarray(1) } },
  ] });
  handle.close();
});

it.each(['active', 'revoking'])('defers the offer until private control attaches and handles loss while %s', async state => {
  fixture.worker = true;
  const flows = fixture.native = createRuntimeDeviceFlows();
  const open = vi.spyOn(flows.service, 'open');
  const controls = new Map<string, MessagePort>();
  fixture.attach.mockImplementation((_, name, port) => { controls.set(name, port); });
  const host = new DeviceHost(document.createElement('main'), { runtimeWorker: true, sinkWorker: true });
  const pending = host.mount('keys', '', options);
  const devices = controls.get('wubl-device-control')!;
  expect(peers).toHaveLength(1);
  expect(open).not.toHaveBeenCalled();
  flows.attach(devices);
  const handle = await pending;
  expect(open).toHaveBeenCalledOnce();
  const closed = vi.fn(), opening = vi.fn(), restored = vi.fn();
  handle.onClosed(closed);
  handle.onReconnecting?.(opening);
  handle.onReconnected?.(restored);
  const loseControl = () => { devices.dispatchEvent(new MessageEvent('messageerror')); };
  if (state === 'revoking') {
    flows.chainRetire = loseControl;
    const peer = peers[0]!;
    peer.service.onWindowDestroyed!(peer.windowId);
  } else loseControl();
  await vi.waitFor(() => expect(closed).toHaveBeenCalledExactlyOnceWith('runtime device control closed'));
  expect(opening).not.toHaveBeenCalled();
  expect(restored).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
  await expect(host.mount('other', '', options)).rejects.toThrow('runtime device control closed');
  expect(open).toHaveBeenCalledOnce();
  controls.get('wubl-sink-control')!.close();
});

it('cancels staggered renders separately and never revives one from a late completion', async () => {
  vi.useFakeTimers();
  const { handle, peer } = await processor();
  const send = vi.spyOn(peer.target, 'post');
  const received = vi.fn();
  handle.onMessage(received);
  handle.send(render);
  vi.advanceTimersByTime(250);
  handle.send(render);
  const a = send.mock.calls[0]![0], b = send.mock.calls[1]![0];
  if (a.type !== 'flow.pull' || b.type !== 'flow.pull') throw Error('expected two pulls');
  vi.advanceTimersByTime(4750);
  expect(send.mock.calls[2]![0]).toEqual({ type: 'flow.cancel', flowId: peer.flowId, pullId: a.id, reason: 'expired' });
  vi.advanceTimersByTime(249);
  expect(send).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(1);
  expect(send.mock.calls[3]![0]).toEqual({ type: 'flow.cancel', flowId: peer.flowId, pullId: b.id, reason: 'expired' });
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  peer.reply(a, Float32Array.of(0, 0));
  peer.signal('ack');
  await vi.waitFor(() => expect(received).toHaveBeenCalledExactlyOnceWith('ack'));
  handle.close();
});

it('stops draining a buffered handshake immediately when its first listener unmounts the frame', async () => {
  const { handle, peer } = await processor();
  const inbound = vi.spyOn(peer.service, 'handleMessage');
  peer.signal('ready');
  peer.signal('followup');
  await vi.waitFor(() => expect(inbound).toHaveBeenCalledTimes(2));
  const delivered = vi.fn(() => handle.close());
  handle.onMessage(delivered);
  expect(delivered).toHaveBeenCalledExactlyOnceWith('ready');
  expect(frames.size).toBe(0);
});

it('bounds signals received before the studio is listening and remembers the reason for closure', async () => {
  const { handle, peer } = await processor();
  const late = vi.fn(), closed = vi.fn();
  for (let i = 0; i < 257; i++) peer.signal({ type: 'progress', i });
  await vi.waitFor(() => expect(frames.size).toBe(0));
  handle.onMessage(late);
  handle.onClosed(closed);
  expect(late).not.toHaveBeenCalled();
  expect(closed).toHaveBeenCalledExactlyOnceWith('device inbox overflow');
});

it('reports frame startup failure once even if revocation throws, without leaking a pending mount', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  const host = new DeviceHost(document.createElement('main'));
  fixture.revoke.mockImplementationOnce(() => { throw Error('registry unavailable'); });
  fixture.load.mockImplementationOnce(() => { throw 'source refused'; });
  await expect(host.mount('keys', '', options)).rejects.toThrow('source refused');
  expect(warning).toHaveBeenCalledExactlyOnceWith('[wubl] device revocation failed', expect.any(Error));
  expect(frames.size).toBe(0);
  fixture.load.mockImplementationOnce(start => { start(); throw Error('after binding'); });
  const handle = await host.mount('keys', '', options);
  expect(frames.size).toBe(1);
  expect(host['pending'].size).toBe(0);
  handle.close();
});

it('rejects duplicate chain pulls, invalid job signals and commands after the route has retired', async () => {
  const { handle, host, peer } = await processor();
  const [channel] = [...host['routes'].keys()];
  if (!channel) throw new Error('device missing');
  const flows = host['local'];
  expect(() => flows.send(channel, { type: 'state.get' }, false, 1)).toThrow('signal refused');
  flows.send(channel, render, false, 1);
  expect(() => flows.send(channel, render, false, 1)).toThrow('already awaiting');
  flows.cancel(1, 'expired');
  await vi.waitFor(() => expect(peer.messages.at(-1)).toMatchObject({ type: 'flow.cancel', reason: 'expired' }));
  handle.close();
  flows.upload(channel);
  flows.control({ t: 'callerTimed', channel });
  expect(() => flows.send(channel, render)).toThrow('device flow closed');
  expect(() => flows.reopen(channel)).toThrow('no longer live');
  expect(() => flows.sendFromHost(channel, render)).not.toThrow();
  expect(peer.pulls).toHaveLength(1);
});

it('returns a refused historical registration slot without detaching or spending subsequent credit', async () => {
  const { handle, host, peer } = await processor();
  const route = host['handles'].get(handle)!;
  const stream = host['local']['streams'].get(route.channelId)!;
  const legacy = stream.handle;
  if (!('outstanding' in legacy)) throw new Error('test requires a legacy handle');
  // Reserve independently of the scheduler to exercise a refusal at the binding.
  const ids = Array.from({ length: WUBL_FLOW.capacity }, () => legacy.pull(0, 1, null));
  expect(legacy.outstanding).toBe(WUBL_FLOW.capacity);
  const input = Float32Array.of(0, 0.25);
  expect(() => handle.send({ ...render, input }, true)).toThrow('device pull refused');
  expect(input.byteLength).toBe(8);
  expect(stream.inUse).toBe(0);
  expect(legacy.cancel(ids[0]!)).toBe(true);
  handle.send({ ...render, input }, true);
  expect(input.byteLength).toBe(0);
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(WUBL_FLOW.capacity + 1));
  host.dispose();
});

it('settles a failed asynchronous send against its own registration only', async () => {
  const { handle, host, peer } = await processor();
  const survivor = await host.mount('other', '', options);
  const [channel] = [...host['routes'].keys()];
  if (!channel) throw Error('device missing');
  const closed = vi.fn();
  handle.onClosed(closed);
  vi.spyOn(host['local'], 'send').mockImplementationOnce(() => { throw 'signal refused'; });
  host['local'].sendFromHost(channel, { type: 'configure' });
  expect(closed).toHaveBeenCalledExactlyOnceWith('signal refused');
  expect(peer.revoked).toBe(true);
  survivor.send({ type: 'configure' });
  await vi.waitFor(() => expect(peers[1]!.messages.at(-1)?.type).toBe('flow.signal'));
  survivor.close();
});

it.each(['error', 'replacement'])('retires the client on worker %s without a peer close event', async cause => {
  const { port1, port2 } = new MessageChannel();
  const replacement = new MessageChannel();
  const receive = vi.fn(), failed = vi.fn();
  // Browsers need not deliver the remote endpoint's close event.
  port1.addEventListener('close', event => event.stopImmediatePropagation());
  const runtime = new RuntimeDeviceClient(port1, receive, failed);
  const flows = createRuntimeDeviceFlows();
  flows.attach(port2);
  if (cause === 'error') port2.dispatchEvent(new MessageEvent('messageerror'));
  else flows.attach(replacement.port2);
  try {
    await vi.waitFor(() => expect(failed).toHaveBeenCalledExactlyOnceWith('runtime device control closed'));
    expect(receive).not.toHaveBeenCalled();
    expect(() => runtime.reopen('old')).toThrow('runtime unavailable');
  } finally {
    port1.close();
    replacement.port1.close();
    replacement.port2.close();
  }
});

it('cleans up and accepts a replacement even if the damaged control cannot send its final notice', async () => {
  const first = new MessageChannel(), next = new MessageChannel();
  const failed = vi.fn();
  new RuntimeDeviceClient(next.port1, vi.fn(), failed);
  const flows = createRuntimeDeviceFlows();
  const cleanup = vi.spyOn(flows, 'closeAll');
  flows.attach(first.port2);
  vi.spyOn(first.port2, 'postMessage').mockImplementation(() => { throw new Error('lost port'); });
  flows.attach(next.port2);
  expect(cleanup).toHaveBeenCalledOnce();
  first.port1.close();
  next.port2.dispatchEvent(new MessageEvent('messageerror'));
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  expect(cleanup).toHaveBeenCalledTimes(2);
});

it('does not process notices or move input after losing the runtime device control', async () => {
  const { port1, port2 } = new MessageChannel();
  const receive = vi.fn(), failed = vi.fn();
  const runtime = new RuntimeDeviceClient(port1, receive, failed);
  const request = { ...render, input: Float32Array.of(0.5, 0.75) };
  const borrowed = new Promise(resolve => { port2.onmessage = ({ data }) => resolve(data); });
  runtime.send('one', request);
  expect(request.input.byteLength).toBe(8);
  expect(await borrowed).toMatchObject({ payload: { input: Float32Array.of(0.5, 0.75) } });
  const expected = new Promise(resolve => { port2.onmessage = ({ data }) => resolve(data); });
  runtime.send('one', request, true);
  expect(request.input.byteLength).toBe(0);
  expect(await expected).toMatchObject({ t: 'device', channel: 'one', payload: { input: Float32Array.of(0.5, 0.75) } });
  port1.dispatchEvent(new MessageEvent('messageerror'));
  port1.dispatchEvent(new Event('close'));
  port1.dispatchEvent(new MessageEvent('message', { data: { t: 'opened', channel: 'one', windowId: 'stale' } }));
  const input = Float32Array.of(0, 0);
  expect(() => runtime.send('one', { ...render, input }, true)).toThrow('runtime unavailable');
  expect(() => runtime.reopen('one')).toThrow('runtime unavailable');
  expect(input.byteLength).toBe(8);
  expect(receive).not.toHaveBeenCalled();
  expect(failed).toHaveBeenCalledExactlyOnceWith('runtime device control closed');
  port2.close();
});

it('does not register or grant a flow to a frame without a browsing context', async () => {
  fixture.frameWindow.mockReturnValueOnce(null);
  const host = new DeviceHost(document.createElement('main'));
  await expect(host.mount('keys', '', options)).rejects.toThrow('no browsing context');
  expect(fixture.register).not.toHaveBeenCalled();
  expect(fixture.load).not.toHaveBeenCalled();
  expect(fixture.remove).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});
