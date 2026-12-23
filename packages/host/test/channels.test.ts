import { fixture, frames, peers } from './device-binding.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkedBlock, DeviceHost } from '../src/index.ts';
import { createRuntimeDeviceFlows } from '../src/runtime-device-flows.ts';
import { bindSinkControl, SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { HostWorkerMessage, WorkerHostMessage } from '../src/worker-protocol.ts';

let host: DeviceHost;
let seq = 0;
const mount = () => host.mount(String(++seq), '', { title: 'tone', hash: '0'.repeat(64) });
const burst = (n: number) => Promise.all(Array.from({ length: n }, () => mount()));

class FakeWorker {
  static latest: FakeWorker | undefined;
  onmessage: ((event: MessageEvent<WorkerHostMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  lastChainId = 0;
  terminated = false;
  ignorePings = false;
  dropAll = false;
  private readonly control = new MessageChannel();
  readonly core = new SinkWorkerCore((message) => queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: message }))));
  constructor() { FakeWorker.latest = this; bindSinkControl(this.control.port1, this.core); }
  postMessage(message: HostWorkerMessage, transfer: Transferable[] = []) {
    if (this.terminated || this.dropAll || (message.t === 'ping' && this.ignorePings)) return;
    if (message.t === 'chain') this.lastChainId = message.id;
    this.control.port2.postMessage(message, transfer);
  }
  emit(message: WorkerHostMessage) { this.onmessage?.(new MessageEvent('message', { data: message })); }
  terminate() { this.terminated = true; this.core.cancel(); this.core.closeLiveness(); this.control.port1.close(); this.control.port2.close(); }
}

beforeEach(() => {
  host = new DeviceHost(document.createElement('div'));
});

afterEach(() => {
  FakeWorker.latest?.terminate();
  FakeWorker.latest = undefined;
});

it('binds the publication identity to distinct mounts and keeps local instances separate', async () => {
  const title = 'tone', hash = 'a'.repeat(64);
  const mounted = await Promise.all(['tone', 'tone', '', undefined].map((dTag, i) =>
    host.mount(String(i), '', { title, hash, dTag })));
  const devices = fixture.register.mock.calls.filter(([, id]) => id.startsWith('dev-'));
  expect(new Set(devices.map(([, id]) => id)).size).toBe(4);
  expect(devices.map(([, , identity]) => identity)).toEqual(
    ['tone', 'tone', '', 'wubl-3'].map(dTag => ({ dTag, aggregateHash: hash })));
  mounted.forEach(handle => handle.close());
});

it('hands off only exclusive effect input and takes immediate snapshots of borrowed audio', async () => {
  const handle = await mount();
  const peer = peers[0]!;
  const retained = Float32Array.of(1, 2), sidechain = Float32Array.of(3, 4), wet = Float32Array.of(5, 6);
  const sub = Float32Array.of(0, 7, 8).subarray(1);
  const render = { type: 'render', frames: 1, events: [], bpm: 120, playing: true, sidechain };
  handle.send({ ...render, t0: 0, input: retained });
  handle.send({ ...render, t0: 1, input: wet }, true);
  handle.send({ ...render, t0: 2, input: sub }, true);
  handle.send({ ...render, t0: 3, input: sidechain }, true);
  retained.fill(0);
  sidechain.fill(0);
  expect(wet.byteLength).toBe(0);
  expect(retained.byteLength).toBe(8);
  expect(sub.byteLength).toBe(8);
  expect(sidechain.byteLength).toBe(8);
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(4));
  for (const [i, first] of [1, 5, 7, 3].entries()) {
    expect(peer.pulls[i]).toMatchObject({ start: i, length: 1,
      payload: { t0: i, input: Float32Array.of(first, first + 1), sidechain: Float32Array.of(3, 4) } });
  }
  handle.close();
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

it('opens one private flow per frame when 128 devices start together', async () => {
  const handles = await burst(128);
  expect(peers).toHaveLength(128);
  expect(new Set(peers.map(p => p.flowId)).size).toBe(128);
  expect(frames.size).toBe(128);
  for (const h of handles) h.close();
  expect(frames.size).toBe(0);
});

it('reclaims the frame when the binding denies a grant without disturbing earlier devices', async () => {
  const handles = await burst(29);
  fixture.load.mockImplementationOnce(start => {
    peers.at(-1)!.target.isAllowed = () => false;
    start();
  });
  await expect(mount()).rejects.toThrow('unavailable');
  expect(frames.size).toBe(29);
  handles.push(await mount());
  expect(frames.size).toBe(30);
  for (const h of handles) h.close();
});

it('releases a remote close only once when the studio also disposes the handle', async () => {
  const handles = await burst(30);
  const peer = peers[0]!, first = handles[0]!;
  const closed = new Promise<string>(resolve => first.onClosed(resolve));
  peer.post({ type: 'flow.close', flowId: peer.flowId });
  expect(await closed).toBe('closed');
  first.close();
  first.close();
  expect(fixture.remove).toHaveBeenCalledOnce();
  handles.push(...await burst(2));
  expect(frames.size).toBe(31);
  for (const h of handles) h.close();
});

it('takes sink ownership and runs a chain through authenticated pulls', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const h = await mount();
  const peer = peers.at(-1)!;
  peer.onPull = pull => peer.reply(pull, Float32Array.of(1, 2, 3, 4), 3);
  const result = await new Promise(resolve => {
    expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:512,frames:2,bpm:120,playing:true,direct:false},resolve)).toBe(true);
  });
  expect(result).toEqual({ms:[3],pcm:new Float32Array([1,2,3,4])});
  // Direct route requested, but the control port has not acknowledged the new token yet.
  const unconfirmed = await new Promise(resolve => {
    expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:768,frames:2,bpm:120,playing:true,direct:true},resolve,() => undefined)).toBe(true);
  });
  expect(unconfirmed).toEqual({ms:[3],pcm:new Float32Array([1,2,3,4])});
  peer.onPull = pull => peer.reply(pull, Float32Array.of(NaN, 0, 0, 0));
  const invalid = await new Promise(resolve => {
    expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:1280,frames:2,bpm:120,playing:true,direct:false},resolve)).toBe(true);
  });
  expect(invalid).toEqual({ms:[],error:'invalid block reply',stage:0});
  peer.onPull = undefined;
  const slow = vi.fn();
  expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:1536,frames:2,bpm:120,playing:true,direct:false,slowAfterMs:1500},vi.fn(),undefined,slow)).toBe(true);
  const worker = FakeWorker.latest!;
  const id = worker.lastChainId;
  worker.emit({ t:'slow', id, stage:0 });
  worker.emit({ t:'slow', id, stage:1 });
  worker.emit({ t:'stalled', id, stage:0, at:Date.now() - 1500 });
  expect(slow).not.toHaveBeenCalled();
  worker.emit({ t:'stalled', id, stage:0, at:Date.now() });
  expect(slow).toHaveBeenCalledOnce();
  expect(slow).toHaveBeenCalledWith(0);
  host.cancelChains();
  h.close();
  const open = vi.fn(() => 44);
  expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:1024,frames:2,bpm:120,playing:true,direct:true},vi.fn(),open)).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it('cancels a moved device’s chain without cancelling the new owner of its old ring', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const [upstream, moved, replacement, revoked] = await burst(4);
  const source = peers[0]!, other = peers[2]!, removed = peers[3]!;
  const rendered = vi.fn();
  for (const peer of peers) peer.onPull = () => rendered(peer.flowId);
  const cancelled = vi.fn(), retained = vi.fn(), late = vi.fn();
  upstream!.onMessage(late);
  const block = {track:0,t0:512,frames:2,bpm:120,playing:true,direct:false};
  const stages = [upstream!, moved!].map(handle => ({handle,events:[]}));
  expect(host.sendChain(stages,block,cancelled)).toBe(true);
  expect(host.sendChain([{handle:replacement!,events:[]}],block,retained)).toBe(true);
  await vi.waitFor(() => expect(rendered.mock.calls).toEqual([[source.flowId],[other.flowId]]));

  host.cancelChains(0, {...moved!});
  const closed = new Promise<string>(resolve => revoked!.onClosed(resolve));
  removed.service.onWindowDestroyed!(removed.windowId);
  expect(await closed).toBe('revoked');
  host.cancelChains(0, revoked!);
  expect(cancelled).not.toHaveBeenCalled();
  expect(retained).not.toHaveBeenCalled();

  const cancelJobs = vi.spyOn(FakeWorker.latest!.core, 'cancelJobs');
  host.cancelChains(1, moved!);
  host.cancelChains(1, moved!);
  expect(cancelled).toHaveBeenCalledWith({ms:[],error:'cancelled'});
  await vi.waitFor(() => expect(cancelJobs).toHaveBeenCalledOnce());
  const pcm = new Float32Array([1,2,3,4]);
  source.reply(source.pulls[0]!, pcm);
  other.reply(other.pulls[0]!, pcm);
  await vi.waitFor(() => expect(source.messages).toContainEqual({
    type: 'flow.cancel', flowId: source.flowId, pullId: source.pulls[0]!.id, reason: 'cancelled',
  }));
  await vi.waitFor(() => expect(retained).toHaveBeenCalledWith({ms:[null],pcm}));
  expect(cancelled).toHaveBeenCalledOnce();
  expect(late).not.toHaveBeenCalled();
  expect(rendered.mock.calls).toEqual([[source.flowId],[other.flowId]]);
});

it('falls back when the sink worker stops answering heartbeats during normal render traffic', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const worker = FakeWorker.latest!;
  worker.ignorePings = true;
  const closed = new Promise<string>((resolve) => handle.onClosed(resolve));
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  try {
    handle.send({ type: 'render', t0: 512, frames: 2, bpm: 120, playing: true, events: [] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await closed).toBe('sink worker unresponsive');
    expect(frames.size).toBe(0);
  } finally { clock.mockRestore(); vi.useRealTimers(); }
});

it('detects an independently terminated sink worker from its owned liveness port', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const worker = FakeWorker.latest!;
  expect(host.sinkWorkerFailures).toBe(0);
  const closed = new Promise<string>(resolve => handle.onClosed(resolve));
  const started = performance.now();
  worker.terminate();
  expect(await closed).toBe('sink worker closed');
  expect(performance.now() - started).toBeLessThan(500);
  expect(frames.size).toBe(0);
  expect(host.sinkWorkerFailures).toBe(1);
  worker.onerror?.(new Event('error') as ErrorEvent);
  expect(host.sinkWorkerFailures).toBe(1);
});

it('reopens an opted-in route in place and reports abandoned normal render times before chain callbacks', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const worker = FakeWorker.latest!;
  const order: string[] = [];
  const reconnecting = vi.fn((_reason: string, _pending: readonly number[]) => order.push('reconnecting'));
  const reconnected = vi.fn(() => order.push('reconnected'));
  const chainDone = vi.fn(() => order.push('chain'));
  handle.onReconnecting?.(reconnecting);
  handle.onReconnected?.(reconnected);
  handle.send({type:'render',t0:768,frames:2,bpm:120,playing:true,events:[]});
  expect(host.sendChain([{handle,events:[]}],{track:0,t0:1024,frames:2,bpm:120,playing:true,direct:false},chainDone)).toBe(true);
  const originalFrame = handle.frame;
  const peer = peers[0]!, oldFlow = peer.flowId;

  worker.terminate();
  await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce());

  expect(reconnecting).toHaveBeenCalledOnce();
  expect(reconnecting).toHaveBeenCalledWith('sink worker closed',[768]);
  expect(order.slice(0,2)).toEqual(['reconnecting','chain']);
  expect(order.at(-1)).toBe('reconnected');
  expect(chainDone).toHaveBeenCalledWith({ms:[],error:'sink worker closed'});
  expect(handle.frame).toBe(originalFrame);
  expect(frames.has(originalFrame)).toBe(true);
  expect(peers).toHaveLength(1);
  expect(peer.flowId).not.toBe(oldFlow);
  handle.send({type:'render',t0:2048,frames:2,bpm:120,playing:true,events:[]});
  await vi.waitFor(() => expect(peer.pulls.at(-1)).toMatchObject({ flowId: peer.flowId, start: 2048 }));
  expect(peer.messages).toContainEqual({ type: 'flow.closed', flowId: oldFlow, reason: 'closed' });
  handle.close();
  expect(frames.size).toBe(0);
});

it('does not count normal device destruction as a sink worker failure', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const worker = FakeWorker.latest!;
  handle.close();
  worker.emit({ t: 'device', channel: 'retired', payload: { type: 'state.get', id: 'late' } });
  for (let tick = 0; tick < 12; tick++) {
    host.advanceSink(tick * 512 * 1000 / 48000);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  expect(worker.terminated).toBe(false);
  expect(host.sinkWorkerFailures).toBe(0);
});

it('uses audio-clock heartbeats without mistaking a delayed device for a dead worker', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const peer = peers.at(-1)!;
  const done = vi.fn();
  expect(host.sendChain([{handle,events:[]}],{track:0,t0:512,frames:2,bpm:120,playing:true,direct:false},done)).toBe(true);
  for (let tick = 0; tick < 12; tick++) {
    host.advanceSink(tick * 512 * 1000 / 48000);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  expect(host.sinkWorkerFailures).toBe(0);
  expect(done).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(1));
  peer.reply(peer.pulls[0]!, new Float32Array(4));
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
  handle.close();
});

it('confirms worker loss within five audio clocks while a chain remains active', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const worker = FakeWorker.latest!;
  worker.dropAll = true;
  const closed = new Promise<string>(resolve => handle.onClosed(resolve));
  const done = vi.fn();
  expect(host.sendChain([{handle,events:[]}],{track:0,t0:512,frames:2,bpm:120,playing:true,direct:false},done)).toBe(true);
  for (let tick = 0; tick < 5; tick++) {
    host.advanceSink(tick * 512 * 1000 / 48000);
    await new Promise(resolve => setTimeout(resolve, 0));
    if (tick < 4) expect(host.sinkWorkerFailures).toBe(0);
  }
  expect(host.sinkWorkerFailures).toBe(1);
  expect(await closed).toBe('sink worker unresponsive');
  expect(host.sinkWorkerFailures).toBe(1);
  expect(done).toHaveBeenCalledWith({ms:[],error:'sink worker unresponsive'});
});

it('restarts its miss window after coalesced audio clocks', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const worker = FakeWorker.latest!;
  worker.dropAll = true;
  const closed = new Promise<string>(resolve => handle.onClosed(resolve));
  const done = vi.fn();
  expect(host.sendChain([{handle,events:[]}],{track:0,t0:512,frames:2,bpm:120,playing:true,direct:false},done)).toBe(true);
  host.advanceSink(0);
  host.advanceSink(512 * 1000 / 48000);
  host.advanceSink(1000); // A paused or coalesced host clock must not count as five missed blocks.
  expect(frames.size).toBe(1);
  expect(host.sinkWorkerFailures).toBe(0);
  for (let n = 1; n <= 6; n++) host.advanceSink(1000 + n / 10);
  expect(host.sinkWorkerFailures).toBe(0);
  for (let tick = 1; tick <= 3; tick++) {
    host.advanceSink(1000 + tick * 512 * 1000 / 48000);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  expect(host.sinkWorkerFailures).toBe(0);
  host.advanceSink(1000 + 4 * 512 * 1000 / 48000);
  expect(host.sinkWorkerFailures).toBe(1);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(await closed).toBe('sink worker unresponsive');
  expect(done).toHaveBeenCalledWith({ms:[],error:'sink worker unresponsive'});
});

it('gives a delayed host event loop grace before declaring the sink worker dead', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const worker = FakeWorker.latest!;
  worker.ignorePings = true;
  const closed = new Promise<string>((resolve) => handle.onClosed(resolve));
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  try {
    handle.send({ type: 'render', t0: 512, frames: 2, bpm: 120, playing: true, events: [] });
    clock.mockReturnValue(1000);
    await vi.advanceTimersByTimeAsync(750);
    expect(frames.size).toBe(1);
    clock.mockReturnValue(1500);
    await vi.advanceTimersByTimeAsync(250);
    expect(await closed).toBe('sink worker unresponsive');
  } finally { clock.mockRestore(); vi.useRealTimers(); }
});


it('continues monitoring an independent sink when the runtime rejects a media port', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  fixture.worker = true;
  fixture.attach.mockImplementation(() => { throw Error('media unavailable'); });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    host = new DeviceHost(document.createElement('div'), {sinkWorker:true,runtimeWorker:true});
    const h = await mount();
    expect(fixture.attach).toHaveBeenCalledOnce();
    expect(host.runtimePlacement).toBe('worker');
    const closed = new Promise<string>(resolve => h.onClosed(resolve));
    FakeWorker.latest!.terminate();
    expect(await closed).toBe('sink worker closed');
    expect(host.sinkWorkerFailures).toBe(1);
  } finally { warn.mockRestore(); }
});

it('keeps ordinary commands and a chain in order on the combined worker', async () => {
  fixture.worker = true;
  const flows = fixture.native = createRuntimeDeviceFlows();
  let sink: MessagePort | undefined, devices: MessagePort | undefined;
  fixture.attach.mockImplementation((target, name, port) => {
    expect(target).toBe('runtime');
    if (name === 'wubl-device-control') { devices = port; flows.attach(port); return; }
    expect(name).toBe('wubl-sink-control');
    sink = port;
    const core = new SinkWorkerCore((value, transfer = []) => port.postMessage(value, transfer), flows);
    flows.chainResult = (id, channel, payload) => core.result(id, channel, payload);
    flows.chainFailure = (id, channel, reason) => core.failure(id, channel, reason);
    flows.chainRetire = channel => core.retire(channel);
    bindSinkControl(port, core);
  });
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true,runtimeWorker:true});
  const h = await mount(), peer = peers[0]!;
  peer.onPull = pull => peer.reply(pull, new Float32Array(4));
  h.send({ type: 'state.set', state: { params: { gain: 1 } } });
  const result = await new Promise(resolve => {
    expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:512,frames:2,bpm:120,playing:true,direct:false},resolve)).toBe(true);
  });
  expect(host.runtimePlacement).toBe('worker');
  expect(fixture.attach).toHaveBeenCalledTimes(2);
  expect(result).toEqual({ms:[null],pcm:new Float32Array(4)});
  expect(peer.messages.map(m => m.type)).toEqual(['flow.opened', 'flow.signal', 'flow.pull']);
  const initial = peer.flowId, reconnected = vi.fn();
  h.onReconnecting?.(vi.fn());
  h.onReconnected?.(reconnected);
  sink?.close();
  await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce());
  expect(host.sinkWorkerFailures).toBe(1);
  expect(peer.flowId).not.toBe(initial);
  const received = vi.fn();
  h.onMessage(received);
  h.send({ type: 'render', t0: 1024, frames: 2, bpm: 120, events: [], playing: true });
  await vi.waitFor(() => expect(received).toHaveBeenCalledWith({type:'block',t0:1024,frames:2,pcm:new Float32Array(4)}));
  const [channel] = [...host['routes'].keys()];
  devices?.postMessage({ t:'message', channel, t0:1024, payload: received.mock.calls[0]![0] });
  devices?.postMessage({ t:'message', channel, payload:'barrier' });
  await vi.waitFor(() => expect(received).toHaveBeenLastCalledWith('barrier'));
  expect(received).toHaveBeenCalledTimes(2);
  h.close();
  expect(fixture.revoke).toHaveBeenCalledOnce();
  devices?.close();
});

it('rejects a worker pull for an unrelated channel, then ignores its queued notices', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('main'), { sinkWorker: true });
  const worker = FakeWorker.latest!;
  const handle = await mount(), done = vi.fn();
  const block = { track:0, t0:0, frames:1, bpm:120, playing:true, direct:false };
  expect(host.sendChain([{handle, events:[]}], block, done)).toBe(true);
  const id = worker.lastChainId;
  worker.emit({ t:'pull', channel:'different', id, payload:{ type:'render', ...block, events:[] } });
  worker.emit({ t:'done', id, ms:[2], pcm:Float32Array.of(0, 0) });
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms:[], error:'invalid worker render request' });
  expect(host.sinkWorkerFailures).toBe(1);
  expect(peers[0]!.pulls).toHaveLength(0);
});

it.each([Error('unavailable'), 'unavailable'])('settles a rejected worker pull without detaching the processor (%s)', async failure => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('main'), { sinkWorker: true });
  const handle = await mount(), done = vi.fn();
  vi.spyOn(host['local'], 'send').mockImplementationOnce(() => { throw failure; });
  const stage = [{handle, events:[]}];
  const block = { track:0, t0:0, frames:1, bpm:120, playing:true, direct:false };
  expect(host.sendChain(stage, block, done)).toBe(true);
  await vi.waitFor(() => expect(done).toHaveBeenCalledExactlyOnceWith({ ms:[], error:'unavailable', stage:0, deliveryFailed:true }));
  const peer = peers[0]!;
  peer.onPull = pull => peer.post({type:'flow.pull.result',flowId:pull.flowId,id:pull.id,error:'unavailable'});
  expect(host.sendChain(stage, { ...block, t0:256 }, done)).toBe(true);
  await vi.waitFor(() => expect(done).toHaveBeenLastCalledWith({ ms:[], error:'unavailable', stage:0 }));
  peer.onPull = pull => peer.reply(pull, Float32Array.of(9, 0.125, -0.5, 9).subarray(1, 3));
  expect(host.sendChain(stage, { ...block, t0:512 }, done)).toBe(true);
  await vi.waitFor(() => expect(done).toHaveBeenLastCalledWith({ ms:[null], pcm:Float32Array.of(0.125, -0.5) }));
  expect(host.sinkWorkerFailures).toBe(0);
  handle.close();
});

it('cancels the outstanding processor pull when a worker expires the chain', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('main'), { sinkWorker: true });
  const worker = FakeWorker.latest!;
  const handle = await mount(), peer = peers[0]!, done = vi.fn();
  const block = { track:0, t0:10, frames:2, bpm:120, playing:true, direct:false };
  expect(host.sendChain([{handle, events:[]}], block, done)).toBe(true);
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(1));
  worker.emit({ t:'done', id:worker.lastChainId, error:'chain timed out', ms:[] });
  await vi.waitFor(() => expect(peer.messages.at(-1)).toEqual({
    type:'flow.cancel', flowId:peer.flowId, pullId:peer.pulls[0]!.id, reason:'expired',
  }));
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms:[], error:'chain timed out' });
  handle.close();
});
