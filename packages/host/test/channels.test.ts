import { fixture } from './device-binding.ts';
import { FlowPeer, hash, hello, render, until } from './flow-peer.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { Op } from '@sandwichfarm/flow/types';
import { encodeRecord } from '@sandwichfarm/flow/wire';
import { checkedBlock, DeviceHost, type DeviceHandle } from '../src/index.ts';
import { start } from './sink-placement.ts';
import { bindSinkControl, SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { HostWorkerMessage, WorkerHostMessage } from '../src/worker-protocol.ts';

const block = { track: 0, t0: 512, frames: 2, bpm: 120, playing: true, direct: false };
const stage = (handle: DeviceHandle) => ({ handle, events: [] });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const stereo = (left: number, right: number) => new Uint8Array(Float32Array.of(left, right).buffer);
const effect = { ...hello, role: 'effect', sidechain: true };

class Sink {
  onmessage: ((event: MessageEvent<WorkerHostMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  lastChainId = 0;
  terminated = false;
  ignorePings = false;
  dropAll = false;
  private readonly control = new MessageChannel();
  readonly core = new SinkWorkerCore((message, transfer) => {
    const data = structuredClone(message, { transfer });
    queueMicrotask(() => this.emit(data));
  });
  private readonly release = bindSinkControl(this.control.port1, this.core);
  postMessage(message: HostWorkerMessage, transfer: Transferable[] = []) {
    if (this.terminated || this.dropAll || (message.t === 'ping' && this.ignorePings)) return;
    if (message.t === 'chain') this.lastChainId = message.id;
    this.control.port2.postMessage(message, transfer);
  }
  emit(data: WorkerHostMessage) { this.onmessage?.(new MessageEvent('message', { data })); }
  terminate() { this.terminated = true; this.release(); this.control.port2.close(); }
}

let active: DeviceHost | undefined;
afterEach(() => {
  active?.dispose();
  active = undefined;
});

function createHost(options?: ConstructorParameters<typeof DeviceHost>[1]) {
  active = new DeviceHost(document.createElement('main'), options);
  return active;
}

async function startSink(runtimeWorker = false) {
  vi.stubGlobal('Worker', Sink);
  const host = createHost({ sinkWorker: true, runtimeWorker });
  const worker = host['worker'];
  if (!(worker instanceof Sink)) throw Error('expected an independent sink worker');
  const peer = new FlowPeer({ reviewed: true });
  const handle = await peer.mountReady(host);
  return { host, worker, handle, peer };
}

it('keeps publication identity local to each independent mount', async () => {
  const host = createHost();
  const ids = ['tone', 'tone', '', undefined];
  const peers = ids.map(() => new FlowPeer());
  const mounted = await Promise.all(peers.map((peer, i) => {
    vi.mocked(mountIframe).mockResolvedValueOnce(peer.iframe);
    return host.mount(String(i), '<title>Tone</title>', { protocol: 'flow', title: 'Tone', hash, dTag: ids[i] });
  }));
  expect(mounted.map(handle => handle.instanceId)).toEqual(['0', '1', '2', '3']);
  expect(new Set(mounted.map(handle => host['handles'].get(handle)?.windowId)).size).toBe(4);
  expect(mounted.map(handle => handle.dTag)).toEqual(ids);
  expect(mounted.map(handle => handle.hash)).toEqual(ids.map(() => hash));
  expect(new Set(mounted.map(handle => handle.frame)).size).toBe(4);
  expect(new Set(peers.map(peer => peer.messages[0]?.generation)).size).toBe(4);
  for (const peer of peers) expect(peer.messages[0]?.meta).not.toHaveProperty('dTag');
});

it('hands off only exclusive effect input and takes immediate snapshots of borrowed audio', async () => {
  const peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(createHost());
  const retained = Float32Array.of(1, 2), sidechain = Float32Array.of(3, 4), wet = Float32Array.of(5, 6);
  const sub = Float32Array.of(0, 7, 8).subarray(1);
  const request = { ...render, sidechain };
  handle.send({ ...request, t0: 0, input: retained });
  handle.send({ ...request, t0: 1, input: wet }, true);
  handle.send({ ...request, t0: 2, input: sub }, true);
  handle.send({ ...request, t0: 3, input: sidechain }, true);
  for (const borrowed of [retained, sidechain, sub]) {
    expect(borrowed.byteLength).toBe(8);
    borrowed.fill(0);
  }
  expect(wet.byteLength).toBe(0);
  await peer.expectWork(4);
  for (const [i, first] of [1, 5, 7, 3].entries()) {
    const work = peer.work[i]!;
    expect(work).toMatchObject({ start: i, count: 1, data: stereo(first, first + 1), auxiliary: stereo(3, 4) });
    expect(work.auxiliary?.buffer).not.toBe(work.data?.buffer);
    expect(work.data?.buffer.byteLength).toBe(8);
  }
});

it('checks float bits, copies shared and partial views before routing, and rejects malformed blocks', () => {
  const full = new Float32Array([0, -0, 1, -1, 1e-44, 3.4028234e38]);
  expect(checkedBlock(full, 3)).toBe(full);
  expect(checkedBlock(full, 2)).toBeNull();
  const sub = full.subarray(2, 4);
  expect(checkedBlock(sub, 1)).toEqual(sub);
  expect(checkedBlock(sub, 1)?.buffer).not.toBe(full.buffer);
  const shared = new Float32Array(new SharedArrayBuffer(8));
  const copy = checkedBlock(shared, 1)!;
  shared[0] = NaN;
  expect(copy[0]).toBe(0);
  expect(copy.buffer).toBeInstanceOf(ArrayBuffer);
  for (const mask of [0xff800000, 0x7f800000, 0x7fa00003, 0xffc00001]) {
    const words = new Uint32Array([0, mask]);
    expect(checkedBlock(new Float32Array(words.buffer), 1)).toBeNull();
  }
});

it('opens one private FLOW session per frame when 128 devices start together', async () => {
  const host = createHost();
  const peers = Array.from({ length: 128 }, () => new FlowPeer({ reviewed: true }));
  const pending = peers.map(peer => peer.mount(host));
  expect(host['pending'].size).toBe(128);
  const handles = await Promise.all(pending);
  expect(host['pending'].size).toBe(0);
  expect(host['routes'].size).toBe(128);
  expect(new Set(handles.map(handle => handle.frame)).size).toBe(128);
  expect(new Set(peers.map(peer => peer.messages[0]?.generation)).size).toBe(128);
  for (const handle of handles) handle.close();
  expect(host['routes'].size).toBe(0);
  for (const peer of peers) expect(peer.dispose).toHaveBeenCalledOnce();
});

it('reclaims a refused introduction without disturbing earlier or later processors', async () => {
  const host = createHost();
  const handles = await Promise.all(Array.from({ length: 29 }, () => new FlowPeer().mount(host)));
  const invalid = new FlowPeer({ ready: { ...hello, transport: 'inc' } });
  await expect(invalid.mount(host)).rejects.toThrow('transport');
  expect(invalid.dispose).toHaveBeenCalledOnce();
  expect(host['pending'].size).toBe(0);
  expect(host['routes'].size).toBe(29);
  handles.push(await new FlowPeer().mount(host));
  expect(host['routes'].size).toBe(30);
  for (const handle of handles) handle.close();
});

it('releases a remote close only once when Studio also disposes the handle', async () => {
  const host = createHost();
  const peers = Array.from({ length: 30 }, () => new FlowPeer());
  const handles = await Promise.all(peers.map(peer => peer.mount(host)));
  const first = handles[0]!, closed = vi.fn();
  first.onClosed(closed);
  peers[0]!.close();
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('peer-closed'));
  first.close();
  first.close();
  expect(peers[0]!.dispose).toHaveBeenCalledOnce();
  await Promise.all([new FlowPeer().mount(host), new FlowPeer().mount(host)]);
  expect(host['routes'].size).toBe(31);
});

it('runs ordered worker chains through authenticated Work and refuses a malformed result', async () => {
  const { host, peer, handle } = await startSink();
  const done = vi.fn(), closed = vi.fn();
  handle.onClosed(closed);
  const pcm = Float32Array.of(1, 2, 3, 4);
  for (const [i, direct] of [false, true].entries()) {
    // An unconfirmed mixer lease still requires a callback with the complete PCM.
    const request = { ...block, t0: block.t0 * (i + 1), direct };
    expect(host.sendChain([stage(handle)], request, done, () => undefined)).toBe(true);
    await peer.expectWork(i + 1);
    expect(peer.work[i]?.start).toBe(request.t0);
    peer.reply(i, 0, { data: new Uint8Array(pcm.slice().buffer), elapsedMs: 3 });
    await until(() => expect(done).toHaveBeenNthCalledWith(i + 1, { ms: [3], pcm }));
  }
  expect(host.sendChain([stage(handle)], { ...block, t0: 1536 }, done)).toBe(true);
  await peer.expectWork(3);
  peer.reply(2, NaN);
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('sample value')));
  expect(done).toHaveBeenNthCalledWith(3, { ms: [], error: 'channel closed' });
  const open = vi.fn(() => 44);
  expect(host.sendChain([stage(handle)], { ...block, direct: true }, done, open)).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it('settles a faulted pull once and keeps another worker chain live', async () => {
  const { host, peer, handle } = await startSink();
  const other = new FlowPeer({ reviewed: true });
  const survivor = await other.mountReady(host);
  const done = vi.fn(), closed = vi.fn(), good = vi.fn();
  handle.onClosed(closed);
  expect(host.sendChain([stage(handle)], block, done)).toBe(true);
  expect(host.sendChain([stage(survivor)], block, good)).toBe(true);
  await Promise.all([peer.expectWork(1), other.expectWork(1)]);
  const { generation, id } = peer.work[0]!;
  const bytes = encodeRecord({ op: Op.Fault, generation, id, meta: 'render-failed' });
  peer.pair.port2.postMessage(bytes, [bytes]);
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('fault-render-failed'));
  other.reply(0);
  await until(() => expect(good).toHaveBeenCalledExactlyOnceWith({ ms: [0.1], pcm: new Float32Array(4).fill(0.25) }));
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'channel closed' });
  expect(host.sinkWorkerFailures).toBe(0);
});

it('cancels a moved device’s chain without cancelling the new owner of its old ring', async () => {
  const { host, worker, peer: source, handle: upstream } = await startSink();
  const insert = new FlowPeer({ reviewed: true, ready: effect });
  const other = new FlowPeer({ reviewed: true }), removed = new FlowPeer({ reviewed: true });
  const moved = await insert.mountReady(host), replacement = await other.mountReady(host), revoked = await removed.mountReady(host);
  const cancelled = vi.fn(), retained = vi.fn(), late = vi.fn(), closed = vi.fn();
  upstream.onMessage(late);
  expect(host.sendChain([stage(upstream), stage(moved)], block, cancelled)).toBe(true);
  expect(host.sendChain([stage(replacement)], block, retained)).toBe(true);
  await Promise.all([source.expectWork(1), other.expectWork(1)]);
  host.cancelChains(0, { ...moved });
  revoked.onClosed(closed);
  removed.close();
  await until(() => expect(closed).toHaveBeenCalledWith('peer-closed'));
  host.cancelChains(0, revoked);
  expect(cancelled).not.toHaveBeenCalled();
  expect(retained).not.toHaveBeenCalled();

  const cancelJobs = vi.spyOn(worker.core, 'cancelJobs');
  host.cancelChains(1, moved);
  host.cancelChains(1, moved);
  expect(cancelled).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'cancelled' });
  await until(() => expect(cancelJobs).toHaveBeenCalledOnce());
  await until(() => expect(source.messages.at(-1)).toMatchObject({ op: Op.Cancel, id: source.work[0]!.id }));
  source.reply(0);
  other.reply(0, 0.5);
  await until(() => expect(retained).toHaveBeenCalledExactlyOnceWith({ ms: [0.1], pcm: new Float32Array(4).fill(0.5) }));
  expect(cancelled).toHaveBeenCalledOnce();
  expect(late).not.toHaveBeenCalled();
  expect(insert.work).toHaveLength(0);
  expect(other.messages.some(message => message.op === Op.Cancel)).toBe(false);
});

it('falls back when the sink worker stops answering heartbeats during normal render traffic', async () => {
  const { host, worker, handle, peer } = await startSink();
  worker.ignorePings = true;
  const closed = vi.fn();
  handle.onClosed(closed);
  vi.useFakeTimers();
  handle.send(render);
  await vi.advanceTimersByTimeAsync(999);
  expect(closed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker unresponsive');
  expect(host.sinkWorkerFailures).toBe(1);
  expect(peer.dispose).toHaveBeenCalledOnce();
});

it('detects an independently terminated sink worker from its owned liveness port', async () => {
  const { host, worker, handle, peer } = await startSink();
  expect(host.sinkWorkerFailures).toBe(0);
  const closed = new Promise<string>(resolve => handle.onClosed(resolve));
  const started = performance.now();
  worker.terminate();
  expect(await closed).toBe('sink worker closed');
  expect(performance.now() - started).toBeLessThan(500);
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(host.sinkWorkerFailures).toBe(1);
  worker.onerror?.(new Event('error') as ErrorEvent);
  expect(host.sinkWorkerFailures).toBe(1);
});

it('reports abandoned renders before chain callbacks and resumes the same ordered processor', async () => {
  const { host, worker, handle, peer } = await startSink();
  const order: string[] = [];
  const reconnecting = vi.fn((_reason: string, _pending: readonly number[]) => order.push('reconnecting'));
  const reconnected = vi.fn(() => order.push('reconnected'));
  const chainDone = vi.fn(() => order.push('chain'));
  const channel = host['handles'].get(handle)!.channelId;
  handle.onReconnecting!(reconnecting);
  handle.onReconnected!(reconnected);
  handle.send({ ...render, t0: 768 });
  expect(host.sendChain([stage(handle)], block, chainDone)).toBe(true);
  await peer.expectWork(2);
  worker.terminate();
  await until(() => expect(reconnected).toHaveBeenCalledOnce());
  expect(reconnecting).toHaveBeenCalledExactlyOnceWith('sink worker closed', [768]);
  expect(order).toEqual(['reconnecting', 'chain', 'reconnected']);
  expect(chainDone).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'sink worker closed' });
  expect(handle.frame).toBe(peer.frame);
  expect(host['handles'].get(handle)?.channelId).not.toBe(channel);
  const inbox = vi.fn();
  handle.onMessage(inbox);
  handle.send({ ...render, t0: 2048 });
  await peer.expectWork(3);
  expect(peer.messages.filter(row => row.op === Op.Open)).toHaveLength(1);
  expect(peer.messages.filter(row => row.op === Op.Cancel).map(row => row.id).sort())
    .toEqual(peer.work.slice(0, 2).map(row => row.id).sort());
  peer.reply(2);
  peer.reply(1);
  peer.reply(0);
  await until(() => expect(inbox).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'block', t0: 2048 })));
  handle.close();
  expect(peer.dispose).toHaveBeenCalledOnce();
});

it('does not count normal device destruction as a sink worker failure', async () => {
  const { host, worker, handle, peer } = await startSink();
  handle.close();
  worker.emit({ t: 'device', channel: 'retired', payload: { type: 'state.get', id: 'late' } });
  for (let i = 0; i < 12; i++) {
    host.advanceSink(i * 512 * 1000 / 48000);
    await tick();
  }
  expect(worker.terminated).toBe(false);
  expect(host.sinkWorkerFailures).toBe(0);
  expect(peer.controls).toHaveLength(1);
});

it('uses audio-clock heartbeats without mistaking a delayed device for a dead worker', async () => {
  const { host, handle, peer } = await startSink();
  const done = vi.fn();
  expect(host.sendChain([stage(handle)], block, done)).toBe(true);
  for (let i = 0; i < 12; i++) {
    host.advanceSink(i * 512 * 1000 / 48000);
    await tick();
  }
  expect(host.sinkWorkerFailures).toBe(0);
  expect(done).not.toHaveBeenCalled();
  await peer.expectWork(1);
  peer.reply(0);
  await until(() => expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [0.1], pcm: new Float32Array(4).fill(0.25) }));
});

it('confirms worker loss within five audio clocks while a chain remains active', async () => {
  const { host, worker, handle } = await startSink();
  worker.dropAll = true;
  const closed = vi.fn(), done = vi.fn();
  handle.onClosed(closed);
  expect(host.sendChain([stage(handle)], block, done)).toBe(true);
  for (let i = 0; i < 5; i++) {
    host.advanceSink(i * 512 * 1000 / 48000);
    await tick();
    if (i < 4) expect(host.sinkWorkerFailures).toBe(0);
  }
  expect(host.sinkWorkerFailures).toBe(1);
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker unresponsive');
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'sink worker unresponsive' });
});

it('restarts its miss window after coalesced audio clocks', async () => {
  const { host, worker, handle } = await startSink();
  worker.dropAll = true;
  const closed = vi.fn(), done = vi.fn();
  handle.onClosed(closed);
  expect(host.sendChain([stage(handle)], block, done)).toBe(true);
  host.advanceSink(0);
  host.advanceSink(512 * 1000 / 48000);
  host.advanceSink(1000);
  expect(host.sinkWorkerFailures).toBe(0);
  for (let n = 1; n <= 6; n++) host.advanceSink(1000 + n / 10);
  expect(host.sinkWorkerFailures).toBe(0);
  for (let i = 1; i <= 3; i++) {
    host.advanceSink(1000 + i * 512 * 1000 / 48000);
    await tick();
  }
  expect(host.sinkWorkerFailures).toBe(0);
  host.advanceSink(1000 + 4 * 512 * 1000 / 48000);
  expect(host.sinkWorkerFailures).toBe(1);
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker unresponsive');
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'sink worker unresponsive' });
});

it('gives a delayed host event loop grace before declaring the sink worker dead', async () => {
  const { worker, handle, peer } = await startSink();
  worker.ignorePings = true;
  const closed = vi.fn();
  handle.onClosed(closed);
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  handle.send(render);
  clock.mockReturnValue(1000);
  await vi.advanceTimersByTimeAsync(750);
  expect(peer.dispose).not.toHaveBeenCalled();
  clock.mockReturnValue(1500);
  await vi.advanceTimersByTimeAsync(250);
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker unresponsive');
});

it('continues monitoring an independent sink when the runtime rejects a media port', async () => {
  fixture.worker = true;
  fixture.attach.mockImplementation(() => { throw Error('media unavailable'); });
  const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  const { host, worker, handle } = await startSink(true);
  expect(warn).toHaveBeenCalledOnce();
  expect(fixture.attach).toHaveBeenCalledOnce();
  expect(fixture.destroy).toHaveBeenCalledOnce();
  expect(host.runtimePlacement).toBe('worker');
  const closed = new Promise<string>(resolve => handle.onClosed(resolve));
  worker.terminate();
  expect(await closed).toBe('sink worker closed');
  expect(host.sinkWorkerFailures).toBe(1);
});

it('keeps ordinary commands and a chain in order on the combined worker', async () => {
  const host = active = start('combined');
  const controls = fixture.attach.mock.calls;
  expect(controls.map(([target, name]) => [target, name])).toEqual([
    ['runtime', 'wubl-sink-control'], ['runtime', 'wubl-device-control'],
  ]);
  const sink = controls[0]![2], devices = controls[1]![2];
  const peer = new FlowPeer({ reviewed: true }), handle = await peer.mountReady(host);
  const state = { type: 'state.set', state: { params: { volume: 1 } } };
  const done = vi.fn();
  handle.send(state);
  expect(host.sendChain([stage(handle)], block, done)).toBe(true);
  await peer.expectWork(1);
  expect(host.runtimePlacement).toBe('worker');
  expect(fixture.attach).toHaveBeenCalledTimes(2);
  expect(peer.messages.map(m => m.op)).toEqual([Op.Open, Op.Signal, Op.Signal, Op.Work]);
  expect(peer.controls[1]?.meta).toEqual(state);
  peer.reply(0, 0);
  await until(() => expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [0.1], pcm: new Float32Array(4) }));
  const initial = host['handles'].get(handle)!.channelId, reconnected = vi.fn();
  handle.onReconnecting!(vi.fn());
  handle.onReconnected!(reconnected);
  const received = vi.fn();
  handle.onMessage(received);
  const retiring = new FlowPeer({ reviewed: true }), closed = vi.fn();
  const noRecovery = await retiring.mountReady(host);
  noRecovery.onClosed(closed);
  sink.close();
  await until(() => expect(received).toHaveBeenCalledExactlyOnceWith(hello));
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker closed');
  expect(retiring.dispose).toHaveBeenCalledOnce();
  expect(reconnected).toHaveBeenCalledOnce();
  expect(host.sinkWorkerFailures).toBe(1);
  const channel = host['handles'].get(handle)!.channelId;
  expect(channel).not.toBe(initial);
  handle.send(render);
  await peer.expectWork(2);
  peer.reply(1, 0);
  const result = { type: 'block', t0: render.t0, frames: 1, ms: 0.1, pcm: new Float32Array(2) };
  await until(() => expect(received).toHaveBeenLastCalledWith(result));
  devices.postMessage({ t: 'block', channel, configuration: 1, t0: render.t0, payload: result });
  devices.postMessage({ t: 'message', channel, payload: 'barrier' });
  await until(() => expect(received).toHaveBeenLastCalledWith('barrier'));
  expect(received).toHaveBeenCalledTimes(3);
  handle.close();
  expect(peer.dispose).toHaveBeenCalledOnce();
  devices.close();
});

it('rejects a worker pull for an unrelated channel, then ignores its queued notices', async () => {
  const { host, worker, handle, peer } = await startSink();
  const done = vi.fn();
  expect(host.sendChain([stage(handle)], block, done)).toBe(true);
  const id = worker.lastChainId;
  worker.emit({ t: 'pull', channel: 'different', id, payload: { type: 'render', ...block, events: [] } });
  worker.emit({ t: 'done', id, ms: [2], pcm: Float32Array.of(0, 0) });
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'invalid worker render request' });
  expect(host.sinkWorkerFailures).toBe(1);
  expect(peer.work).toHaveLength(0);
});

it.each([Error('unavailable'), 'unavailable'])('settles a rejected worker pull without detaching the processor (%s)', async failure => {
  const { host, handle, peer } = await startSink();
  const done = vi.fn();
  vi.spyOn(host['local'], 'send').mockImplementationOnce(() => { throw failure; });
  const stages = [stage(handle)];
  expect(host.sendChain(stages, block, done)).toBe(true);
  await until(() => expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'unavailable', stage: 0, deliveryFailed: true }));
  expect(peer.work).toHaveLength(0);
  expect(host.sendChain(stages, { ...block, t0: 1024 }, done)).toBe(true);
  await peer.expectWork(1);
  peer.reply(0, 0.5);
  await until(() => expect(done).toHaveBeenCalledWith({ ms: [0.1], pcm: new Float32Array(4).fill(0.5) }));
  expect(host.sinkWorkerFailures).toBe(0);
});

it('cancels the outstanding processor pull when a worker expires the chain', async () => {
  const { host, worker, handle, peer } = await startSink();
  const done = vi.fn();
  expect(host.sendChain([stage(handle)], block, done)).toBe(true);
  await peer.expectWork(1);
  worker.emit({ t: 'done', id: worker.lastChainId, error: 'chain timed out', ms: [] });
  await until(() => expect(peer.messages.at(-1)).toMatchObject({ op: Op.Cancel, id: peer.work[0]!.id }));
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'chain timed out' });
  peer.reply(0);
  expect(host.sendChain([stage(handle)], { ...block, t0: 1024 }, done)).toBe(true);
  await peer.expectWork(2);
  peer.reply(1, -0.5);
  await until(() => expect(done).toHaveBeenNthCalledWith(2, { ms: [0.1], pcm: new Float32Array(4).fill(-0.5) }));
});
