import { fixture } from './device-binding.ts';
import { FlowPeer, hello, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { Op } from '@sandwichfarm/flow/types';
import { DeviceHost, type DeviceHandle } from '../src/index.ts';
import { handleSinkMessage, SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { HostWorkerMessage, WorkerHostMessage } from '../src/worker-protocol.ts';

// The chain processor and FLOW sessions are real. Drive one worker callback
// synchronously so clock and failure tests can choose an exact boundary.
class LocalSink {
  onmessage?: (event: MessageEvent<WorkerHostMessage>) => void;
  onerror?: () => void;
  onmessageerror?: () => void;
  private core = new SinkWorkerCore((message, transfer) => {
    const data = structuredClone(message, { transfer });
    if (data.t === 'pull') queueMicrotask(() => this.emit(data));
    else this.emit(data);
  });
  emit(data: WorkerHostMessage) { this.onmessage?.(new MessageEvent('message', { data })); }
  postMessage(message: HostWorkerMessage, transfer: Transferable[] = []) {
    handleSinkMessage(this.core, structuredClone(message, { transfer }));
  }
  terminate() { this.core.dispose(); }
}

const block = { track: 0, t0: 512, frames: 2, bpm: 120, playing: true, direct: false };
const stage = (handle: DeviceHandle) => ({ handle, events: [] });
const signal = { type: 'state.get', id: 'value' };
let activeHost: DeviceHost | undefined;

async function startWorker(ready = hello) {
  vi.stubGlobal('Worker', LocalSink);
  const host = new DeviceHost(document.createElement('main'), { sinkWorker: true });
  activeHost = host;
  const worker = host['worker'];
  if (!(worker instanceof LocalSink)) throw Error('expected an independent sink worker');
  const peer = new FlowPeer({ reviewed: true, ready });
  return { host, worker, peer, handle: await peer.mountReady(host) };
}

function observe(handle: DeviceHandle) {
  const starting = vi.fn(), restored = vi.fn(), closed = vi.fn();
  handle.onReconnecting!(starting);
  handle.onReconnected!(restored);
  handle.onClosed(closed);
  return { starting, restored, closed };
}

afterEach(() => {
  activeHost?.dispose();
  activeHost = undefined;
});

it('drops forged block messages without spending the live worker render', async () => {
  const host = activeHost = start('combined');
  const peer = new FlowPeer({ reviewed: true });
  const handle = await peer.mountReady(host);
  const receive = vi.fn(), closed = vi.fn();
  handle.onMessage(receive);
  handle.onClosed(closed);
  const channel = host['handles'].get(handle)!.channelId;
  const devices = fixture.attach.mock.calls[1]![2];
  handle.send(render);
  await peer.expectWork(1);
  const payload = { type: 'block', t0: render.t0, frames: 1, ms: 0.1, pcm: Float32Array.of(1, 1) };
  devices.postMessage({ t: 'message', channel, t0: render.t0, payload });
  devices.postMessage({ t: 'message', channel, payload });
  const barrier = { type: 'state', id: 'value', state: 0.25 };
  peer.signal(barrier);
  await until(() => expect(receive).toHaveBeenLastCalledWith(barrier));
  expect(receive).toHaveBeenCalledOnce();
  peer.reply(0);
  await until(() => expect(receive).toHaveBeenNthCalledWith(2, { ...payload, pcm: Float32Array.of(0.25, 0.25) }));
  expect(closed).not.toHaveBeenCalled();
});

async function pendingRecovery() {
  const host = activeHost = start('combined');
  const peer = new FlowPeer({ reviewed: true });
  const handle = await peer.mountReady(host);
  const { starting, restored, closed } = observe(handle);
  const { windowId, channelId: previous } = host['handles'].get(handle)!;
  const sink = fixture.attach.mock.calls[0]![2], devices = fixture.attach.mock.calls[1]![2];
  const reopen = vi.spyOn(fixture.native!, 'reopen').mockImplementationOnce(vi.fn());
  const close = vi.spyOn(fixture.native!, 'close');
  sink.close();
  await until(() => expect(reopen).toHaveBeenCalledExactlyOnceWith(previous));
  expect(starting).toHaveBeenCalledExactlyOnceWith('sink worker closed', []);
  expect(() => handle.send(signal)).toThrow('reconnecting');
  return { host, peer, handle, restored, closed, windowId, previous, devices, close };
}

it.each(['opened', 'refused'])('discards a late %s notice after the recovering handle was disposed', async outcome => {
  const { host, peer, handle, restored, closed, windowId, previous, devices, close } = await pendingRecovery();
  handle.close();
  const channel = 'late';
  devices.postMessage({ t: outcome, previous, windowId, channel, reason: 'detached' });
  // A later successful introduction is a barrier on the same private port.
  const next = await new FlowPeer({ reviewed: true }).mountReady(host);
  expect(close.mock.calls).toEqual(outcome === 'opened' ? [[previous], [channel]] : [[previous]]);
  expect(restored).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(host['routes'].size).toBe(1);
  next.close();
});

it.each(['revoked', undefined])('settles a refused worker recovery once when its reason is %s', async reason => {
  const { host, peer, handle, restored, closed, windowId, previous, devices } = await pendingRecovery();
  const notice = { t: 'refused', previous, windowId, reason };
  devices.postMessage({ ...notice, windowId: 'stale', reason: 'wrong owner' });
  devices.postMessage(notice);
  devices.postMessage(notice);
  const next = await new FlowPeer({ reviewed: true }).mountReady(host);
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery failed: ' + (reason ?? 'device flow unavailable'));
  expect(restored).not.toHaveBeenCalled();
  expect(host['routes'].size).toBe(1);
  handle.close();
  expect(peer.dispose).toHaveBeenCalledOnce();
  next.close();
});

it('does not send during replacement and closes exactly once after a missed recovery deadline', async () => {
  const { host, worker, peer, handle } = await startWorker();
  const { starting, restored, closed } = observe(handle);
  vi.useFakeTimers();
  vi.spyOn(host['local'], 'reopen').mockImplementationOnce(vi.fn());
  worker.onmessageerror!();
  expect(starting).toHaveBeenCalledWith('sink worker message could not be decoded', []);
  expect(() => handle.send(signal)).toThrow('reconnecting');
  await vi.advanceTimersByTimeAsync(1999);
  expect(closed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  handle.close();
  expect(restored).not.toHaveBeenCalled();
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery timed out');
  expect(peer.dispose).toHaveBeenCalledOnce();
});

it.each([Error('revoked'), undefined, 'session lost'])('reports a failed replacement once for %s', async error => {
  const { host, worker, peer, handle } = await startWorker();
  const { restored, closed } = observe(handle);
  vi.spyOn(host['local'], 'reopen').mockImplementationOnce(() => { throw error; });
  worker.onerror!();
  const reason = error instanceof Error ? error.message : error ?? 'device flow unavailable';
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery failed: ' + reason);
  expect(host['routes'].size).toBe(0);
  expect(restored).not.toHaveBeenCalled();
  handle.close();
  expect(peer.dispose).toHaveBeenCalledOnce();
});

it('will not create a second endpoint after losing the original session', async () => {
  const { host, worker, handle, peer } = await startWorker();
  const { restored, closed } = observe(handle);
  const bind = vi.spyOn(host['local'], 'bindFlow');
  host['local'].close(host['handles'].get(handle)!.channelId);
  worker.onerror!();
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery failed: device flow no longer live');
  expect(restored).not.toHaveBeenCalled();
  expect(bind).not.toHaveBeenCalled();
  expect(peer.messages.filter(row => row.op === Op.Open)).toHaveLength(1);
});

it('isolates throwing lifecycle callbacks while restoring the other route in place', async () => {
  const { host, worker, handle: broken } = await startWorker();
  const peer = new FlowPeer({ reviewed: true });
  const survivor = await peer.mountReady(host);
  const ambiguous = await new FlowPeer({ reviewed: true }).mountReady(host);
  const first = observe(broken);
  const second = observe(survivor);
  const duplicate = observe(ambiguous);
  const errors = vi.spyOn(console, 'error').mockImplementation(vi.fn());
  const fail = () => { throw Error('handler failed'); };
  first.starting.mockImplementation(fail);
  first.closed.mockImplementation(fail);
  second.restored.mockImplementation(fail);
  for (const t0 of [1024, 512]) survivor.send({ ...render, t0 });
  for (const t0 of [1024, 512, 512]) ambiguous.send({ ...render, t0 });
  expect(() => survivor.send({ ...render, t0: '03' })).toThrow(/invalid render/);
  worker.onerror!();
  expect(second.restored).toHaveBeenCalledOnce();
  expect(first.restored).not.toHaveBeenCalled();
  expect(first.closed).toHaveBeenCalledOnce();
  expect(second.starting).toHaveBeenCalledWith('sink worker failed', [512, 1024]);
  expect(second.closed).not.toHaveBeenCalled();
  expect(duplicate.starting).toHaveBeenCalledWith('sink worker failed', [512, 1024]);
  expect(duplicate.closed).toHaveBeenCalledOnce();
  expect(duplicate.restored).not.toHaveBeenCalled();
  expect(errors).toHaveBeenCalledTimes(3);
  survivor.send(signal);
  await until(() => expect(peer.controls[1]?.meta).toEqual(signal));
});

it('keeps a failed worker post retryable and routes the next successful job to the attached mixer', async () => {
  const { host, worker, handle, peer } = await startWorker();
  const { port1, port2 } = new MessageChannel();
  host.attachMixer(port1, false);
  const result = vi.fn();
  port2.onmessage = event => result(event.data);
  const direct = { ...block, direct: true };
  const stages = [stage(handle)];
  const done = vi.fn();
  try {
    vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => { throw Error('clone refused'); });
    expect(host.sendChain(stages, { ...direct, token: 0 }, done)).toBe(false);
    expect(host.sendChain(stages, { ...direct, token: 1 }, done)).toBe(false);
    expect(host.sendChain(stages, direct, done, () => 0)).toBe(false);
    expect(host.sendChain(stages, direct, done, () => 2)).toBe(true);
    expect(host.sendChain(stages, direct, done)).toBe(false);
    expect(() => handle.send({ ...render, t0: 512, frames: 2 })).toThrow('conflicts');
    const pcm = Float32Array.of(0, 0.25, 1, -1);
    await peer.expectWork(1);
    peer.reply(0, 0, { data: new Uint8Array(pcm.slice().buffer) });
    await until(() => expect(result).toHaveBeenCalledExactlyOnceWith({ t: 'blk', token: 2, track: 0, t0: 512, data: pcm }));
    expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [0.1] });
  } finally { port2.close(); }
});

it('rejects all open requests on a decode error and processes subsequent worker failures only once', async () => {
  const { host, worker, handle } = await startWorker();
  const closed = vi.fn();
  handle.onClosed(closed);
  const failure = 'sink worker message could not be decoded';
  const peers = [new FlowPeer({ silent: true }), new FlowPeer({ silent: true })];
  const pending = peers.map(peer => expect(peer.mount(host)).rejects.toThrow(failure));
  expect(host['pending'].size).toBe(2);
  worker.onmessageerror!();
  worker.onerror!();
  await Promise.all(pending);
  expect(closed).toHaveBeenCalledExactlyOnceWith(failure);
  expect(host.sinkWorkerFailures).toBe(1);
  expect(host['pending'].size).toBe(0);
  for (const peer of peers) expect(peer.dispose).toHaveBeenCalledOnce();
});

it('does not dispose a handle twice when recovery itself closes the device', async () => {
  const { worker, handle, peer } = await startWorker();
  const { starting, restored, closed } = observe(handle);
  starting.mockImplementation(() => handle.close());
  worker.onerror!();
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(restored).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(peer.messages.filter(row => row.op === Op.Open)).toHaveLength(1);
});

it('clears only that channel’s normal renders on close and permits chains after both matching replies', async () => {
  const { host, handle: first } = await startWorker();
  const peer = new FlowPeer({ reviewed: true });
  const second = await peer.mountReady(host);
  const send = () => host.sendChain([stage(second)], block, vi.fn());
  const request = { ...render, t0: block.t0, frames: block.frames };
  for (const handle of [first, second]) handle.send(request);
  second.send(request);
  first.close();
  expect(send()).toBe(false);
  const reply = vi.fn();
  second.onMessage(reply);
  await peer.expectWork(2);
  peer.reply(0, 0.25);
  await until(() => expect(reply).toHaveBeenCalledExactlyOnceWith({
    type: 'block', t0: block.t0, frames: block.frames, ms: 0.1, pcm: new Float32Array(4).fill(0.25),
  }));
  expect(send()).toBe(false);
  peer.reply(1, -0.5);
  await until(() => expect(reply).toHaveBeenCalledTimes(2));
  expect(send()).toBe(true);
  host.cancelChains(0);
  second.close();
});

it('reserves one shared credit pool for queued worker pulls and ordinary renders before moving input', async () => {
  const { host, worker, handle } = await startWorker({ ...hello, role: 'effect' });
  const chain = (t0: number) => host.sendChain([stage(handle)], { ...block, t0, frames: 1 }, vi.fn());
  for (let i = 0; i < 255; i++) handle.send({ ...render, t0: i });
  expect(chain(512)).toBe(true);
  const post = vi.spyOn(worker, 'postMessage');
  const input = Float32Array.of(0.5, 0.25);
  expect(() => handle.send({ ...render, input }, true)).toThrow('pull refused');
  expect(input.byteLength).toBe(8);
  expect(chain(1024)).toBe(false);
  expect(post).not.toHaveBeenCalled();
  host.cancelChains();
  handle.send({ ...render, input }, true);
  expect(input.byteLength).toBe(0);
  expect(chain(1536)).toBe(false);
  handle.close();
});

it('settles only the affected job and revokes its frame even if retirement and teardown fail', async () => {
  const { host, worker, peer, handle } = await startWorker();
  const survivor = await new FlowPeer({ reviewed: true }).mountReady(host);
  const done = vi.fn(), other = vi.fn();
  expect(host.sendChain([stage(handle)], block, done)).toBe(true);
  expect(host.sendChain([stage(survivor)], block, other)).toBe(true);
  const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => { throw Error('control refused'); });
  const flows = host['local'];
  const close = flows.close.bind(flows);
  vi.spyOn(flows, 'close').mockImplementationOnce(channel => {
    close(channel);
    throw Error('already revoked');
  });
  handle.close();
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'channel closed' });
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(other).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledTimes(2);
  expect(host.sinkWorkerFailures).toBe(0);
  survivor.close();
  expect(host['routes'].size).toBe(0);
});

it('rejects the 33rd in-flight block and releases the correct slot after one track is cancelled', async () => {
  const { host, worker, handle } = await startWorker();
  const done = vi.fn(), slow = vi.fn();
  const send = (i: number) => host.sendChain([stage(handle)],
    { ...block, track: i, t0: 512 * i }, done, undefined, slow);
  for (let i = 0; i < 32; i++) expect(send(i)).toBe(true);
  expect(send(32)).toBe(false);
  const errors = vi.spyOn(console, 'error').mockImplementation(vi.fn());
  const fail = () => { throw Error('handler failure'); };
  slow.mockImplementationOnce(fail);
  done.mockImplementationOnce(fail);
  const notice = { t: 'stalled', id: 1, stage: 0, at: Date.now() } as const;
  worker.emit(notice);
  host.cancelChains(0);
  worker.emit(notice);
  expect(slow).toHaveBeenCalledExactlyOnceWith(0);
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'cancelled' });
  expect(errors).toHaveBeenCalledTimes(2);
  expect(() => handle.send({ ...render, t0: 0 })).toThrow('conflicts');
  expect(send(32)).toBe(true);
  host.cancelChains();
  expect(done).toHaveBeenCalledTimes(33);
  handle.close();
});

it.each([[500, 4000], [3000, 5000], [6000, 8000]])(
  'expires a lost chain with a %i ms stage limit while pongs continue', async (slowAfterMs, limit) => {
    const { host, worker, handle } = await startWorker();
    vi.useFakeTimers();
    const done = vi.fn();
    // Drop just the chain. Let the independent heartbeat continue.
    const post = vi.spyOn(worker, 'postMessage').mockImplementationOnce(vi.fn());
    expect(host.sendChain([stage(handle)], { ...block, slowAfterMs }, done)).toBe(true);
    vi.advanceTimersByTime(limit - 1);
    expect(done).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ t: 'ping' }));
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'sink worker unresponsive' });
    expect(host.sinkWorkerFailures).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('confirms stale slow-stage notices only for the current channel and active chain', async () => {
  const { host, worker, handle } = await startWorker();
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const done = vi.fn(), slow = vi.fn();
  const post = vi.spyOn(worker, 'postMessage');
  expect(host.sendChain([stage(handle)], { ...block, slowAfterMs: 1500 }, done, undefined, slow)).toBe(true);
  const ping = { id: 1, stage: 0, t: 'stalled' as const };
  worker.emit({ ...ping, stage: -1, at: 1000 });
  worker.emit({ ...ping, stage: 1, at: 1000 });
  worker.emit({ ...ping, t: 'slow' });
  for (const at of ['750', NaN, 749]) worker.emit({ ...ping, at });
  const confirmations = post.mock.calls.filter(([message]) => message.t === 'confirmSlow');
  expect(confirmations).toHaveLength(4);
  for (const [command] of confirmations) expect(command).toEqual({ t: 'confirmSlow', id: 1, stage: 0 });
  expect(slow).not.toHaveBeenCalled();
  worker.emit({ ...ping, at: 750 });
  expect(slow).toHaveBeenCalledExactlyOnceWith(0);
  host.cancelChains();
  worker.emit({ ...ping, at: 1000 });
  expect(slow).toHaveBeenCalledOnce();
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'cancelled' });
});

it('reclaims both normal and cancelled frame keys at their independent deadlines', async () => {
  const { host, handle, peer } = await startWorker();
  vi.useFakeTimers();
  const send = (t0: number) => host.sendChain([stage(handle)], { ...block, t0 }, vi.fn());
  expect(send(512)).toBe(true);
  host.cancelChains();
  handle.send({ ...render, t0: 1024, frames: 2 });
  vi.advanceTimersByTime(2999);
  expect(send(512)).toBe(false);
  vi.advanceTimersByTime(1);
  expect(send(512)).toBe(true);
  host.cancelChains();
  vi.advanceTimersByTime(1999);
  expect(send(1024)).toBe(false);
  vi.advanceTimersByTime(1);
  expect(send(1024)).toBe(true);
  host.cancelChains();
  handle.close();
  expect(peer.dispose).toHaveBeenCalledOnce();
});

it('ignores malformed and stale worker notices and closes a route only once', async () => {
  const { host, worker, handle, peer } = await startWorker();
  const closed = vi.fn();
  handle.onClosed(closed);
  worker.onmessage?.(new MessageEvent('message'));
  worker.emit({ t: 'device', channel: 'gone', payload: 'stale' });
  expect(closed).not.toHaveBeenCalled();
  peer.close();
  peer.close();
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('peer-closed'));
  expect(host['routes'].size).toBe(0);
  handle.close();
  expect(peer.dispose).toHaveBeenCalledOnce();
});

it('ignores a final signal during recovery when another callback disposes the next route', async () => {
  const { host, worker, handle: first } = await startWorker();
  const next = await new FlowPeer({ reviewed: true }).mountReady(host);
  const a = observe(first), b = observe(next);
  const delivered = vi.fn(), channel = host['handles'].get(first)!.channelId;
  first.onMessage(delivered);
  a.starting.mockImplementation(() => {
    host['receive']({ t: 'message', channel, payload: { type: 'state', id: 'late', state: 1 } });
    next.close();
  });
  worker.onerror!();
  expect(delivered).toHaveBeenCalledExactlyOnceWith(hello);
  expect(a.restored).toHaveBeenCalledOnce();
  expect(b.starting).not.toHaveBeenCalled();
  expect(b.restored).not.toHaveBeenCalled();
  first.close();
});
