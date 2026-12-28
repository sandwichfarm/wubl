import { configure, FlowPeer, hash, hello, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { expect, it, vi } from 'vitest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { Op } from '@sandwichfarm/flow/types';
import { WUBL_FLOW } from '@wubl/protocol';
import { workerEnvelope } from '../src/device-payload.ts';
import { checkedBlock, listenDevice, sha256Hex, workerEligible, type DeviceHandle } from '../src/index.ts';

const effect = { ...hello, role: 'effect', sidechain: true };
const live = { ...render, frames: 512 };
const current = 'b'.repeat(64), deferred = 'c'.repeat(64);
const pins = (pin: string) => ({ hash: pin, applicationPin: pin });
const placements = ['main', 'sink', 'combined'] as const;

it.each([false, true])('moves the original last-reader backing and lends the exact result once for compiled=%s', async wasm => {
  const host = start('main'), peer = new FlowPeer({ reviewed: true, wasm, descriptor: effect, ready: effect });
  const post = vi.spyOn(peer.pair.port1, 'postMessage');
  const results: ArrayBuffer[] = [];
  peer.pair.port1.addEventListener('message', ({ data }) => {
    if (data.op === Op.Result) results.push(data.data);
  });
  const handle = await peer.mountReady(host, {}, effect), received = vi.fn(), check = vi.fn(() => false);
  listenDevice(handle, received, check);
  const input = new Float32Array(1024).fill(0.5), backing = input.buffer;
  const snapshot = vi.spyOn(globalThis, 'structuredClone');
  handle.send({ ...live, input }, true);
  expect(backing.byteLength).toBe(0);
  expect(snapshot).not.toHaveBeenCalled();
  const [body, transfer] = post.mock.calls.at(-1)!;
  expect(body).toMatchObject({ op: Op.Work, meta: 130, outputBytes: 4096, count: 512 });
  expect(body.data).toBe(backing);
  expect(body).not.toHaveProperty('context');
  expect(body).not.toHaveProperty('bypass');
  expect(transfer).toHaveLength(1);
  expect((transfer as Transferable[])[0]).toBe(backing);
  await peer.expectWork(1);
  expect(peer.work[0]?.data).toEqual(new Uint8Array(new Float32Array(1024).fill(0.5).buffer));
  peer.reply(0, 0.125, { elapsedMs: 0.32, meta: { ms: 9999 } });
  await until(() => expect(received).toHaveBeenCalledOnce());
  const [block, pcm] = received.mock.calls[0]!;
  expect(block.ms).toBe(0.32);
  expect(block.pcm).toBe(pcm);
  expect(pcm.buffer).toBe(results[0]);
  expect(check).not.toHaveBeenCalled();
  host.dispose();
});

it('ignores a second argument supplied by a replacement or historical handle', () => {
  const receive = vi.fn(), check = vi.fn(), block = { type: 'block' };
  const mock: DeviceHandle = {
    instanceId: 'mock', hash, send: vi.fn(), onClosed: vi.fn(), close: vi.fn(),
    onMessage(cb) { Reflect.apply(cb, undefined, [block, Float32Array.of(NaN, NaN)]); },
  };
  listenDevice(mock, receive, check);
  expect(receive).toHaveBeenCalledExactlyOnceWith(block);
  expect(check).not.toHaveBeenCalled();
});

it('cannot relay the private validation grant through a different handle', async () => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mountReady(host);
  const proxy = { ...handle, onMessage: handle.onMessage };
  const receive = vi.fn(), check = vi.fn();
  listenDevice(proxy, receive, check);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0);
  await until(() => expect(receive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'block' })));
  expect(check).not.toHaveBeenCalled();
  host.dispose();
});

it.each(placements)('refuses aliases, unsupported descriptors and sidechain moves on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host);
  const input = Float32Array.of(0.75, -0.75);
  const alias = new Uint16Array(input.buffer);
  const aliasCases = [
    { ...render, input, sidechain: input },
    { ...render, input, extras: { values: [alias] } },
    { ...render, input, [Symbol('opaque')]: alias },
    Object.defineProperty({ ...render, input }, 'extra', { value: alias }),
    { ...render, input, other: new Map([[0, alias]]) },
    { ...render, input, other: new DataView(input.buffer) },
  ];
  for (const payload of aliasCases) {
    handle.send(payload, true);
    expect(input.byteLength).toBe(8);
  }
  input.fill(0);
  await peer.expectWork(aliasCases.length);
  for (const work of peer.work) expect(work.data).toEqual(new Uint8Array(Float32Array.of(0.75, -0.75).buffer));
  expect(peer.work[0]?.auxiliary).toEqual(peer.work[0]?.data);
  expect(peer.work[0]?.auxiliary?.buffer).not.toBe(peer.work[0]?.data?.buffer);
  host.dispose();
});

it.each(placements)('proves ownership before a self-replacing getter can change the request on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host);
  for (const key of ['t0', 'frames', 'events'] as const) {
    const input = Float32Array.of(1, 0), payload = { ...render, input };
    Object.defineProperty(payload, key, {
      enumerable: true, configurable: true,
      get() {
        Object.defineProperty(payload, key, { value: render[key], enumerable: true });
        return render[key];
      },
    });
    handle.send(payload, true);
    expect(input.byteLength).toBe(8);
  }
  await peer.expectWork(3);
  host.dispose();
});

it.each(placements)('refuses unstable command discriminators before classification on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host);
  let reads = 0;
  const input = Float32Array.of(1, 0), payload = { ...render, input, get type() { return ++reads > 1 ? 'render' : 'state.get'; } };
  for (const move of [true, false]) expect(() => handle.send(payload, move)).toThrow('invalid device command');
  expect(reads).toBe(0);
  expect(input.byteLength).toBe(8);
  expect(host['normal'].size).toBe(0);
  host.dispose();
});

it('stamps the admitted control kind even if another field rewrites it', () => {
  const value = { get extra() { value.type = 'render'; return 1; }, type: 'state.get' };
  const { payload } = workerEnvelope(value, false);
  expect(payload).toEqual({ type: 'state.get', extra: 1 });
  expect(value.type).toBe('render');
  expect(() => workerEnvelope(value, false)).toThrow('inconsistent device command');
  expect(() => workerEnvelope(null, false)).toThrow('inconsistent device command');
});

it.each(['sink', 'combined'] as const)('checks the last %s credit after a reentrant render getter', async mode => {
  const host = start(mode), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host);
  const route = [...host['routes'].values()][0]!;
  route.queuedRenders = WUBL_FLOW.capacity - 1;
  let submitted = false;
  const input = Float32Array.of(1, 0);
  expect(() => handle.send({ ...render, input, get events() {
    if (!submitted) {
      submitted = true;
      handle.send({ ...render, t0: 24 });
    }
    return [];
  } }, true)).toThrow('device pull refused');
  expect(input.byteLength).toBe(8);
  expect(route.queuedRenders).toBe(WUBL_FLOW.capacity);
  expect(host['normal'].size).toBe(1);
  await peer.expectWork(1);
  expect(peer.work[0]?.start).toBe(24);
  host.dispose();
});

it.each(placements)('refuses a render reconfigured by its events getter on %s before posting Work', async mode => {
  const host = start(mode), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host), received = vi.fn();
  handle.onMessage(received);
  const input = Float32Array.of(1, -1);
  let changed = false;
  const request = { ...render, input, get events() {
    if (!changed) {
      changed = true;
      handle.send(configure);
    }
    return [];
  } };
  const reason = mode === 'main' ? 'processor not ready' : 'device flow changed during admission';
  expect(() => handle.send(request, true)).toThrow(reason);
  expect(input.byteLength).toBe(8);
  const route = host['handles'].get(handle)!;
  expect(route.queuedRenders).toBe(0);
  expect(host['normal'].size).toBe(0);
  if (mode === 'main') expect(host['local']['streams'].get(route.channelId)?.inUse).toBe(0);
  await until(() => expect(peer.controls[1]?.meta).toEqual(configure));
  peer.signal({ type: 'ready' });
  await until(() => expect(received).toHaveBeenCalledExactlyOnceWith({ type: 'ready' }));
  expect(peer.messages.map(m => m.op)).toEqual([Op.Open, Op.Signal, Op.Signal]);
  handle.send({ ...render, input, t0: 24 }, true);
  expect(input.byteLength).toBe(0);
  await peer.expectWork(1);
  expect(peer.work[0]?.start).toBe(24);
  expect(peer.work[0]?.data).toEqual(new Uint8Array(Float32Array.of(1, -1).buffer));
  host.dispose();
});

it.each([
  ['sink', 'slot'], ['combined', 'slot'], ['sink', 'direct'], ['combined', 'direct'],
] as const)('refuses a %s chain reconfigured by a %s getter before opening the mixer', async (mode, field) => {
  const host = start(mode), first = new FlowPeer({ reviewed: true }), second = new FlowPeer({ reviewed: true, ready: effect });
  const source = await first.mountReady(host), insert = await second.mountReady(host);
  const received = vi.fn(), openMixer = vi.fn(() => undefined), done = vi.fn();
  source.onMessage(received);
  const reconfigure = vi.fn().mockImplementationOnce(() => source.send(configure));
  const chain = {
    track: 0, t0: 12, frames: 1, playing: true, bpm: 130,
    get direct() {
      if (field === 'direct') reconfigure();
      return true;
    },
  };
  const stages = [{ handle: source, events: [] }, {
    handle: insert, events: [],
    get slot() {
      if (field === 'slot') reconfigure();
      return { mix: 0.5 };
    },
  }];
  expect(host.sendChain(stages, chain, done, openMixer)).toBe(false);
  expect(reconfigure).toHaveBeenCalledOnce();
  expect(openMixer).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
  expect(host['chains'].size).toBe(0);
  expect(host['inFlight'].size).toBe(0);
  await until(() => expect(first.controls[1]?.meta).toEqual(configure));
  first.signal({ type: 'ready' });
  await until(() => expect(received).toHaveBeenCalledExactlyOnceWith({ type: 'ready' }));
  expect(first.work).toHaveLength(0);
  expect(second.work).toHaveLength(0);
  expect(host.sendChain(stages, chain, done, openMixer)).toBe(true);
  expect(openMixer).toHaveBeenCalledOnce();
  await first.expectWork(1);
  first.reply(0, 0.25);
  await second.expectWork(1);
  second.reply(0, 0.75);
  await until(() => expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [0.1, 0.1], pcm: Float32Array.of(0.5, 0.5) }));
  host.dispose();
});

it.each(placements)('keeps neighbouring and shadowed bytes out of the transfer list on %s', async mode => {
  const host = start(mode), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host);
  const forbidden = Float32Array.of(1, -1), slab = Float32Array.of(1024, 0.5, 0.75, 2048);
  const sub = slab.subarray(1, 3);
  Object.defineProperties(sub, { buffer: { value: forbidden.buffer }, byteOffset: { value: 0 } });
  handle.send({ ...render, input: sub }, true);
  expect(forbidden.byteLength).toBe(8);
  expect(slab.byteLength).toBe(16);
  expect(checkedBlock(sub, 1)).toBeNull();
  slab.fill(0);
  await peer.expectWork(1);
  expect(peer.work[0]?.data).toEqual(new Uint8Array(Float32Array.of(0.5, 0.75).buffer));
  expect(peer.work[0]?.data?.buffer.byteLength).toBe(8);
  host.dispose();
});

it.each(['sink', 'combined'] as const)('bounds both planes and data event backing on the first private %s hop', async mode => {
  const host = start(mode), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host);
  const port = host['worker'];
  if (!(port instanceof MessagePort)) throw new Error('test requires a private sink');
  const post = vi.spyOn(port, 'postMessage');
  const slab = new Float32Array(4096);
  slab.set([0.125, 0.25, 0.5, 0.75], 12);
  const binary = new Uint8Array(slab.buffer, 128, 3).fill(10);
  handle.send({
    ...render, input: slab.subarray(12, 14), sidechain: slab.subarray(14, 16),
    events: [{ kind: 'data', t: 12, data: binary }], hidden: slab,
  }, true);
  expect(slab.byteLength).toBe(16384);
  const [message, transfer] = post.mock.calls.find(([row]) => row.t === 'device')!;
  expect(message.payload).not.toHaveProperty('hidden');
  expect(message.payload.events[0].data.buffer.byteLength).toBe(3);
  expect(transfer).toHaveLength(2);
  for (const plane of [message.payload.input, message.payload.sidechain]) {
    expect(plane.byteLength).toBe(0);
    expect(transfer).toContain(plane.buffer);
  }
  slab.fill(0);
  await peer.expectWork(1);
  expect(peer.work[0]?.data).toEqual(new Uint8Array(Float32Array.of(0.125, 0.25).buffer));
  expect(peer.work[0]?.auxiliary).toEqual(new Uint8Array(Float32Array.of(0.5, 0.75).buffer));
  expect(peer.work[0]?.meta).toMatchObject({ events: [{ data: Uint8Array.of(10, 10, 10) }] });
  host.dispose();
});

it('cannot spend a worker credit after revocation or a changed render interval during admission', async () => {
  const host = start('combined'), peer = new FlowPeer({ reviewed: true, ready: effect });
  const handle = await peer.mountReady(host), input = Float32Array.of(0, 0);
  let t0 = 0;
  expect(() => handle.send({ ...render, input, get t0() { return ++t0; } }, true)).toThrow('inconsistent render interval');
  expect(() => handle.send({ ...render, input, get events() { handle.close(); return []; } }, true))
    .toThrow('device flow changed during admission');
  expect(input.byteLength).toBe(8);
  expect(host['normal'].size).toBe(0);
  expect(peer.work).toHaveLength(0);
  host.dispose();
});

it('sends independent sidechain and main views, preserving mutation and exclusive ownership boundaries', async () => {
  const host = start('main'), peer = new FlowPeer({ ready: effect });
  const post = vi.spyOn(peer.pair.port1, 'postMessage');
  const handle = await peer.mountReady(host);
  const input = Float32Array.of(0.25, 0.75), sidechain = Float32Array.of(0.125, -0.5);
  handle.send({ ...render, input, sidechain });
  const [borrowed, first] = post.mock.calls.at(-1)!;
  expect(borrowed.data).toBe(input.buffer);
  expect(borrowed.auxiliary).toBe(sidechain.buffer);
  expect(first).not.toContain(input.buffer);
  expect(first).not.toContain(sidechain.buffer);
  input.fill(0);
  handle.send({ ...render, input, sidechain }, true);
  const [owned, second] = post.mock.calls.at(-1)!;
  expect(owned.data).toBe(input.buffer);
  expect(second).toContain(input.buffer);
  expect(second).not.toContain(sidechain.buffer);
  expect(input.byteLength).toBe(0);
  expect(sidechain.byteLength).toBe(8);
  sidechain.fill(0);
  await peer.expectWork(2);
  expect(peer.work[0]?.data).toEqual(new Uint8Array(Float32Array.of(0.25, 0.75).buffer));
  expect(peer.work[1]?.data).toEqual(new Uint8Array(8));
  for (const row of peer.work) expect(row.auxiliary).toEqual(new Uint8Array(Float32Array.of(0.125, -0.5).buffer));
  host.dispose();
});

it('never sends shared, resizable, nonfinite or detached main planes', async () => {
  const host = start('main'), peer = new FlowPeer({ ready: effect });
  const handle = await peer.mountReady(host), detached = new Float32Array(2);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  const resize = Reflect.construct(ArrayBuffer, [8, { maxByteLength: 64 }]);
  const bad = [detached, new Float32Array(resize), new Float32Array(new SharedArrayBuffer(8)), Float32Array.of(0, NaN)];
  for (const input of bad) expect(() => handle.send({ ...render, input }, true)).toThrow();
  expect(resize.byteLength).toBe(8);
  expect(peer.work).toHaveLength(0);
  host.dispose();
});

it.each([false, true])('requires a supervised duration from the native projection for compiled=%s', async wasm => {
  const host = start('main'), peer = new FlowPeer({ wasm });
  const handle = await peer.mountReady(host, {}, hello), closed = vi.fn(), receive = vi.fn();
  handle.onMessage(receive);
  handle.onClosed(closed);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0, 0.5, { elapsedMs: undefined, meta: { ms: 0 } });
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('missing supervised duration'));
  expect(receive).not.toHaveBeenCalled();
  host.dispose();
});

it.each([false, true])('preserves ordinary metadata on a restricted or external compiled=%s guest', async wasm => {
  const host = start('main'), peer = new FlowPeer({ wasm });
  const handle = await peer.mountReady(host);
  handle.send(live);
  await peer.expectWork(1);
  expect(peer.work[0]).toMatchObject({ carrier: 'native', meta: { bpm: 130, playing: true, events: [] } });
  host.dispose();
});

it('retains the packed historical adapter and legacy timing without a scalar grant', async () => {
  const host = start('main'), peer = new FlowPeer({ capacity: 1, ready: effect });
  const handle = await peer.mountReady(host, pins(hash), effect), receive = vi.fn();
  handle.onMessage(receive);
  handle.send(live);
  const input = Float32Array.of(5, 5);
  handle.send({ ...render, input }, true);
  input.fill(0);
  await peer.expectWork(1);
  expect(peer.native).toBe(false);
  expect(peer.work[0]?.meta).toMatchObject({ outputBytes: 4096, value: { bpm: 130 } });
  peer.reply(0);
  await peer.expectWork(2);
  expect(peer.work[1]?.data).toEqual(new Uint8Array(Float32Array.of(5, 5).buffer));
  peer.reply(1, 5);
  await until(() => expect(receive).toHaveBeenCalledTimes(2));
  expect(receive.mock.calls[1]![0]).toMatchObject({ ms: 0.1, pcm: Float32Array.of(5, 5) });
  host.dispose();
});

it('binds only the independently registered worker and reports the executed script digest', async () => {
  const host = start('main'), peer = new FlowPeer({ reviewed: true });
  expect(workerEligible(current)).toBe(true);
  expect(workerEligible(hash)).toBe(false);
  expect(workerEligible(deferred)).toBe(false);
  const handle = await peer.mount(host, { placement: 'worker' });
  expect(handle).toMatchObject({ processingWorkerHash: 'd'.repeat(64), projection: 'iframe', hash: current });
  const launch = vi.mocked(mountIframe).mock.calls[0]![0];
  expect(launch.dispatch).toBeUndefined();
  expect(launch.processor).toMatchObject({ documentPin: current, digest: handle.processingWorkerHash });
  expect(peer.native).toBe(true);
  host.dispose();
});

it('keeps deferred reviewed placement native without admitting a worker or dispatch by hash alone', async () => {
  const host = start('main');
  const deferredPeer = new FlowPeer(), signed = new FlowPeer();
  await deferredPeer.mount(host, pins(deferred));
  await signed.mount(host, { hash: current, dTag: 'signed-other' });
  expect(vi.mocked(mountIframe).mock.calls.map(([args]) => args.dispatch)).toEqual(['deferred', undefined]);
  expect(deferredPeer.native && signed.native).toBe(true);
  host.dispose();
});

it('denies a worker before launching any unqualified or ambiguous projection', async () => {
  const host = start('main');
  const base = { title: 'Tone', protocol: 'flow', placement: 'worker' } as const;
  const options = [{ hash: current }, pins(deferred), pins(hash), { ...pins(current), interactive: true }];
  for (const binding of options) {
    await expect(host.mount('denied', '', { ...base, ...binding })).rejects.toThrow('ineligible processor placement');
  }
  await expect(host.mount('signed', '', { ...base, ...pins(current), dTag: '' })).rejects.toThrow('device pin mismatch');
  await expect(host.mount('bytes', Uint8Array.of(1), { ...base, ...pins(current) })).rejects.toThrow('invalid processor placement');
  await expect(host.mount('legacy', '', { ...base, protocol: 'napplet' })).rejects.toThrow('invalid processor placement');
  expect(mountIframe).not.toHaveBeenCalled();
  host.dispose();
});

it('measures the introduction deadline on receipt even when the timer task has not executed', async () => {
  const host = start('main'), peer = new FlowPeer();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const pending = peer.mount(host, { timeoutMs: 2000 });
  clock.mockReturnValue(2100);
  await expect(pending).rejects.toThrow('device did not start');
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(host['routes'].size).toBe(0);
  host.dispose();
});

it('retains an in-flight job on a refused sample rate change and cancels before an admitted reset', async () => {
  const host = start('main'), peer = new FlowPeer();
  const handle = await peer.mountReady(host, { rate: 44100 });
  handle.send(render);
  expect(() => handle.send(configure)).toThrow('sample rate mismatch');
  handle.send({ ...configure, sampleRate: 44100 });
  await until(() => expect(peer.controls).toHaveLength(2));
  expect(peer.messages.map(m => m.op)).toEqual([Op.Open, Op.Signal, Op.Work, Op.Cancel, Op.Signal]);
  expect(peer.messages[3]?.id).toBe(peer.work[0]?.id);
  host.dispose();
});

it('hashes binary artifacts by their exact visible span without a text conversion', async () => {
  const payload = new Uint8Array([0, 65, 66, 67, 0]);
  expect(await sha256Hex(payload.subarray(1, 4))).toBe(await sha256Hex('ABC'));
});

it('does not allow a signed compiled module to claim the reviewed execution grant', async () => {
  const host = start('main');
  const launch = { title: 'Signed', protocol: 'flow', ...pins('e'.repeat(64)), dTag: 'signed-artifact' } as const;
  await expect(host.mount('signed', Uint8Array.of(0), launch)).rejects.toThrow('device pin mismatch');
  host.dispose();
});
