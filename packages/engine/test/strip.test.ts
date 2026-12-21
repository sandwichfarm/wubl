import { describe, expect, it } from 'vitest';
import {
  applyWidth, checkProject, DelayBank, DelayLine, emptyProject, MASTER_CHAIN, mixDirect, mixInto, mixLatency, MixGraph, mixPlan, newTrack, NO_LATENCY,
  normalizeProject, projectGains, RETURN_A, RING_RETURNS, RINGS, slotActive, slotInput, slotOutput, StripBank, StripDsp, withChainEffects, withSend,
  withSlotShape, withStrip, type Project,
} from '../src/index.ts';

const SR = 48000;
const B = 512;

/** Steady-state gain (dB) of a sine at `freq` through a strip with settings `s`, run block by block. */
function gainDb(freq: number, s: { hpf?: number; lpf?: number }): number {
  const dsp = new StripDsp(SR);
  const blocks = Math.ceil(SR / B); // one second: well past the filters' settling
  let inE = 0, outE = 0;
  for (let b = 0; b < blocks; b++) {
    const x = new Float32Array(B * 2);
    for (let i = 0; i < B; i++) x[i * 2] = x[i * 2 + 1] = Math.sin((2 * Math.PI * freq * (b * B + i)) / SR);
    const y = dsp.process(x, b * B, B, s);
    if (b < blocks / 2) continue;
    for (let i = 0; i < B * 2; i++) { inE += x[i]! * x[i]!; outE += y[i]! * y[i]!; }
  }
  return 10 * Math.log10(outE / inE);
}

describe('strip filters', () => {
  it('high-pass: -3 dB at the cutoff, flat in the passband, falling 12 dB/oct below', () => {
    expect(Math.abs(gainDb(1000, { hpf: 1000 }) + 3.0103)).toBeLessThan(0.1);
    expect(Math.abs(gainDb(120, { hpf: 120 }) + 3.0103)).toBeLessThan(0.1);
    expect(Math.abs(gainDb(8000, { hpf: 100 }))).toBeLessThan(0.1);
    // One octave below: ~ -12.3 dB for a 2-pole Butterworth.
    expect(gainDb(500, { hpf: 1000 })).toBeLessThan(-11);
  });

  it('low-pass: -3 dB at the cutoff, flat in the passband', () => {
    expect(Math.abs(gainDb(1000, { lpf: 1000 }) + 3.0103)).toBeLessThan(0.1);
    expect(Math.abs(gainDb(5000, { lpf: 5000 }) + 3.0103)).toBeLessThan(0.1);
    expect(Math.abs(gainDb(100, { lpf: 8000 }))).toBeLessThan(0.1);
    expect(gainDb(4000, { lpf: 1000 })).toBeLessThan(-22);
  });

  it('passes a block through untouched (same array) when off, and starts again from silence after a gap', () => {
    const dsp = new StripDsp(SR);
    const x = new Float32Array(B * 2).fill(0.5);
    expect(dsp.process(x, 0, B, {})).toBe(x);
    expect(dsp.process(x, B, B, { lpf: 20000, width: 1 })).toBe(x);
    const bank = new StripBank(SR);
    const a = bank.process('t', 0, x, B, { lpf: 500 });
    const b1 = bank.process('t', B, x, B, { lpf: 500 });
    const fresh = new StripBank(SR).process('t', 0, x, B, { lpf: 500 });
    expect(a).toEqual(fresh);
    expect(b1).not.toEqual(fresh); // contiguous: state carried
    expect(bank.process('t', 10 * B, x, B, { lpf: 500 })).toEqual(fresh); // a skip: from silence
  });
});

describe('strip width', () => {
  const noisy = () => { const x = new Float32Array(B * 2); for (let i = 0; i < x.length; i++) x[i] = Math.sin(i * 0.37) * 0.8 + Math.cos(i * 1.3) * 0.1; return x; };

  it('width 0 makes L and R exactly equal (mono), width 1 is the identity', () => {
    const x = noisy();
    const y = new StripDsp(SR).process(x, 0, B, { width: 0 });
    for (let i = 0; i < B; i++) expect(y[i * 2]).toBe(y[i * 2 + 1]);
    for (let i = 0; i < B; i++) expect(y[i * 2]).toBeCloseTo((x[i * 2]! + x[i * 2 + 1]!) / 2, 6);
    const z = noisy();
    applyWidth(z, B, 1);
    expect(z).toEqual(noisy());
    expect(new StripDsp(SR).process(x, 0, B, { width: 1 })).toBe(x);
  });

  it('width 2 doubles the side and keeps the mid', () => {
    const x = noisy();
    const y = new StripDsp(SR).process(x, 0, B, { width: 2 });
    for (let i = 0; i < B; i++) {
      expect((y[i * 2]! + y[i * 2 + 1]!) / 2).toBeCloseTo((x[i * 2]! + x[i * 2 + 1]!) / 2, 5);
      expect((y[i * 2]! - y[i * 2 + 1]!) / 2).toBeCloseTo(x[i * 2]! - x[i * 2 + 1]!, 5);
    }
  });
});

describe('delay lines', () => {
  it('delay an impulse by exactly n frames across blocks, longer than a block too', () => {
    for (const d of [1, 100, 511, 512, 700, 1500]) {
      const line = new DelayLine(d);
      const outs: number[] = [];
      for (let b = 0; b < 5; b++) {
        const x = new Float32Array(B * 2);
        if (b === 0) { x[20] = 1; x[21] = -1; }
        const y = line.process(x, B);
        for (let i = 0; i < B; i++) if (y[i * 2] !== 0) outs.push(b * B + i);
      }
      expect(outs).toEqual([10 + d]);
    }
  });

  it('a bank passes delay 0 through (same array), keeps time through silence and restarts after a gap', () => {
    const bank = new DelayBank();
    const x = new Float32Array(B * 2).fill(1);
    expect(bank.process('e', 0, x, B, 0)).toBe(x);
    const a = bank.process('e', 0, x, B, 10)!;
    expect(a[0]).toBe(0);
    expect(a[20]).toBe(1);
    const b1 = bank.process('e', B, null, B, 10)!;
    expect(b1[0]).toBe(1); // the tail of the last block
    expect(b1[20]).toBe(0);
    const c = bank.process('e', 5 * B, x, B, 10)!;
    expect(c[0]).toBe(0); // a gap: from silence
  });
});

describe('effect slot shape (mid/side, dry/wet)', () => {
  const dry = new Float32Array(B * 2);
  for (let i = 0; i < B; i++) { dry[i * 2] = Math.sin(i * 0.1); dry[i * 2 + 1] = 0.3 * Math.cos(i * 0.05); }
  const wet = new Float32Array(B * 2);
  for (let i = 0; i < wet.length; i++) wet[i] = 0.5 * Math.sin(i * 0.02);

  it('mix 0 is the dry exactly, mix 1 the wet exactly (the same array)', () => {
    expect(slotOutput(wet, dry, B, undefined, 0)).toEqual(dry);
    expect(slotOutput(wet, dry, B, undefined, 1)).toBe(wet);
    expect(slotOutput(wet, dry, B, undefined, undefined)).toBe(wet);
    const half = slotOutput(wet, dry, B, undefined, 0.5);
    for (let i = 0; i < 8; i++) expect(half[i]).toBeCloseTo(0.5 * dry[i]! + 0.5 * wet[i]!, 6);
    expect(slotActive(undefined, 1)).toBe(false);
    expect(slotActive(undefined, undefined)).toBe(false);
    expect(slotActive(undefined, 0.5)).toBe(true);
    expect(slotActive('side', undefined)).toBe(true);
  });

  it("'mid' sends the effect the mid on both channels and leaves the side untouched", () => {
    const sent = slotInput(dry, B, 'mid');
    for (let i = 0; i < B; i++) { expect(sent[i * 2]).toBe(sent[i * 2 + 1]); expect(sent[i * 2]).toBeCloseTo((dry[i * 2]! + dry[i * 2 + 1]!) / 2, 7); }
    // An "effect" that halves its input.
    const out = slotOutput(sent.map((v) => v * 0.5), dry, B, 'mid', 1);
    for (let i = 0; i < B; i++) {
      const dl = dry[i * 2]!, dr = dry[i * 2 + 1]!;
      expect((out[i * 2]! - out[i * 2 + 1]!) / 2).toBeCloseTo((dl - dr) / 2, 6);
      expect((out[i * 2]! + out[i * 2 + 1]!) / 2).toBeCloseTo((dl + dr) / 4, 6);
    }
  });

  it("'side' processes the side and leaves the mid untouched; a stereo slot gets its input as is", () => {
    const sent = slotInput(dry, B, 'side');
    for (let i = 0; i < B; i++) expect(sent[i * 2]).toBeCloseTo((dry[i * 2]! - dry[i * 2 + 1]!) / 2, 7);
    const out = slotOutput(sent.map(() => 0), dry, B, 'side', 1);
    for (let i = 0; i < B; i++) {
      expect(out[i * 2]).toBe(out[i * 2 + 1]); // side gone: mono
      expect(out[i * 2]).toBeCloseTo((dry[i * 2]! + dry[i * 2 + 1]!) / 2, 6);
    }
    expect(slotInput(dry, B, undefined)).toBe(dry);
  });
});

// ---------------------------------------------------------------- latency

const inst = (id: string) => ({ id, kind: 'poly', params: {} });
const impulse = (at: number, frames = B) => { const x = new Float32Array(frames * 2); x[at * 2] = 1; x[at * 2 + 1] = 1; return x; };
const firstHit = (x: Float32Array) => { for (let i = 0; i < x.length; i += 2) if (x[i] !== 0) return i / 2; return -1; };
const hits = (x: Float32Array) => { const out: number[] = []; for (let i = 0; i < x.length; i += 2) if (x[i] !== 0) out.push(i / 2); return out; };

function twoTracks(group: boolean): Project {
  const p = emptyProject();
  const g = newTrack(2, { group: true, name: 'BUS' });
  const tracks = [{ ...p.tracks[0]!, instrument: inst('a'), volume: 0 }, { ...p.tracks[1]!, instrument: inst('b'), volume: 0 }, g].map((t, i) => (group && i < 2 ? { ...t, output: g.id } : t));
  return normalizeProject({ ...p, tracks, arrangement: { lanes: [[], [], []], loop: { startTick: 0, endTick: 3840, on: false }, markers: [] } });
}

describe('latency compensation', () => {
  it('no declared latency: nothing is delayed', () => {
    const p = twoTracks(true);
    expect(mixLatency(p, () => 0)).toBe(NO_LATENCY);
  });

  it('computes arrival per sum and the delay per edge', () => {
    let p = twoTracks(true);
    p = { ...p, tracks: p.tracks.map((t, i) => (i === 1 ? withSend(t, 0, { db: 0 }) : t)) };
    const lat = mixLatency(p, (c) => (c === 0 ? 100 : c === RETURN_A ? 7 : 0));
    expect(lat.arrival[2]).toBe(100); // the group waits for track 0
    expect(lat.out[0]).toBe(0);
    expect(lat.out[1]).toBe(100);
    expect(lat.sends[1 * RING_RETURNS + 0]).toBe(0); // the only sender
    // Master: the group (100), return A (0 + 7), return B (0): everything lines up at 100.
    expect(lat.total).toBe(100);
    expect(lat.out[2]).toBe(0);
    expect(lat.out[RETURN_A]).toBe(93);
    expect(lat.out[RETURN_A + 1]).toBe(100);
  });

  it('an impulse on two tracks into a group lines up at the group to the sample', () => {
    const p = twoTracks(true);
    const plan = mixPlan(p);
    const g = projectGains(p);
    const lat = mixLatency(p, (c) => (c === 0 ? 100 : 0));
    const got: Float32Array[] = [];
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { if (c === 2) got.push(pcm); graph.done(c, t0, pcm); } });
    // Track 0's chain is 100 frames late: its impulse (at 30) comes out at 130. Track 1's is on time at 30.
    for (let b = 0; b < 3; b++) {
      graph.open(b * B, B, [0, 1], plan, g, g, lat);
      graph.done(0, b * B, b === 0 ? impulse(130) : new Float32Array(B * 2));
      graph.done(1, b * B, b === 0 ? impulse(30) : new Float32Array(B * 2));
    }
    expect(hits(got[0]!)).toEqual([130]);
    // Both at full scale through 0 dB faders (pan law aside): the sum is one impulse, twice as loud as one.
    const solo = new Float32Array(B * 2);
    mixInto(solo, 0, impulse(130), 0, B, g.rings[0]!, g.rings[1]!);
    mixInto(solo, 0, impulse(130), 0, B, g.rings[2]!, g.rings[3]!);
    expect(got[0]).toEqual(solo);
    expect(hits(got[1]!)).toEqual([]);
  });

  it('two direct strips to the master line up in the mix (the exporter path)', () => {
    const p = twoTracks(false);
    const plan = mixPlan(p);
    expect(plan.direct[0]).toBe(1);
    expect(plan.direct[1]).toBe(1);
    const g = projectGains(p);
    const lat = mixLatency(p, (c) => (c === 0 ? 600 : 0)); // longer than a block
    const graph = new MixGraph({ start: () => {} });
    const mix: Float32Array[] = [];
    for (let b = 0; b < 3; b++) {
      const t0 = b * B;
      const a = b === 1 ? impulse(610 - B) : new Float32Array(B * 2); // track 0: impulse at 10, 600 late
      const c = b === 0 ? impulse(10) : new Float32Array(B * 2);
      const rings: Float32Array[] = [];
      rings[0] = graph.delayDirect(0, t0, a, B, lat);
      rings[1] = graph.delayDirect(1, t0, c, B, lat);
      const out = new Float32Array(B * 2);
      mixDirect(out, 0, rings, B, plan.direct, g.rings);
      mix.push(out);
    }
    expect(mix.map(firstHit)).toEqual([-1, 610 - B, -1]);
    expect(hits(mix[1]!)).toEqual([610 - B]);
  });

  it('keeps direct delay histories with their tracks after a reorder', () => {
    const lat = { ...NO_LATENCY, any: true, out: new Int32Array(RINGS).fill(B) };
    const moved = { ...lat, delayKeys: Array.from({ length: RINGS }, (_, i) => i === 0 ? 1 : i === 1 ? 0 : i) };
    const graph = new MixGraph({ start: () => {} });
    graph.delayDirect(0, 0, impulse(3), B, lat);
    graph.delayDirect(1, 0, impulse(7), B, lat);
    expect(hits(graph.delayDirect(0, B, new Float32Array(B * 2), B, moved))).toEqual([7]);
    expect(hits(graph.delayDirect(1, B, new Float32Array(B * 2), B, moved))).toEqual([3]);
  });

  it('keeps a pending group edge history when both source and group move', () => {
    const p = twoTracks(true);
    const moved = { ...p, tracks: [p.tracks[2]!, p.tracks[0]!, p.tracks[1]!] };
    const lat = { ...NO_LATENCY, any: true, out: new Int32Array(RINGS).fill(B) };
    const movedLat = { ...lat, delayKeys: Array.from({ length: RINGS }, (_, i) => i === 0 ? 2 : i === 1 ? 0 : i === 2 ? 1 : i) };
    const got = new Map<number, Float32Array>();
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { if (c === (t0 === 0 ? 2 : 0)) got.set(t0, pcm); graph.done(c, t0, pcm); } });
    const gains = projectGains(p);
    graph.open(0, B, [0, 1], mixPlan(p), gains, gains, lat);
    const movedGains = projectGains(moved);
    graph.open(B, B, [1, 2], mixPlan(moved), movedGains, movedGains, movedLat);
    graph.done(0, 0, impulse(3));
    graph.done(1, 0, new Float32Array(B * 2));
    graph.done(1, B, new Float32Array(B * 2));
    graph.done(2, B, new Float32Array(B * 2));
    expect(hits(got.get(0)!)).toEqual([]);
    expect(hits(got.get(B)!)).toEqual([3]);
  });

  it('keeps send delay history with the sender after a reorder', () => {
    const base = twoTracks(false);
    const p = { ...base, tracks: base.tracks.map((t, i) => i < 2 ? withSend(t, 0, { db: 0 }) : t) };
    const moved = { ...p, tracks: [p.tracks[1]!, p.tracks[0]!, p.tracks[2]!] };
    const lat = { ...NO_LATENCY, any: true, sends: new Int32Array(NO_LATENCY.sends.length).fill(B) };
    const movedLat = { ...lat, delayKeys: Array.from({ length: RINGS }, (_, i) => i === 0 ? 1 : i === 1 ? 0 : i) };
    const got = new Map<number, Float32Array>();
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { if (c === RETURN_A) got.set(t0, pcm); graph.done(c, t0, pcm); } });
    const g = projectGains(p);
    graph.open(0, B, [0, 1], mixPlan(p), g, g, lat);
    graph.done(0, 0, impulse(9));
    graph.done(1, 0, new Float32Array(B * 2));
    const mg = projectGains(moved);
    graph.open(B, B, [0, 1], mixPlan(moved), mg, mg, movedLat);
    graph.done(0, B, new Float32Array(B * 2));
    graph.done(1, B, new Float32Array(B * 2));
    expect(hits(got.get(B)!)).toEqual([9]);
  });

  it('fails the matching old source when tracks have exchanged rings', () => {
    const p = twoTracks(true);
    const gains = projectGains(p);
    let group: Float32Array | undefined;
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { if (c === 2) group = pcm; graph.done(c, t0, pcm); } });
    graph.open(0, B, [0, 1], mixPlan(p), gains);
    const keys = Array.from({ length: RINGS }, (_, i) => i === 0 ? 1 : i === 1 ? 0 : i);
    graph.failTrack(0, keys);
    expect(graph.wants(0, 0)).toBe(true);
    expect(graph.wants(1, 0)).toBe(false);
    graph.done(0, 0, impulse(3));
    expect(hits(group!)).toEqual([3]);
  });

  it('a return lines up its senders, and the master chain sums everything in time', () => {
    let p = twoTracks(false);
    p = { ...p, tracks: p.tracks.map((t, i) => (i < 2 ? withSend(t, 0, { db: 0 }) : t)) };
    p = withChainEffects(p, MASTER_CHAIN, [{ id: 'm', kind: 'fx-reverb', params: {} }]);
    const plan = mixPlan(p);
    const g = projectGains(p);
    const lat = mixLatency(p, (c) => (c === 1 ? 64 : 0));
    const got = new Map<number, Float32Array>();
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { got.set(c, pcm); graph.done(c, t0, pcm); } });
    graph.open(0, B, [0, 1], plan, g, g, lat);
    graph.done(0, 0, impulse(5));
    graph.done(1, 0, impulse(69));
    expect(hits(got.get(RETURN_A)!)).toEqual([69]);
    expect(hits(got.get(MASTER_CHAIN)!)).toEqual([69]);
  });

  it('with no latency the graph sums exactly as before (same bytes)', () => {
    const p = twoTracks(true);
    const plan = mixPlan(p);
    const g = projectGains(p);
    const run = (lat?: ReturnType<typeof mixLatency>) => {
      let out: Float32Array | null = null;
      const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { if (c === 2) out = pcm; graph.done(c, t0, pcm); } });
      graph.open(0, B, [0, 1], plan, g, g, lat);
      graph.done(0, 0, impulse(3).map((v, i) => v * 0.3 + i * 1e-4));
      graph.done(1, 0, impulse(9));
      return out!;
    };
    expect(run(mixLatency(p, () => 0))).toEqual(run());
  });
});

// ---------------------------------------------------------------- schema

describe('strip and slot fields in the project', () => {
  it('an old project normalises with none of the new keys, and round-trips', () => {
    const old = JSON.parse(JSON.stringify(normalizeProject(emptyProject('old'))));
    const p = normalizeProject(checkProject(old) as Project);
    const text = JSON.stringify(p);
    for (const k of ['"hpf"', '"lpf"', '"width"', '"mix"', '"ms"']) expect(text.includes(k)).toBe(false);
    expect(JSON.parse(text)).toEqual(old);
  });

  it('clamps and drops what does nothing', () => {
    const p = emptyProject();
    const fx = (o: object) => ({ id: `f${JSON.stringify(o).length}`, kind: 'fx-delay', params: {}, ...o });
    const raw = {
      ...p,
      tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, hpf: 5, lpf: 30000, width: 3, effects: [fx({ mix: 1.5 }), fx({ mix: -1, ms: 'mid' }), fx({ ms: 'up' })] } : i === 1 ? { ...t, hpf: 0, lpf: 500, width: 1 } : t)),
      returns: p.returns!.map((b, r) => (r === 0 ? { ...b, hpf: 300, width: -1 } : b)),
    } as unknown as Project;
    const n = normalizeProject(checkProject(raw) as Project);
    expect(n.tracks[0]).toMatchObject({ hpf: 20, width: 2 });
    expect(n.tracks[0]!.lpf).toBeUndefined();
    expect(n.tracks[0]!.effects.map((e) => [e.mix, e.ms])).toEqual([[undefined, undefined], [0, 'mid'], [undefined, undefined]]);
    expect('mix' in n.tracks[0]!.effects[0]!).toBe(false);
    expect(n.tracks[1]).toMatchObject({ lpf: 500 });
    expect('hpf' in n.tracks[1]! || 'width' in n.tracks[1]!).toBe(false);
    expect(n.returns![0]).toMatchObject({ hpf: 300, width: 0 });
  });

  it('withStrip sets, clamps and clears a strip (tracks, groups, returns; not the master)', () => {
    const p = normalizeProject(emptyProject());
    const a = withStrip(p, 0, { hpf: 80, lpf: 12000, width: 0.5 });
    expect(a.tracks[0]).toMatchObject({ hpf: 80, lpf: 12000, width: 0.5 });
    const b = withStrip(a, 0, { hpf: null, lpf: 20000, width: 1 });
    expect(['hpf', 'lpf', 'width'].some((k) => k in b.tracks[0]!)).toBe(false);
    expect(withStrip(b, 0, { width: 1 })).toBe(b);
    const r = withStrip(p, RETURN_A + 1, { lpf: 4000 });
    expect(r.returns![1]).toMatchObject({ lpf: 4000 });
    expect(withStrip(p, MASTER_CHAIN, { hpf: 100 })).toBe(p);
  });

  it('withSlotShape sets the blend and mid/side of an effect, never an instrument', () => {
    const p0 = emptyProject();
    const p = normalizeProject({ ...p0, tracks: p0.tracks.map((t, i) => (i === 0 ? { ...t, instrument: inst('i'), effects: [{ id: 'e', kind: 'fx-squash', params: {} }] } : t)) });
    const a = withSlotShape(p, 'e', { mix: 0.4, ms: 'side' });
    expect(a.tracks[0]!.effects[0]).toMatchObject({ mix: 0.4, ms: 'side' });
    const b = withSlotShape(a, 'e', { mix: 1, ms: null });
    expect('mix' in b.tracks[0]!.effects[0]! || 'ms' in b.tracks[0]!.effects[0]!).toBe(false);
    expect(withSlotShape(b, 'e', { mix: 1 })).toBe(b);
    expect(withSlotShape(p, 'i', { mix: 0.5 })).toBe(p);
    expect(withSlotShape(p, 'e', { mix: -3 }).tracks[0]!.effects[0]!.mix).toBe(0);
  });
});
