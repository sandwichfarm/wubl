import { expect, it, vi } from 'vitest';
import { BusGraph } from '../src/generated/engine.js';
import loaded from '../src/generated/bindings/engine.js';
import { MASTER_RING, RINGS, RING_RETURNS, RING_TRACKS, type RoutingGains } from '../src/mix.ts';
import { MixGraph, NO_LATENCY, RETURN_A, RETURN_B, type MixPlan } from '../src/routing.ts';

// engine.js already loaded this build's instance synchronously. Inspect only
// its own externrefs, never heap liveness, collection timing or Vec capacity.
const engine = await loaded();
it('inspects the selected engine instance in both release and coverage runs', () => {
  expect('capture_profile' in engine).toBe(Boolean(process.env.WUBL_PROFILES));
});
const Plane = Float32Array;
const frames = 512;
const samples = frames * 2;
const bytes = samples * Plane.BYTES_PER_ELEMENT;
const plane = (n: number) => new Plane(samples).fill(n);
const bits = (pcm: Float32Array) => new Uint32Array(pcm.buffer, pcm.byteOffset, pcm.length);

// The production kernel is frozen. Interpose a count-only forwarder at import
// time and still run the real arithmetic. Never keep the transient Rust view.
type Add = typeof import('../src/bus-input.ts').busInput.add;
const observer = vi.hoisted((): { read?: Add } => ({}));
vi.mock('../src/bus-input.ts', async original => {
  const { busInput } = await original<typeof import('../src/bus-input.ts')>();
  return { busInput: Object.freeze({
    add(...args: Parameters<Add>) {
      observer.read?.(...args);
      busInput.add(...args);
    },
  }) };
});

type Writer = {
  readonly buffer: ArrayBufferLike;
  readonly byteOffset: number;
  readonly BYTES_PER_ELEMENT: number;
  set(data: ArrayLike<number>, index?: number): void;
};

const methods = ['begin', 'align', 'schedule', 'wants', 'done', 'generation', 'bus', 'next', 'drop_before', 'clear'] as const;
const pair = { begin: 1, align: 0, schedule: 1, wants: 4, done: 4, generation: 2, bus: 2, next: 2, drop_before: 0, clear: 0 };
const groupLayout = [146, 73, 1, 1]; // i16 output IDs, direct flags, one group and one return
const gains = [584, 2048]; // 73 stereo ring gains and 64 × 8 send gains, f32

class Census {
  readonly writes = { controls: [] as number[], imports: [] as number[], exports: [] as number[],
    fresh: [] as number[], snapshots: [] as number[] };
  readonly reads: [string, number, number, number][] = [];
  readonly held: { views: string[]; spanBytes: number; parentBytes: number }[] = [];
  private readonly names = new WeakMap<Float32Array, string>();
  private readonly resident = new Map<number, string>();

  tag(name: string, pcm: Float32Array) {
    this.names.set(pcm, name);
    return pcm;
  }

  private identity(pcm: Float32Array) {
    if (pcm.buffer === engine.memory.buffer) return 'resident/' + this.resident.get(pcm.byteOffset);
    return this.names.get(pcm) ?? 'unidentified';
  }

  // The graph can hold multiple views of a single parent. Test spies and
  // fixture owners also have JS references, which are outside this census.
  checkpoint() {
    const table = engine.__wbindgen_externrefs;
    const views: string[] = [];
    const parents = new Set<ArrayBufferLike>();
    let spanBytes = 0, parentBytes = 0;
    for (let i = 0; i < table.length; i++) {
      const view: unknown = table.get(i);
      if (!(view instanceof Plane) || !this.names.has(view)) continue;
      views.push(this.identity(view));
      spanBytes += view.byteLength;
      if (!parents.has(view.buffer)) parentBytes += view.buffer.byteLength;
      parents.add(view.buffer);
    }
    this.held.push({ views: views.sort(), spanBytes, parentBytes });
  }

  private countWrites(proto: Writer) {
    const original = proto.set;
    const record = this;
    vi.spyOn(proto, 'set').mockImplementation(function (this: Writer, src, index) {
      if (this.buffer === engine.memory.buffer && src.length) {
        const n = src.length * this.BYTES_PER_ELEMENT;
        if (src instanceof Plane && src.length === samples) {
          record.writes.imports.push(n);
          record.resident.set(this.byteOffset + (index ?? 0) * Plane.BYTES_PER_ELEMENT, record.identity(src));
        } else record.writes.controls.push(n);
      }
      original.call(this, src, index);
    });
  }

  private countCopies() {
    for (const ctor of [Uint8Array, Uint16Array, Uint32Array, Float64Array, Plane]) this.countWrites(ctor.prototype);
    const original = Plane.prototype.slice;
    const record = this;
    vi.spyOn(Plane.prototype, 'slice').mockImplementation(function (this: Float32Array, first, end) {
      const copy = original.call(this, first, end);
      if (this.buffer === engine.memory.buffer) record.writes.exports.push(copy.byteLength);
      else {
        record.writes.snapshots.push(copy.byteLength);
        record.tag('copy/' + record.identity(this), copy);
      }
      return copy;
    });
    vi.stubGlobal('Float32Array', new Proxy(Plane, {
      construct(ctor, args) {
        const output: Float32Array = Reflect.construct(ctor, args);
        if (args[0] === samples) record.writes.fresh.push(output.byteLength);
        if (args[0] instanceof Plane && args[0].buffer === engine.memory.buffer) record.writes.exports.push(output.byteLength);
        return output;
      },
    }));
  }

  run(work: () => void) {
    try {
      const calls = methods.map(key => [key, vi.spyOn(BusGraph.prototype, key)] as const);
      this.countCopies();
      observer.read = (_dst, src, left, right) => this.reads.push([this.identity(src), src.byteLength, left, right]);
      work();
      return Object.fromEntries(calls.map(([key, spy]) => [key, spy.mock.calls.length]));
    } finally {
      delete observer.read;
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  }
}

function levels(): RoutingGains {
  const sends = new Plane(RING_TRACKS * RING_RETURNS);
  sends[0] = 0.25;
  sends[RING_RETURNS] = 0.5;
  return { rings: new Plane(RINGS * 2).fill(1), sends };
}

function layout(group: boolean, returns: boolean[]): MixPlan {
  const direct = new Uint8Array(RINGS).fill(1, group ? 1 : RING_TRACKS);
  const out = new Int16Array(RINGS).fill(MASTER_RING);
  if (group) out[0] = 2;
  return { out, direct, returns, groups: group ? [2] : [], masterFx: false, masterRing: !group, busy: true };
}

// As in the renderer, ask the graph before every completion, including
// synchronous bus callbacks. Transfer only after every synchronous reader.
function complete(graph: MixGraph, ring: number, at: number, pcm: Float32Array, move = true) {
  if (!graph.wants(ring, at)) throw new Error('unexpected graph owner');
  graph.done(ring, at, pcm, move);
  if (!move) return pcm;
  if (pcm.buffer.byteLength !== bytes || pcm.byteLength !== bytes) throw new Error('unexpected destination backing');
  const moved = new Plane(structuredClone(pcm.buffer, { transfer: [pcm.buffer] }));
  if (pcm.byteLength) throw new Error('producer stayed attached');
  return moved;
}

const roots = (views: string[], parentBytes = views.length * bytes) => ({ views, spanBytes: views.length * bytes, parentBytes });
const reads = (source: string, gain: number) => [source, bytes, gain, gain];

it('counts one graph across static, ramped and delayed groups sharing an unchanged return', () => {
  const plan = layout(true, [true]);
  const level = levels();
  const ramp = levels();
  ramp.rings[0] = 0;
  const delay = { ...NO_LATENCY, any: true, delayKeys: [0, 1, 2], out: new Int32Array(RINGS) };
  delay.out[0] = frames;
  const results = new Map<number, Float32Array>();
  const graph = new MixGraph({ start(bus, at, pcm) {
    results.set(bus, complete(graph, bus, at, pcm));
  } });
  const series = [
    { block: 0, kind: 'static', input: 2, group: 2 },
    { block: 1, kind: 'ramp', input: 4, group: 4 },
    { block: 2, kind: 'delay', input: 6, group: 0 },
    { block: 3, kind: 'delay', input: 8, group: 6 },
    { block: 4, kind: 'static', input: 10, group: 10 },
    // Reopen the same interval. A stale delay history would yield 8.
    { block: 4, kind: 'delay', input: 12, group: 0 },
  ];
  for (const row of series) {
    const record = new Census();
    const at = row.block * frames;
    const a = record.tag('a', plane(row.input));
    const b = record.tag('b', plane(3));
    const moving = row.kind === 'ramp', delayed = row.kind === 'delay';
    const resident = moving || delayed;
    results.clear();
    const calls = record.run(() => {
      graph.open(at, frames, [0, 1], plan, level, moving ? ramp : level, delayed ? delay : NO_LATENCY);
      complete(graph, 0, at, a);
      record.checkpoint();
      complete(graph, 1, at, b);
      record.checkpoint();
    });
    const controls = [...(row.block ? [] : groupLayout), 2, ...(delayed ? [24, 292, 2048] : []), ...gains, ...(moving ? gains : [])];
    expect(calls).toEqual({ ...pair, align: Number(delayed) });
    expect(record.writes).toEqual({ controls, imports: resident ? [bytes] : [], exports: resident ? [bytes] : [],
      snapshots: resident ? [] : [bytes], fresh: resident ? [bytes] : [bytes, bytes] });
    expect(record.reads).toEqual([...(resident ? [] : [reads('a', 1)]),
      reads(resident ? 'resident/a' : 'copy/a', 0.25), reads('b', 0.5)]);
    expect(record.held).toEqual([roots(resident ? [] : ['copy/a']), roots([])]);
    const sum = plane(row.group);
    if (moving) for (let i = 0; i < frames; i++) sum[i * 2] = row.input * (1 - i / frames);
    expect(bits(results.get(2)!)).toEqual(bits(sum));
    expect(bits(results.get(RETURN_A)!)).toEqual(bits(plane(row.input * 0.25 + 1.5)));
    expect(graph.size).toBe(0);
  }
});

it('counts two deferred snapshots and three destinations across nine ordered reads', () => {
  const record = new Census();
  const level = levels();
  level.sends.fill(0.5);
  const master = layout(false, [true, true]);
  const sources = [6, -2, 0.25].map((n, i) => record.tag(String(i), plane(n)));
  const results: [number, Float32Array][] = [];
  const graph = new MixGraph({ start(bus, at, pcm) {
    record.checkpoint();
    results.push([bus, complete(graph, bus, at, pcm)]);
  } });
  const calls = record.run(() => {
    graph.open(0, frames, [0, 1, 2], master, level);
    for (const ring of [1, 2, 0]) {
      complete(graph, ring, 0, sources[ring]!);
      record.checkpoint();
    }
  });
  expect(calls).toEqual({ ...pair, wants: 6, done: 6, generation: 3, bus: 3, next: 3 });
  expect(record.writes).toEqual({ controls: [146, 73, 2, 3, ...gains], imports: [], exports: [],
    fresh: [bytes, bytes, bytes], snapshots: [bytes, bytes] });
  const order = ['0', 'copy/1', 'copy/2'];
  expect(record.reads).toEqual([0.5, 0.5, 1].flatMap(g => order.map(id => reads(id, g))));
  expect(record.held).toEqual([roots(['copy/1']), roots(['copy/1', 'copy/2']), roots(order), roots(order), roots([]), roots([])]);
  expect(results).toEqual([[RETURN_A, plane(2.125)], [RETURN_B, plane(2.125)], [MASTER_RING, plane(4.25)]]);
  expect(graph.size).toBe(0);
});

it('keeps the original source through reentrant completion and releases it on the final read', () => {
  const record = new Census();
  const level = levels();
  const plan = layout(true, [true]);
  const a = record.tag('a', plane(8));
  const b = record.tag('b', plane(6));
  const results: [number, Float32Array][] = [];
  const graph = new MixGraph({ start(bus, at, pcm) {
    record.checkpoint();
    if (bus === 2) {
      complete(graph, 1, at, b, false);
      record.checkpoint();
    }
    results.push([bus, complete(graph, bus, at, pcm)]);
  } });
  const calls = record.run(() => {
    graph.open(0, frames, [0, 1], plan, level);
    complete(graph, 0, 0, a);
    record.checkpoint();
  });
  expect(calls).toEqual(pair);
  expect(record.writes).toEqual({ controls: [...groupLayout, 2, ...gains], imports: [], exports: [],
    fresh: [bytes, bytes], snapshots: [] });
  expect(record.held).toEqual([roots(['a']), roots(['a', 'b']), roots([]), roots([])]);
  expect(record.reads).toEqual([reads('a', 1), reads('a', 0.25), reads('b', 0.5)]);
  expect(results).toEqual([[2, plane(8)], [RETURN_A, plane(5)]]);
  expect(b).toEqual(plane(6));
  expect(graph.size).toBe(0);
});

it('counts distinct retained parent bytes at acquisition, last read, cancellation, replacement and clear', () => {
  const record = new Census();
  const master = layout(false, []);
  const level = levels();
  const slab = new Plane(2 * samples + 2).fill(-11);
  const a = record.tag('a', slab.subarray(1, 1 + samples).fill(1));
  const b = record.tag('b', slab.subarray(1 + samples, -1).fill(2));
  const c = record.tag('c', plane(4));
  const before = slab.slice();
  const output: Float32Array[] = [];
  const graph = new MixGraph({ start(bus, at, pcm) {
    output.push(complete(graph, bus, at, pcm));
  } });
  const open = (at: number) => graph.open(at, frames, [0, 1, 2], master, level);
  const calls = record.run(() => {
    open(0);
    complete(graph, 1, 0, b, false);
    record.checkpoint();
    complete(graph, 0, 0, a, false);
    record.checkpoint();
    complete(graph, 2, 0, c, false);
    record.checkpoint();
    open(frames);
    complete(graph, 0, frames, a, false);
    record.checkpoint();
    graph.dropBefore(frames + 1);
    record.checkpoint();
    open(2 * frames);
    complete(graph, 1, 2 * frames, b, false);
    record.checkpoint();
    open(2 * frames);
    record.checkpoint();
    complete(graph, 0, 2 * frames, a, false);
    record.checkpoint();
    graph.clear();
    record.checkpoint();
  });
  expect(calls).toEqual({ begin: 4, align: 0, schedule: 4, wants: 7, done: 7,
    generation: 1, bus: 1, next: 1, drop_before: 1, clear: 1 });
  expect(record.writes).toEqual({ controls: [146, 73, ...Array.from({ length: 4 }, () => [3, ...gains]).flat()],
    imports: [], exports: [], fresh: [bytes], snapshots: [] });
  const fromSlab = (views: string[]) => roots(views, 8_200);
  expect(record.held).toEqual([fromSlab(['b']), fromSlab(['a', 'b']), roots([]),
    fromSlab(['a']), roots([]), fromSlab(['b']), roots([]), fromSlab(['a']), roots([])]);
  expect(record.reads).toEqual(['a', 'b', 'c'].map(s => reads(s, 1)));
  expect(output).toEqual([plane(7)]);
  expect(slab).toEqual(before);
  expect(graph.size).toBe(0);
});
