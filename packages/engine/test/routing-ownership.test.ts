import { afterEach, describe, expect, it, vi } from 'vitest';
import { BusGraph } from '../src/generated/engine.js';
import { MASTER_RING, RINGS, RING_TRACKS, RING_RETURNS, mixInto, type RoutingGains } from '../src/mix.ts';
import { MixGraph, NO_LATENCY, RETURN_A, RETURN_B, type MixPlan } from '../src/routing.ts';

const frames = 512;
const length = frames * 2;
const clock = 2 ** 35;
const plane = (n: number) => new Float32Array(length).fill(n);
const samples = (x: Float32Array) => new Uint32Array(x.buffer, x.byteOffset, x.length);
const detach = (x: Float32Array) => structuredClone(x, { transfer: [x.buffer] });

function master(returns: boolean[] = []): MixPlan {
  const direct = new Uint8Array(RINGS);
  direct.fill(1, RING_TRACKS);
  return {
    direct, returns, out: new Int16Array(RINGS).fill(MASTER_RING), groups: [],
    busy: true, masterFx: false, masterRing: true,
  };
}

function gains(): RoutingGains {
  return { rings: new Float32Array(2 * RINGS).fill(1), sends: new Float32Array(RING_TRACKS * RING_RETURNS) };
}

// Instrument the actual generated bindings. An ingress copy uses set, a
// returned Rust span uses the typed-array constructor and a retained Web
// producer uses slice. A fresh destination has only the length argument.
function traffic(render: () => void) {
  let destinations = 0;
  let exports = 0;
  let imports = 0;
  const write = Float32Array.prototype.set;
  const set = vi.spyOn(Float32Array.prototype, 'set').mockImplementation(function (this: Float32Array, src, index) {
    // The calling frame may detach src immediately after the write.
    if (src.length === length) imports++;
    write.call(this, src, index);
  });
  const slice = vi.spyOn(Float32Array.prototype, 'slice');
  vi.stubGlobal('Float32Array', new Proxy(Float32Array, {
    construct(target, args) {
      if (args[0] === length) destinations++;
      if (args[0] instanceof target && args[0].length === length) exports++;
      return Reflect.construct(target, args);
    },
  }));
  try {
    render();
    return { destinations, exports, imports, snapshots: slice.mock.calls.length };
  } finally {
    vi.unstubAllGlobals();
    set.mockRestore();
    slice.mockRestore();
  }
}

afterEach(() => vi.restoreAllMocks());

describe('bus reader ownership', () => {
  it('moves each Web producer after its last read, with exactly one snapshot per delayed reader group', () => {
    const level = gains();
    level.sends.fill(0.5);
    const plan = master([true, true]);
    const sources = [plane(6), plane(-2), plane(0.25)];
    const outputs = new Map<number, Float32Array>();
    const graph = new MixGraph({ start(bus, t0, pcm) {
      graph.done(bus, t0, pcm, true);
      outputs.set(bus, detach(pcm));
    } });
    graph.open(clock, frames, [0, 1, 2], plan, level);
    const costs = traffic(() => {
      for (const i of [1, 2, 0]) {
        const pcm = sources[i]!;
        graph.done(i, clock, pcm, true);
        detach(pcm);
      }
    });
    expect(sources.map(x => x.byteLength)).toEqual([0, 0, 0]);
    expect(costs).toEqual({ destinations: 3, snapshots: 2, imports: 0, exports: 0 });
    expect([...outputs.keys()]).toEqual([RETURN_A, RETURN_B, MASTER_RING]);
    expect(outputs.get(RETURN_A)).toEqual(plane(2.125));
    expect(outputs.get(RETURN_B)).toEqual(plane(2.125));
    expect(outputs.get(MASTER_RING)).toEqual(plane(4.25));
    expect(graph.size).toBe(0);
  });

  it('borrows stable native and export subviews without retaining a second store', () => {
    const slab = new Float32Array(length * 2 + 2).fill(-11);
    const a = slab.subarray(1, length + 1).fill(1);
    const b = slab.subarray(length + 1, -1).fill(0.25);
    const before = slab.slice();
    const out: Float32Array[] = [];
    const graph = new MixGraph({ start(bus, t0, pcm) {
      out.push(pcm);
      graph.done(bus, t0, pcm);
    } });
    const level = gains();
    const idle = { ...NO_LATENCY, any: true, out: new Int32Array(RINGS) };
    idle.out[RETURN_A] = 18;
    graph.open(clock, frames, [0, 1], master(), level, level, idle);
    const costs = traffic(() => {
      graph.done(1, clock, b, false);
      graph.done(1, clock, a, false);
      graph.done(0, clock, a, false);
    });
    expect(costs).toEqual({ destinations: 1, snapshots: 0, imports: 0, exports: 0 });
    expect(slab).toEqual(before);
    expect(out).toEqual([plane(1.25)]);
    expect(out[0]!.buffer.byteLength).toBe(length * 4);
    expect(detach(out[0]!)).toEqual(plane(1.25));
    expect(slab).toEqual(before);
  });

  it('drains multiple synchronous consumers before deciding whether to snapshot', () => {
    const level = gains();
    level.sends[0] = 0.25;
    level.sends[RING_RETURNS] = 0.5;
    const plan = master([true]);
    plan.out[0] = 2;
    plan.direct[1] = plan.direct[2] = 1;
    const a = plane(2);
    const b = plane(3);
    const results: Float32Array[] = [];
    const graph = new MixGraph({ start(bus, t0, pcm) {
      if (bus === 2) graph.done(1, t0, b);
      graph.done(bus, t0, pcm, true);
      results.push(detach(pcm));
    } });
    graph.open(clock, frames, [0, 1], { ...plan, groups: [2], masterRing: false }, level);
    const costs = traffic(() => graph.done(0, clock, a, true));
    detach(a);
    expect(costs).toEqual({ destinations: 2, snapshots: 0, imports: 0, exports: 0 });
    expect(results).toEqual([plane(2), plane(2)]);
    expect(graph.size).toBe(0);
  });

  it('keeps one snapshot for a later send after the synchronous group has consumed a cloned plan', async () => {
    const level = gains();
    level.sends[0] = 0.125;
    level.sends[RING_RETURNS] = 0.5;
    const plan = master([true]);
    plan.out[0] = 2;
    plan.direct[1] = plan.direct[2] = 1;
    const groups = [...Array<number>(300).fill(2), RETURN_A, MASTER_RING, 255];
    const a = plane(8);
    const b = plane(4);
    const received = new Map<number, Float32Array>();
    const graph = new MixGraph({ start(bus, t0, pcm) {
      graph.done(bus, t0, pcm, true);
      received.set(bus, detach(pcm));
    } });
    graph.open(clock, frames, [0, 1], { ...plan, groups, masterRing: false }, level);
    const immediate = traffic(() => graph.done(0, clock, a, true));
    detach(a);
    expect(immediate).toEqual({ destinations: 1, snapshots: 1, imports: 0, exports: 0 });
    expect(received.get(2)).toEqual(plane(8));
    expect(received.has(RETURN_A)).toBe(false);
    await Promise.resolve();
    const later = traffic(() => graph.done(1, clock, b, true));
    detach(b);
    expect(later).toEqual({ destinations: 1, snapshots: 0, imports: 0, exports: 0 });
    expect(received.get(RETURN_A)).toEqual(plane(3));
    expect(graph.size).toBe(0);
  });

  it('resets old references on cancellation, generation replacement and row reuse', () => {
    const sums: number[] = [];
    const graph = new MixGraph({ start(bus, t0, pcm) {
      sums.push(pcm[0]!);
      graph.done(bus, t0, pcm);
    } });
    const open = (at: number) => graph.open(at, frames, [0, 1], master(), gains());
    open(0);
    graph.done(0, 0, plane(1));
    open(0);
    graph.done(1, 0, plane(2));
    graph.failTrack(0);
    open(1);
    graph.done(0, 1, plane(3));
    graph.dropBefore(2);
    open(2);
    graph.failTrack(0);
    graph.done(1, 2, plane(4));
    expect(sums).toEqual([2, 4]);
    expect(graph.size).toBe(0);
  });
});

describe('bus arithmetic and history', () => {
  it.each(['delay', 'automation'])('reuses a resident source across %s and a static send', mode => {
    const level = gains();
    level.sends[0] = 0.25;
    level.sends[RING_RETURNS] = 0.5;
    const end = structuredClone(level);
    const ramp = mode === 'automation';
    if (ramp) end.rings[0] = 0;
    const lat = { ...NO_LATENCY, any: !ramp, out: new Int32Array(RINGS) };
    if (!ramp) lat.out[0] = frames;
    const plan = master([true]);
    plan.out[0] = 2;
    plan.direct[1] = plan.direct[2] = 1;
    const source = plane(2);
    const peer = plane(3);
    const results = new Map<number, Float32Array>();
    const graph = new MixGraph({ start(bus, t0, pcm) {
      graph.done(bus, t0, pcm, true);
      results.set(bus, detach(pcm));
    } });
    graph.open(0, frames, [0, 1], { ...plan, groups: [2], masterRing: false }, level, end, lat);
    const costs = traffic(() => {
      graph.done(0, 0, source, true);
      detach(source);
      graph.done(1, 0, peer, true);
      detach(peer);
    });
    expect(costs).toEqual({ destinations: 1, snapshots: 0, imports: 1, exports: 1 });
    expect(results.get(RETURN_A)).toEqual(plane(2));
    const sum = results.get(2)!;
    expect(sum[0]).toBe(ramp ? 2 : 0);
    expect(sum[length - 2]).toBe(ramp ? 2 / frames : 0);
    expect(sum[length - 1]).toBe(ramp ? 2 : 0);
    expect(graph.size).toBe(0);
  });

  it('preserves Rust accumulation bits across all arrival permutations and does not modify inputs', () => {
    const level = gains();
    level.rings.set([0.71, -0.8125, 0.71, -0.8125, 0.625, 0.25]);
    const first = Float32Array.from(plane(0), (_, i) => (i % 5 ? (i + 1) * 1e5 : -0));
    const sources = [first, first.map(x => -x), Float32Array.from(first, (_, i) => (i - 512) / 101)];
    const before = sources.map(x => x.slice());
    const expected = plane(0);
    sources.forEach((pcm, i) => mixInto(expected, 0, pcm, 0, frames, level.rings[i * 2]!, level.rings[i * 2 + 1]!));
    const outputs: Float32Array[] = [];
    const graph = new MixGraph({ start(bus, t0, pcm) {
      outputs.push(pcm);
      graph.done(bus, t0, pcm);
    } });
    const plan = master();
    for (const first of [0, 1, 2]) {
      const rest = [0, 1, 2].filter(i => i !== first);
      for (const other of [rest, rest.toReversed()]) {
        graph.open(clock, frames, [0, 1, 2], plan, level);
        for (const i of [first, ...other]) graph.done(i, clock, sources[i]!);
      }
    }
    expect(outputs).toHaveLength(6);
    for (const out of outputs) expect(samples(out)).toEqual(samples(expected));
    expect(sources).toEqual(before);
  });

  it('retains the Rust delay path and discards stale delayed history on a direct transition', () => {
    const out: number[] = [];
    const graph = new MixGraph({ start(bus, t0, pcm) {
      out.push(pcm[0]!);
      graph.done(bus, t0, pcm);
    } });
    const plan = master();
    const level = gains();
    const active = { ...NO_LATENCY, any: true, out: new Int32Array(RINGS).fill(frames) };
    const input = plane(3);
    graph.open(0, frames, [0], plan, level, level, active);
    const costs = traffic(() => graph.done(0, 0, input, true));
    expect(costs).toEqual({ destinations: 0, snapshots: 0, imports: 1, exports: 1 });
    detach(input);
    graph.open(frames, frames, [0], plan, level);
    graph.done(0, frames, plane(2));
    graph.open(frames, frames, [0], plan, level, level, active);
    graph.done(0, frames, plane(1));
    expect(out).toEqual([0, 2, 0]);
  });

  it('skips empty direct graph crossings and forgets a compensated key exactly on removal', () => {
    const forget = vi.spyOn(BusGraph.prototype, 'forget_direct');
    const wants = vi.spyOn(BusGraph.prototype, 'wants');
    const graph = new MixGraph({ start() { throw Error('unexpected bus'); } });
    const idle = { ...NO_LATENCY, out: new Int32Array(RINGS), any: true };
    idle.out[RETURN_A] = 32;
    const pcm = plane(1);
    for (let i = 0; i < 32; i++) {
      expect(graph.wants(i, clock)).toBe(false);
      expect(graph.delayDirect(i, clock, pcm, frames, idle)).toBe(pcm);
    }
    expect(wants).not.toHaveBeenCalled();
    expect(forget).not.toHaveBeenCalled();
    const active = { ...idle, delayKeys: [71], out: new Int32Array(RINGS).fill(frames) };
    expect(graph.delayDirect(0, 0, pcm, frames, active)).toEqual(plane(0));
    const moved = { ...NO_LATENCY, delayKeys: [72, 71] };
    expect(graph.delayDirect(0, frames, pcm, frames, moved)).toBe(pcm);
    expect(graph.delayDirect(1, frames, pcm, frames, moved)).toBe(pcm);
    expect(graph.delayDirect(1, frames, pcm, frames, moved)).toBe(pcm);
    expect(forget.mock.calls).toEqual([[71]]);
    expect(graph.delayDirect(0, frames, pcm, frames, active)).toEqual(plane(0));
    graph.clear();
    expect(graph.delayDirect(1, frames, pcm, frames, moved)).toBe(pcm);
    expect(forget).toHaveBeenCalledTimes(1);
  });
});
