import { configure, FlowPeer, hello, render, until } from './flow-peer.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { dedicatedWorkerScope, startRuntimeWorker } from '@kehto/shell';
import { Op } from '@sandwichfarm/flow/types';
import { DeviceHost } from '../src/index.ts';

// Substitute only the browser's iframe mount and dedicated worker global.
// Both runtime controls and the two independent FLOW sessions use real MessagePorts.
const block = { track: 0, t0: 512, frames: 2, bpm: 120, playing: true, direct: false };
const reconfigured = { ms: [], error: 'processor reconfigured' };
const links: MessageChannel[] = [];
let host: DeviceHost | undefined;

afterEach(async () => {
  if (host?.runtimePlacement === 'worker') await host.getRuntimeWorkerStats();
  host?.dispose();
  host = undefined;
  for (const pair of links.splice(0)) {
    pair.port1.close();
    pair.port2.close();
  }
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function workerHost(mode: 'combined' | 'sink' | 'runtime') {
  const worker = new MessageChannel();
  links.push(worker);
  vi.stubGlobal('self', worker.port2);
  worker.port2.start();
  if (mode === 'combined') await import('../src/runtime-sink-worker.ts');
  else if (mode === 'runtime') startRuntimeWorker(dedicatedWorkerScope());
  else await import('../src/sink-worker.ts');
  vi.stubGlobal('Worker', class {
    constructor() {
      return Object.assign(worker.port1, { terminate: () => worker.port1.close() });
    }
  });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', { createElement: () => ({ dataset: {} }) });
  const studio = new DeviceHost(document.createElement('div'), { sinkWorker: mode !== 'runtime', runtimeWorker: mode !== 'sink' });
  host = studio;
  expect(studio.runtimePlacement).toBe(mode === 'sink' ? 'main' : 'worker');
  const instrument = new FlowPeer({ reviewed: true });
  const effect = new FlowPeer({ reviewed: true, ready: { ...hello, role: 'effect', sidechain: true } });
  const stages = [];
  for (const peer of [instrument, effect]) {
    const handle = await peer.mountReady(studio, { timeoutMs: 2000 });
    expect(peer.messages.map(row => row.op)).toEqual([Op.Open, Op.Signal]);
    expect(peer.controls[0]?.meta).toEqual(configure);
    expect(peer.native).toBe(true);
    stages.push({ handle, events: [] });
  }
  return { studio, instrument, effect, stages };
}

it.each(['sink', 'combined'] as const)('runs two bound processors through the %s worker', async mode => {
  const { studio, instrument, effect, stages } = await workerHost(mode);
  const done = vi.fn(), closed = vi.fn();
  stages[0]!.handle.onClosed(closed);
  expect(studio.sendChain(stages, block, done)).toBe(true);
  await instrument.expectWork(1);
  const first = instrument.work[0]!;
  expect(first).toMatchObject({
    op: Op.Work, carrier: 'native', start: 512, count: 2, outputBytes: 16,
    meta: { bpm: 120, playing: true, events: [] },
  });
  const original = Float32Array.of(0.01, -0.5, 0.42, 0.6);
  const dry = original.slice();
  const effectGeneration = effect.messages[0]!.generation;
  expect(effectGeneration).not.toBe(first.generation);
  instrument.reply(0, 0, { generation: effectGeneration });
  instrument.reply(0, 0, { data: new Uint8Array(dry.buffer) });
  expect(dry.byteLength).toBe(0);
  instrument.reply(0, 0);
  await effect.expectWork(1);
  expect(effect.work[0]).toMatchObject({ start: 512, count: 2, data: new Uint8Array(original.buffer) });
  const wet = Float32Array.of(0.24, -0.27, 0.47, 0.34);
  effect.reply(0, 0, { generation: first.generation, id: first.id });
  effect.reply(0, 0, { data: new Uint8Array(wet.slice().buffer) });
  await until(() => expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [0.1, 0.1], pcm: wet }));

  expect(studio.sendChain(stages, { ...block, t0: 1024 }, done)).toBe(true);
  await instrument.expectWork(2);
  studio.cancelChains(0);
  await until(() => expect(instrument.messages.at(-1)).toMatchObject({ op: Op.Cancel, id: instrument.work[1]!.id }));
  instrument.reply(1);
  expect(studio.sendChain(stages, { ...block, t0: 1536 }, done)).toBe(true);
  await instrument.expectWork(3);
  instrument.reply(2, 0, { start: 1535 });
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('invalid-result'));
  expect(done).toHaveBeenCalledTimes(3);
  expect(done.mock.calls[1]![0]).toEqual({ ms: [], error: 'cancelled' });
  expect(done.mock.calls[2]![0]).toEqual({ ms: [], error: 'channel closed' });
  expect(effect.work).toHaveLength(1);
  expect(studio.sinkWorkerFailures).toBe(0);
});

it.each(['runtime', 'sink', 'combined'] as const)('preserves aliased inputs and commits ordered PCM with the %s worker', async mode => {
  const { effect, stages } = await workerHost(mode);
  const { handle } = stages[1]!;
  const replies: unknown[] = [];
  handle.onMessage(value => replies.push(value));
  const request = { ...render, frames: 2, playing: false };
  const input = Float32Array.of(0.5, -1, 0.3, 1);
  const before = input.slice();
  handle.send({ ...request, t0: 0, input, sidechain: new Float32Array(input.buffer) }, true);
  expect(input.byteLength).toBe(16);
  input.fill(0);
  // Only the guest compatibility API may translate legacy i16 data.
  expect(() => handle.send({ ...request, t0: 2, input: 'AAEAAQABAAE=' })).toThrow('effect input');
  const owned = before.slice();
  handle.send({ ...request, t0: 4, input: owned }, true);
  expect(owned.byteLength).toBe(0);
  await effect.expectWork(2);
  const [first, second] = effect.work;
  const bytes = new Uint8Array(before.buffer);
  expect(first).toMatchObject({ start: 0, count: 2, data: bytes, auxiliary: bytes });
  expect(first!.data!.buffer).not.toBe(first!.auxiliary!.buffer);
  expect(second).toMatchObject({ start: 4, count: 2, data: bytes });
  effect.reply(1, 0.5);
  effect.reply(0, 0, { data: new Uint8Array(before.slice().buffer) });
  await until(() => expect(replies).toEqual([
    { type: 'block', t0: 0, frames: 2, pcm: before, ms: 0.1 },
    { type: 'block', t0: 4, frames: 2, pcm: new Float32Array(4).fill(0.5), ms: 0.1 },
  ]));
});

it.each(['sink', 'combined'] as const)('cancels the active %s insert before reconfiguration and waits for ready', async mode => {
  const { studio, instrument, effect, stages } = await workerHost(mode);
  const next = { ...block, t0: 1024, direct: true };
  const open = vi.fn(() => 42), delivered = vi.fn();
  const reenter = vi.fn(() => studio.sendChain(stages, next, vi.fn(), open));
  const done = vi.fn().mockImplementationOnce(reenter);
  const { handle } = stages[1]!;
  handle.onMessage(delivered);
  expect(studio.sendChain(stages, block, done)).toBe(true);
  await instrument.expectWork(1);
  instrument.reply(0, 0.125);
  await effect.expectWork(1);
  handle.send(configure);
  expect(done).toHaveBeenCalledExactlyOnceWith(reconfigured);
  expect(reenter).toHaveReturnedWith(false);

  const input = Float32Array.of(0.25, -0.5);
  expect(() => handle.send({ ...render, input }, true)).toThrow('processor not ready');
  expect(input.byteLength).toBe(8);
  expect(studio.sendChain(stages, next, done, open)).toBe(false);
  expect(open).not.toHaveBeenCalled();
  await until(() => expect(effect.messages.slice(-2)).toMatchObject([
    { op: Op.Cancel, id: effect.work[0]!.id },
    { op: Op.Signal, meta: configure },
  ]));
  effect.reply(0, 0.75);
  effect.signal({ type: 'ready' });
  await until(() => expect(delivered).toHaveBeenCalledExactlyOnceWith({ type: 'ready' }));
  expect(studio.sendChain(stages, next, done, open)).toBe(true);
  expect(open).toHaveBeenCalledOnce();
  await instrument.expectWork(2);
  instrument.reply(1, 0.25);
  await effect.expectWork(2);
  effect.reply(1, -0.5);
  await until(() => expect(done).toHaveBeenCalledTimes(2));
  expect(done.mock.calls[1]![0]).toEqual({ ms: [0.1, 0.1], pcm: new Float32Array(4).fill(-0.5) });
  expect(delivered).toHaveBeenCalledOnce();
  expect(studio.sinkWorkerFailures).toBe(0);
});

it.each(['sink', 'combined'] as const)('does not feed an older %s chain into a newly configured insert', async mode => {
  const { studio, instrument, effect, stages } = await workerHost(mode);
  const done = vi.fn(), delivered = vi.fn();
  const { handle } = stages[1]!;
  handle.onMessage(delivered);
  expect(studio.sendChain(stages, block, done)).toBe(true);
  await instrument.expectWork(1);
  await effect.configure(handle);
  await until(() => expect(delivered).toHaveBeenCalledExactlyOnceWith({ type: 'ready' }));
  await until(() => expect(instrument.messages.at(-1)).toMatchObject({ op: Op.Cancel, id: instrument.work[0]!.id }));
  const barrier = { type: 'state', id: 'check', state: 42 };
  const observe = vi.fn();
  stages[0]!.handle.onMessage(observe);
  instrument.reply(0, 0.125);
  instrument.signal(barrier);
  await until(() => expect(observe).toHaveBeenCalledExactlyOnceWith(barrier));
  expect(effect.work).toHaveLength(0);
  expect(done).toHaveBeenCalledExactlyOnceWith(reconfigured);
});

it.each(['sink', 'combined'] as const)('withdraws old %s source audio before mixing without disrupting another chain', async mode => {
  const { studio, instrument, effect, stages } = await workerHost(mode);
  const other = new FlowPeer({ reviewed: true });
  const unrelated = await other.mountReady(studio);
  const mixer = new MessageChannel();
  links.push(mixer);
  const delivered = vi.fn(), cancelled = vi.fn(), retained = vi.fn();
  const mixed: unknown[] = [];
  mixer.port2.onmessage = ({ data }) => mixed.push(data);
  studio.attachMixer(mixer.port1);
  const source = stages[0]!.handle;
  source.onMessage(delivered);
  const direct = { ...block, direct: true };
  expect(studio.sendChain(stages, { ...direct, token: 41 }, cancelled)).toBe(true);
  expect(studio.sendChain([{ handle: unrelated, events: [] }], { ...direct, track: 1, token: 42 }, retained)).toBe(true);
  await instrument.expectWork(1);
  await other.expectWork(1);
  instrument.reply(0);
  await effect.expectWork(1);
  await instrument.configure(source);
  await until(() => expect(delivered).toHaveBeenCalledExactlyOnceWith({ type: 'ready' }));
  await until(() => expect(effect.messages.at(-1)).toMatchObject({ op: Op.Cancel, id: effect.work[0]!.id }));
  effect.reply(0, 0.75);
  other.reply(0, -0.5);
  await until(() => expect(retained).toHaveBeenCalledExactlyOnceWith({ ms: [0.1] }));
  await until(() => expect(mixed).toEqual([
    { t: 'blk', track: 1, t0: block.t0, token: 42, data: new Float32Array(4).fill(-0.5) },
  ]));
  expect(cancelled).toHaveBeenCalledExactlyOnceWith(reconfigured);
});
