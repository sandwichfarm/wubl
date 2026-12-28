import { fixture } from './device-binding.ts';
import { FlowPeer, hash, hello, render, until } from './flow-peer.ts';
import { expect, it, vi } from 'vitest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { Op } from '@sandwichfarm/flow/types';
import { encodeRecord } from '@sandwichfarm/flow/wire';
import { WUBL_FLOW } from '@wubl/protocol';
import { DeviceHost, sha256Hex } from '../src/index.ts';
import { createRuntimeDeviceFlows, RuntimeDeviceClient } from '../src/runtime-device-flows.ts';

const options = { title: 'keys', protocol: 'flow', hash } as const;
const barrier = { type: 'state', id: 'check', state: 42 };

async function processor(maxBytes = 4096) {
  const host = new DeviceHost(document.createElement('main'));
  const peer = new FlowPeer({ reviewed: true, ready: { ...hello, role: 'effect' }, maxBytes });
  const handle = await peer.mountReady(host);
  const channel = host['handles'].get(handle)!.channelId;
  const stream = host['local']['streams'].get(channel)!;
  return { handle, host, peer, channel, stream };
}

it('settles identical intervals once each by ordinal, preserving dispatch order despite replay', async () => {
  const { handle, peer, stream, host } = await processor();
  const delivered = vi.fn();
  handle.onMessage(delivered);
  for (let i = 0; i < 4; i++) handle.send(render);
  await peer.expectWork(4);
  expect(new Set(peer.work.map(work => work.id)).size).toBe(4);
  peer.reply(2, 0.5);
  peer.reply(2, 1);
  peer.reply(1, 0.25);
  peer.reply(3, -0.5);
  peer.signal(barrier);
  await until(() => expect(delivered).toHaveBeenCalledExactlyOnceWith(barrier));
  expect(stream.inUse).toBe(4);
  delivered.mockClear();
  peer.reply(0, -0.25);
  peer.reply(0, 1);
  peer.signal(barrier);
  await until(() => expect(delivered).toHaveBeenLastCalledWith(barrier));
  const blocks = [-0.25, 0.25, 0.5, -0.5].map(peak => ({
    type: 'block', t0: render.t0, frames: render.frames, ms: 0.1, pcm: Float32Array.of(peak, peak),
  }));
  expect(delivered.mock.calls.flat()).toEqual([...blocks, barrier]);
  expect(stream.inUse).toBe(0);
  host.dispose();
});

it.each([
  ['unknown ordinal', 'unknown-work'], ['start', 'invalid-result'], ['count', 'invalid-result'],
  ['fault', 'fault-declined'], ['unsolicited signal', 'Unexpected wubl audio device signal'],
] as const)('rejects a processor %s without publishing audio or retaining a slot', async (cause, reason) => {
  const { handle, peer, stream, host } = await processor();
  const closed = vi.fn(), delivered = vi.fn();
  handle.onMessage(delivered);
  handle.onClosed(closed);
  handle.send(render);
  await peer.expectWork(1);
  const { generation, id } = peer.work[0]!;
  if (cause === 'fault') {
    const bytes = encodeRecord({ op: Op.Fault, generation, id, meta: 'declined' });
    peer.pair.port2.postMessage(bytes, [bytes]);
  } else if (cause === 'unsolicited signal') {
    peer.signal({ type: 'block', t0: render.t0, frames: 1, pcm: [0.25, 0.25] });
  } else {
    const field = cause === 'unknown ordinal' ? 'id' : cause;
    peer.reply(0, 0.5, { [field]: 100 });
  }
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith(reason));
  expect(delivered).not.toHaveBeenCalled();
  expect(stream.inUse).toBe(0);
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('preserves scheduler credit and input ownership until a matching pull retires', async () => {
  const { handle, peer, stream, host } = await processor();
  const received = vi.fn();
  handle.onMessage(received);
  for (let i = 0; i < WUBL_FLOW.capacity; i++) handle.send(render);
  const request = { ...render, input: Float32Array.of(0.75, -0.75) };
  expect(() => handle.send(request, true)).toThrow('pull refused');
  expect(request.input.byteLength).toBe(8);
  await peer.expectWork(51);
  peer.reply(50, 0);
  peer.signal(barrier);
  await until(() => expect(received).toHaveBeenCalledExactlyOnceWith(barrier));
  expect(stream.inUse).toBe(WUBL_FLOW.capacity);
  expect(() => handle.send(request, true)).toThrow('pull refused');
  expect(request.input.byteLength).toBe(8);
  peer.reply(0);
  await until(() => expect(stream.inUse).toBe(WUBL_FLOW.capacity - 1));
  handle.send(request, true);
  expect(request.input.byteLength).toBe(0);
  for (let start = 1; start < WUBL_FLOW.capacity; start += 50) {
    const end = Math.min(start + 50, WUBL_FLOW.capacity);
    await until(() => expect(peer.work.length).toBeGreaterThanOrEqual(end));
    for (let i = start; i < end; i++) if (i !== 50) peer.reply(i);
  }
  await peer.expectWork(257);
  expect(peer.work.at(-1)?.data).toEqual(new Uint8Array(Float32Array.of(0.75, -0.75).buffer));
  peer.reply(256);
  await until(() => expect(stream.inUse).toBe(0));
  expect(received).toHaveBeenCalledTimes(258);
  host.dispose();
});

it('rejects invalid intervals before any signal, pull or transfer', async () => {
  const { handle, peer, host } = await processor();
  const input = Float32Array.of(-1, 0);
  for (const [t0, frames] of [[undefined, 1], [-1, 1], [1.5, 2], [0, NaN], [0, 0], [1, -2],
    [1, 0.1], [Number.MAX_SAFE_INTEGER, 1], [Infinity, 8], [0, undefined]]) {
    expect(() => handle.send({ ...render, input, t0, frames }, true)).toThrow('invalid render interval');
  }
  expect(input.byteLength).toBe(8);
  const request = { type: 'state.get', id: 'barrier' };
  handle.send(request);
  await until(() => expect(peer.controls.at(-1)?.meta).toEqual(request));
  expect(peer.messages.map(m => m.op)).toEqual([Op.Open, Op.Signal, Op.Signal]);
  host.dispose();
});

it('omits absent optional fields and snapshots nested aliases without detaching the owner', async () => {
  const { handle, peer, host } = await processor();
  const input = Float32Array.of(-0.25, 0.25);
  const bytes = new Uint8Array(input.buffer);
  const event = { kind: 'data', t: render.t0, data: { raw: bytes, samples: bytes.subarray(4), gain: undefined } };
  const state = { name: 'before', optional: undefined };
  handle.send({ type: 'state.set', state });
  handle.send({ ...render, events: [event], input, sidechain: undefined }, true);
  expect(input.byteLength).toBe(8);
  input.fill(0);
  state.name = 'after';
  expect(Object.hasOwn(event.data, 'gain')).toBe(true);
  await peer.expectWork(1);
  expect(peer.controls.at(-1)?.meta).toEqual({ type: 'state.set', state: { name: 'before' } });
  const clean = new Uint8Array(Float32Array.of(-0.25, 0.25).buffer);
  expect(peer.work[0]?.data).toEqual(clean);
  expect(peer.work[0]?.meta).toEqual({
    bpm: render.bpm, playing: true, hasInput: true,
    events: [{ kind: 'data', t: render.t0, data: { raw: clean, samples: clean.slice(4) } }],
  });
  host.dispose();
});

it.each(['active', 'revoking'])('defers the offer until private control attaches and handles loss while %s', async state => {
  fixture.worker = true;
  const flows = fixture.native = createRuntimeDeviceFlows();
  const open = vi.spyOn(flows, 'bindFlow');
  const controls = new Map<string, MessagePort>();
  fixture.attach.mockImplementation((_, name, port) => { controls.set(name, port); });
  const host = new DeviceHost(document.createElement('main'), { runtimeWorker: true, sinkWorker: true });
  const send = vi.spyOn(host['flows'], 'bindFlow');
  const peer = new FlowPeer({ reviewed: true });
  const pending = peer.mount(host);
  const devices = controls.get('wubl-device-control')!;
  await until(() => expect(send).toHaveBeenCalledOnce());
  expect(open).not.toHaveBeenCalled();
  expect(peer.messages).toEqual([]);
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
    peer.close();
  } else loseControl();
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('runtime device control closed'));
  expect(opening).not.toHaveBeenCalled();
  expect(restored).not.toHaveBeenCalled();
  expect(peer.dispose).toHaveBeenCalledOnce();
  await expect(host.mount('other', '', options)).rejects.toThrow('runtime device control closed');
  expect(open).toHaveBeenCalledOnce();
  controls.get('wubl-sink-control')!.close();
  host.dispose();
});

it('cancels staggered renders separately and never revives one from a late completion', async () => {
  const { handle, peer, stream, host } = await processor();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const received = vi.fn();
  handle.onMessage(received);
  handle.send(render);
  vi.advanceTimersByTime(250);
  handle.send(render);
  vi.advanceTimersByTime(4750);
  expect(stream.slots.map(slot => slot.cancelled)).toEqual([true, false]);
  vi.advanceTimersByTime(249);
  expect(stream.slots[1]?.cancelled).toBe(false);
  vi.advanceTimersByTime(1);
  expect(stream.slots[1]?.cancelled).toBe(true);
  expect(host['local']['timer']).toBeUndefined();
  expect(stream.inUse).toBe(2);
  vi.useRealTimers();
  await until(() => expect(peer.messages.filter(row => row.op === Op.Cancel)).toHaveLength(2));
  expect(peer.messages.filter(row => row.op === Op.Cancel).map(row => row.id)).toEqual(peer.work.map(row => row.id));
  peer.reply(0);
  peer.reply(1);
  peer.signal(barrier);
  await until(() => expect(received).toHaveBeenCalledExactlyOnceWith(barrier));
  expect(stream.inUse).toBe(0);
  host.dispose();
});

it('stops draining a buffered handshake immediately when its first listener unmounts the frame', async () => {
  const host = new DeviceHost(document.createElement('main')), peer = new FlowPeer();
  const handle = await peer.mount(host);
  const route = host['handles'].get(handle)!;
  peer.signal(barrier);
  await until(() => expect(route.buffer).toEqual([hello, barrier]));
  const delivered = vi.fn(() => handle.close());
  handle.onMessage(delivered);
  expect(delivered).toHaveBeenCalledExactlyOnceWith(hello);
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('bounds signals received before the studio is listening and remembers the reason for closure', async () => {
  const host = new DeviceHost(document.createElement('main')), peer = new FlowPeer();
  const handle = await peer.mount(host);
  const route = host['handles'].get(handle)!;
  const late = vi.fn(), closed = vi.fn();
  for (let i = 0; i < 255; i++) peer.signal({ ...barrier, state: i });
  await until(() => expect(route.buffer).toHaveLength(256));
  peer.signal(barrier);
  await until(() => expect(peer.dispose).toHaveBeenCalledOnce());
  handle.onMessage(late);
  handle.onClosed(closed);
  expect(late).not.toHaveBeenCalled();
  expect(closed).toHaveBeenCalledExactlyOnceWith('device inbox overflow');
  host.dispose();
});

it('preserves a private bind failure and reclaims the instance even when the frame cannot be disposed', async () => {
  const host = new DeviceHost(document.createElement('main')), failed = new FlowPeer();
  const warning = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  const cleanup = Error('projection unavailable');
  failed.dispose.mockImplementationOnce(() => { throw cleanup; });
  vi.spyOn(host['local'], 'bindFlow').mockImplementationOnce(() => { throw Error('control unavailable'); });
  await expect(failed.mount(host)).rejects.toThrow('control unavailable');
  expect(failed.dispose).toHaveBeenCalledOnce();
  expect(warning).toHaveBeenCalledExactlyOnceWith('Device cleanup failed after admission error', cleanup);
  expect(host['pending'].size).toBe(0);
  expect(host['routes'].size).toBe(0);
  const next = new FlowPeer();
  const handle = await next.mountReady(host);
  expect(handle.instanceId).toBe('instance');
  expect(host['routes'].size).toBe(1);
  host.dispose();
});

it('rejects duplicate chain pulls, invalid job signals and commands after the route has retired', async () => {
  const { handle, host, peer, channel } = await processor();
  const flows = host['local'];
  expect(() => flows.send(channel, { type: 'state.get' }, false, 1)).toThrow('signal refused');
  flows.send(channel, render, false, 1);
  expect(() => flows.send(channel, render, false, 1)).toThrow('already awaiting');
  flows.cancel(1);
  await until(() => expect(peer.messages.at(-1)).toMatchObject({ op: Op.Cancel, id: peer.work[0]!.id }));
  handle.close();
  flows.upload(channel);
  flows.control({ t: 'callerTimed', channel });
  expect(() => flows.send(channel, render)).toThrow('device flow closed');
  expect(() => flows.reopen(channel)).toThrow('no longer live');
  expect(() => flows.sendFromHost(channel, render)).not.toThrow();
  expect(peer.work).toHaveLength(1);
  host.dispose();
});

it('returns a refused binding slot without detaching or spending subsequent credit', async () => {
  const { handle, host, peer, stream } = await processor(8);
  const input = Float32Array.of(0, 0.25, 0.5, 0.75);
  expect(() => handle.send({ ...render, frames: 2, input }, true)).toThrow('device pull refused');
  expect(input.byteLength).toBe(16);
  expect(stream.inUse).toBe(0);
  const accepted = input.slice(0, 2);
  handle.send({ ...render, input: accepted }, true);
  expect(accepted.byteLength).toBe(0);
  await peer.expectWork(1);
  expect(peer.work[0]?.data).toEqual(new Uint8Array(input.buffer, 0, 8));
  host.dispose();
});

it('settles a failed asynchronous send against its own registration only', async () => {
  const { handle, host, peer, channel } = await processor();
  const other = new FlowPeer();
  const survivor = await other.mountReady(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  vi.spyOn(host['local'], 'send').mockImplementationOnce(() => { throw 'signal refused'; });
  host['local'].sendFromHost(channel, { type: 'configure' });
  expect(closed).toHaveBeenCalledExactlyOnceWith('signal refused');
  expect(peer.dispose).toHaveBeenCalledOnce();
  const request = { type: 'state.get', id: 'survives' };
  survivor.send(request);
  await until(() => expect(other.controls.at(-1)?.meta).toEqual(request));
  host.dispose();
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

it('does not register or grant a flow when the projection cannot create a browsing context', async () => {
  const projection = await vi.importActual<typeof import('@sandwichfarm/flow/iframe')>('@sandwichfarm/flow/iframe');
  vi.mocked(mountIframe).mockImplementationOnce(projection.mountIframe);
  const frame = Object.assign(new EventTarget(), { setAttribute: vi.fn(), contentWindow: null, remove: vi.fn() });
  const shell = document.createElement('main');
  const policy = { httpEquiv: 'content-security-policy', content: "frame-src 'none'" };
  vi.stubGlobal('document', { head: { querySelectorAll: () => [policy] }, createElement: () => frame });
  vi.stubGlobal('MutationObserver', class { observe = vi.fn(); disconnect = vi.fn(); });
  Object.assign(window, { setTimeout, clearTimeout });
  const append = vi.fn();
  Object.assign(shell, { ownerDocument: document, isConnected: true, appendChild: append });
  const host = new DeviceHost(shell);
  const bind = vi.spyOn(host['local'], 'bindFlow');
  const html = '<title>Keys</title>', digest = await sha256Hex(html);
  await expect(host.mount('keys', html, { ...options, hash: digest, applicationPin: digest }))
    .rejects.toThrow('Missing iframe window');
  expect(append).toHaveBeenCalledExactlyOnceWith(frame);
  expect(frame.remove).toHaveBeenCalledOnce();
  expect(bind).not.toHaveBeenCalled();
  expect(host['pending'].size).toBe(0);
  expect(host['routes'].size).toBe(0);
  host.dispose();
});
