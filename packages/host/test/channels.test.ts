import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkedBlock, DeviceHost } from '../src/index.ts';
import { bindSinkControl, SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { HostWorkerMessage, WorkerHostMessage } from '../src/worker-protocol.ts';

// Keep real, asynchronous MessagePorts so a burst of mounts can all be in flight
// before the first channel opens. Only the frame and the Kehto peer are fixtures.
const hello = vi.hoisted(() => vi.fn());
const register = vi.hoisted(() => vi.fn());
const runtimeFixture = vi.hoisted(() => ({ enabled: false, attach: vi.fn(), revoke: vi.fn(), control: null as MessagePort | null }));
vi.mock('@kehto/shell', () => ({
  createShellBridge: (_hooks: unknown, options?: {experimental?: unknown}) => runtimeFixture.enabled && options?.experimental
    ? ({ handleMessage: hello, observeFrame() { return () => {}; }, revokeNapplet: runtimeFixture.revoke, runtimePlacement: 'worker', getIncEndpointId: async (id: string) => id, attachMediaPort: runtimeFixture.attach, destroy() {} })
    : ({ handleMessage: hello, observeFrame() { return () => {}; }, revokeNapplet: runtimeFixture.revoke, runtimePlacement: 'main', runtime: { getIncEndpointId: (id: string) => id } }),
  originRegistry: { register, setEnvironment() {} },
  resolveShellEnvironment: () => ({ capabilities: { domains: [] } }),
  prepareNappletSrcdoc: (html: string) => html,
}));

const peers: { port: MessagePort; channels: Set<string> }[] = [];
const frames = new Set<object>();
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
  vi.stubGlobal('window', { addEventListener() {} });
  vi.stubGlobal('document', {
    body: { append() {} },
    createElement: (tag: string) => {
      if (tag === 'div') return { append: (frame: object) => frames.add(frame) };
      return { style: {}, dataset: {}, sandbox: {}, contentWindow: null, setAttribute() {}, remove() { frames.delete(this); } };
    },
  });
  hello.mockImplementation((event: MessageEvent) => {
    const port = event.ports[0]!;
    const channels = new Set<string>();
    peers.push({ port, channels });
    port.onmessage = ({ data: { type, id, channelId } }) => {
      if (type === 'inc.channel.close') channels.delete(channelId);
      if (type !== 'inc.channel.open') return;
      const reply = { type: 'inc.channel.open.result', id };
      if (channels.size >= 32) return port.postMessage({ ...reply, error: 'channel limit reached' });
      channels.add(id);
      port.postMessage({ ...reply, channelId: id });
    };
  });
  host = new DeviceHost(document.createElement('div'));
});

afterEach(() => {
  FakeWorker.latest?.terminate();
  for (const { port } of peers.splice(0)) port.close();
  frames.clear();
  register.mockReset(); hello.mockReset(); runtimeFixture.enabled = false; runtimeFixture.attach.mockReset(); runtimeFixture.revoke.mockReset();
  runtimeFixture.control?.close(); runtimeFixture.control = null;
  vi.unstubAllGlobals();
});

it('binds the publication identity to distinct mounts and keeps local instances separate', async () => {
  const title = 'tone', hash = 'a'.repeat(64);
  const mounted = await Promise.all(['tone', 'tone', '', undefined].map((dTag, i) =>
    host.mount(String(i), '', { title, hash, dTag })));
  const devices = register.mock.calls.filter(([, id]) => id.startsWith('dev-'));
  expect(new Set(devices.map(([, id]) => id)).size).toBe(4);
  expect(devices.map(([, , identity]) => identity)).toEqual(
    ['tone', 'tone', '', 'wubl-3'].map(dTag => ({ dTag, aggregateHash: hash })));
  mounted.forEach(handle => handle.close());
});

it('hands off an exclusive effect input on the host port but keeps dry, subview and sidechain data', async () => {
  const handle = await mount();
  const port = peers[0]!.port;
  const received = new Promise<number[]>(resolve => {
    const values: number[] = [];
    port.onmessage = ({ data }) => {
      if (data.type !== 'inc.channel.emit') return;
      const p = data.payload;
      values.push(p.input[0] + p.sidechain[0]);
      if (values.length === 3) resolve(values);
    };
  });
  const retained = new Float32Array([1, 2]);
  const sidechain = new Float32Array([3, 4]);
  const wet = new Float32Array([5, 6]);
  const sub = new Float32Array([0, 7, 8]).subarray(1);
  handle.send({ type: 'render', input: retained, sidechain });
  handle.send({ type: 'render', input: wet, sidechain }, true);
  handle.send({ type: 'render', input: sub, sidechain }, true);
  expect(wet.byteLength).toBe(0);
  expect(retained.byteLength).toBe(8);
  expect(sub.byteLength).toBe(8);
  expect(sidechain.byteLength).toBe(8);
  expect(await received).toEqual([4, 8, 10]);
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

it('reserves room for every pending channel when 128 devices start together', async () => {
  const handles = await burst(128);
  expect(peers.map((p) => p.channels.size)).toEqual([30, 30, 30, 30, 8]);
  for (const h of handles) h.close();
  expect(frames.size).toBe(0);
});

it('reclaims the reservation and frame when opening a channel fails', async () => {
  await burst(29);
  const peer = peers[0]!;
  const accept = peer.port.onmessage;
  peer.port.onmessage = ({ data }) => peer.port.postMessage({ type: 'inc.channel.open.result', id: data.id, error: 'unavailable' });
  await expect(mount()).rejects.toThrow('unavailable');
  expect(frames.size).toBe(29);
  peer.port.onmessage = accept;
  await mount();
  expect(peers).toHaveLength(1);
  expect(peer.channels.size).toBe(30);
});

it('releases a remote close only once when the studio also disposes the handle', async () => {
  const [first] = await burst(30);
  const peer = peers[0]!;
  const id = [...peer.channels][0]!;
  const closed = new Promise<string>((resolve) => first!.onClosed(resolve));
  peer.channels.delete(id);
  peer.port.postMessage({ type: 'inc.channel.closed', channelId: id, reason: 'gone' });
  expect(await closed).toBe('gone');
  first!.close();
  first!.close();
  await burst(2);
  expect(peers.map((p) => p.channels.size)).toEqual([30, 1]);
  expect(frames.size).toBe(31);
});

it('takes sink ownership and runs a chain without bypassing the channel', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const h = await mount();
  const peer = peers.at(-1)!;
  const prior = peer.port.onmessage;
  peer.port.onmessage = e => {
    if (e.data.type !== 'inc.channel.emit') { prior?.call(peer.port,e); return; }
    const {channelId,payload} = e.data;
    expect(payload.type).toBe('render');
    peer.port.postMessage({type:'inc.channel.event',channelId,payload:{type:'block',t0:payload.t0,frames:2,pcm:new Float32Array([1,2,3,4]),ms:3}});
  };
  const result = await new Promise(resolve => {
    expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:512,frames:2,bpm:120,playing:true,direct:false},resolve)).toBe(true);
  });
  expect(result).toEqual({ms:[3],pcm:new Float32Array([1,2,3,4])});
  // Direct route requested, but the control port has not acknowledged the new token yet.
  const unconfirmed = await new Promise(resolve => {
    expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:768,frames:2,bpm:120,playing:true,direct:true},resolve,() => undefined)).toBe(true);
  });
  expect(unconfirmed).toEqual({ms:[3],pcm:new Float32Array([1,2,3,4])});
  peer.port.onmessage = e => {
    if (e.data.type !== 'inc.channel.emit') { prior?.call(peer.port,e); return; }
    peer.port.postMessage({type:'inc.channel.event',channelId:e.data.channelId,payload:{type:'block',t0:e.data.payload.t0,frames:2,pcm:new Float32Array([NaN,0,0,0])}});
  };
  const invalid = await new Promise(resolve => {
    expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:1280,frames:2,bpm:120,playing:true,direct:false},resolve)).toBe(true);
  });
  expect(invalid).toEqual({ms:[],error:'invalid block reply',stage:0});
  peer.port.onmessage = () => {};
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
  const peer = peers[0]!;
  const [upstreamId, , replacementId, revokedId] = [...peer.channels];
  const prior = peer.port.onmessage;
  const rendered = vi.fn();
  peer.port.onmessage = event => {
    if (event.data.type === 'inc.channel.emit') rendered(event.data.channelId);
    else prior?.call(peer.port, event);
  };
  const cancelled = vi.fn(), retained = vi.fn(), late = vi.fn();
  upstream!.onMessage(late);
  const block = {track:0,t0:512,frames:2,bpm:120,playing:true,direct:false};
  const stages = [upstream!, moved!].map(handle => ({handle,events:[]}));
  expect(host.sendChain(stages,block,cancelled)).toBe(true);
  expect(host.sendChain([{handle:replacement!,events:[]}],block,retained)).toBe(true);
  await vi.waitFor(() => expect(rendered.mock.calls).toEqual([[upstreamId],[replacementId]]));

  host.cancelChains(0, {...moved!});
  const closed = new Promise<string>(resolve => revoked!.onClosed(resolve));
  peer.port.postMessage({type:'inc.channel.closed',channelId:revokedId,reason:'revoked'});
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
  for (const channelId of [upstreamId, replacementId]) {
    peer.port.postMessage({type:'inc.channel.event',channelId,payload:{type:'block',t0:block.t0,frames:block.frames,pcm}});
  }
  await vi.waitFor(() => expect(retained).toHaveBeenCalledWith({ms:[null],pcm}));
  expect(cancelled).toHaveBeenCalledOnce();
  expect(late).not.toHaveBeenCalled();
  expect(rendered.mock.calls).toEqual([[upstreamId],[replacementId]]);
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
  worker.emit({t:'sinkError',sink:0,reason:'late worker error'});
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
  const oldPeerCount = peers.length;

  worker.terminate();
  await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce());

  expect(reconnecting).toHaveBeenCalledOnce();
  expect(reconnecting).toHaveBeenCalledWith('sink worker closed',[768]);
  expect(order.slice(0,2)).toEqual(['reconnecting','chain']);
  expect(order.at(-1)).toBe('reconnected');
  expect(chainDone).toHaveBeenCalledWith({ms:[],error:'sink worker closed'});
  expect(handle.frame).toBe(originalFrame);
  expect(frames.has(originalFrame)).toBe(true);
  expect(peers.length).toBeGreaterThan(oldPeerCount);

  const replacementPeer = peers.at(-1)!;
  const emitted = new Promise<void>(resolve => {
    const prior = replacementPeer.port.onmessage;
    replacementPeer.port.onmessage = event => {
      if (event.data.type === 'inc.channel.emit') resolve();
      else prior?.call(replacementPeer.port,event);
    };
  });
  handle.send({type:'render',t0:2048,frames:2,bpm:120,playing:true,events:[]});
  await emitted;
  handle.close();
  expect(frames.size).toBe(0);
});

it('does not count normal device destruction as a sink worker failure', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true});
  const handle = await mount();
  const worker = FakeWorker.latest!;
  handle.close();
  worker.emit({t:'sinkError',sink:0,reason:'closed sink error'});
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
  const channelId = [...peer.channels][0]!;
  peer.port.onmessage = () => {}; // Hold the device response while its sink worker keeps answering pings.
  const done = vi.fn();
  expect(host.sendChain([{handle,events:[]}],{track:0,t0:512,frames:2,bpm:120,playing:true,direct:false},done)).toBe(true);
  for (let tick = 0; tick < 12; tick++) {
    host.advanceSink(tick * 512 * 1000 / 48000);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  expect(host.sinkWorkerFailures).toBe(0);
  expect(done).not.toHaveBeenCalled();
  peer.port.postMessage({type:'inc.channel.event',channelId,payload:{type:'block',t0:512,frames:2,pcm:new Float32Array(4)}});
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
  runtimeFixture.enabled = true;
  runtimeFixture.attach.mockImplementation(() => { throw Error('media unavailable'); });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    host = new DeviceHost(document.createElement('div'), {sinkWorker:true,runtimeWorker:true});
    const h = await mount();
    expect(runtimeFixture.attach).toHaveBeenCalledOnce();
    expect(host.runtimePlacement).toBe('worker');
    const closed = new Promise<string>(resolve => h.onClosed(resolve));
    FakeWorker.latest!.terminate();
    expect(await closed).toBe('sink worker closed');
    expect(host.sinkWorkerFailures).toBe(1);
  } finally { warn.mockRestore(); }
});

it('uses only the host control port for combined runtime and authorized sink traffic', async () => {
  runtimeFixture.enabled = true;
  runtimeFixture.attach.mockImplementation((target: string, name: string, port: MessagePort) => {
    expect([target,name]).toEqual(['runtime','wubl-sink-control']);
    runtimeFixture.control = port;
    const core = new SinkWorkerCore((value, transfer = []) => port.postMessage(value, transfer));
    bindSinkControl(port, core);
  });
  host = new DeviceHost(document.createElement('div'), {sinkWorker:true,runtimeWorker:true});
  const h = await mount();
  const peer = peers.at(-1)!;
  const prior = peer.port.onmessage;
  peer.port.onmessage = e => {
    if (e.data.type !== 'inc.channel.emit') { prior?.call(peer.port,e); return; }
    peer.port.postMessage({type:'inc.channel.event',channelId:e.data.channelId,payload:{type:'block',t0:e.data.payload.t0,frames:2,pcm:new Float32Array(4)}});
  };
  const result = await new Promise(resolve => {
    expect(host.sendChain([{handle:h,events:[]}],{track:0,t0:512,frames:2,bpm:120,playing:true,direct:false},resolve)).toBe(true);
  });
  expect(host.runtimePlacement).toBe('worker');
  expect(runtimeFixture.attach).toHaveBeenCalledTimes(1);
  expect(result).toEqual({ms:[null],pcm:new Float32Array(4)});
  const closed = new Promise<string>(resolve => h.onClosed(resolve));
  runtimeFixture.control?.close();
  expect(await closed).toBe('sink worker closed');
  expect(host.sinkWorkerFailures).toBe(1);
  h.close();
  expect(runtimeFixture.revoke).toHaveBeenCalled();
});
