import { describe, expect, it } from 'vitest';
import { AcousticIdentity, OrganicModulator, StableVariation, Variation, eventSeed, hash32, hashString, normalCdf } from '../src/index.ts';
import { Noise } from '../src/dsp.ts';

const corr = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  const n = a.length; let ma = 0; let mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]!; mb += b[i]!; }
  ma /= n; mb /= n;
  let ab = 0; let aa = 0; let bb = 0;
  for (let i = 0; i < n; i++) { const x = a[i]! - ma; const y = b[i]! - mb; ab += x * y; aa += x * x; bb += y * y; }
  return ab / Math.sqrt(aa * bb);
};

describe('AcousticIdentity', () => {
  it('is a pure function of (model, seed, domain, index)', () => {
    const a = new AcousticIdentity(42, 'grand');
    const b = new AcousticIdentity(42, 'grand');
    for (let k = 0; k < 50; k++) {
      expect(a.normal('unison', k)).toBe(b.normal('unison', k));
      expect(a.unit('body', k)).toBe(b.unit('body', k));
    }
    // Asking in another order, or asking other things first, changes nothing.
    const c = new AcousticIdentity(42, 'grand');
    c.normal('noise', 3); c.unit('other', 9);
    expect(c.normal('unison', 7)).toBe(a.normal('unison', 7));
  });

  it('another seed is another instrument; another model is another make', () => {
    const a = new AcousticIdentity(42, 'grand'); const b = new AcousticIdentity(43, 'grand'); const m = new AcousticIdentity(42, 'upright');
    const xs = Array.from({ length: 200 }, (_, k) => a.normal('t', k));
    expect(corr(xs, Array.from({ length: 200 }, (_, k) => b.normal('t', k)))).toBeLessThan(0.25);
    expect(corr(xs, Array.from({ length: 200 }, (_, k) => m.normal('t', k)))).toBeLessThan(0.25);
  });

  it('traits have the promised distributions', () => {
    const id = new AcousticIdentity(7, 'x');
    const n = 4000; let s = 0; let s2 = 0; let u = 0; let lo = 1; let hi = 0;
    for (let k = 0; k < n; k++) { const z = id.normal('d', k); s += z; s2 += z * z; const v = id.unit('d', k); u += v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect(Math.abs(s / n)).toBeLessThan(0.06);
    expect(Math.abs(Math.sqrt(s2 / n) - 1)).toBeLessThan(0.06);
    expect(Math.abs(u / n - 0.5)).toBeLessThan(0.02);
    expect(lo).toBeGreaterThanOrEqual(0); expect(hi).toBeLessThan(1);
    expect(Math.abs(id.spread('d', 1, 3))).toBeLessThanOrEqual(7.5);
  });

  it('ensemble members are related but distinct (correlation ≈ kinship)', () => {
    const section = new AcousticIdentity(5, 'violin');
    const a = section.member(0, 0.6); const b = section.member(1, 0.6);
    const xa = Array.from({ length: 2000 }, (_, k) => a.normal('tuning', k));
    const xb = Array.from({ length: 2000 }, (_, k) => b.normal('tuning', k));
    const r = corr(xa, xb);
    expect(r).toBeGreaterThan(0.45); expect(r).toBeLessThan(0.75);
    expect(a.normal('tuning', 3)).not.toBe(b.normal('tuning', 3));
    // Same distribution as a lone instrument.
    let s2 = 0; for (const z of xa) s2 += z * z;
    expect(Math.abs(Math.sqrt(s2 / xa.length) - 1)).toBeLessThan(0.08);
    // Unit traits keep the relation too.
    const ua = Array.from({ length: 2000 }, (_, k) => a.unit('u', k)); const ub = Array.from({ length: 2000 }, (_, k) => b.unit('u', k));
    expect(corr(ua, ub)).toBeGreaterThan(0.4);
  });

  it('survives junk input', () => {
    const id = new AcousticIdentity(NaN, 'x');
    expect(Number.isFinite(id.normal('a'))).toBe(true);
    expect(Number.isFinite(new AcousticIdentity(1).member(2, NaN).unit('a'))).toBe(true);
  });

  it('hashes are counter-based and well mixed', () => {
    expect(hash32(1, 2, 3)).toBe(hash32(1, 2, 3));
    expect(hash32(1, 2, 3)).not.toBe(hash32(1, 2, 4));
    expect(hashString('unison')).toBe(hashString('unison'));
    let ones = 0; for (let i = 0; i < 1000; i++) ones += (hash32(i) ^ hash32(i + 1)).toString(2).split('1').length - 1;
    expect(ones / 1000).toBeGreaterThan(14); expect(ones / 1000).toBeLessThan(18);
    expect(normalCdf(0)).toBeCloseTo(0.5, 6); expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
  });
});

describe('stable variation', () => {
  const id = new AcousticIdentity(42, 'm');
  it('event seeds depend on identity, pitch and position, and an explicit seed wins', () => {
    expect(eventSeed(id, 60, 100)).toBe(eventSeed(id, 60, 100));
    expect(eventSeed(id, 60, 100)).not.toBe(eventSeed(id, 61, 100));
    expect(eventSeed(id, 60, 100)).not.toBe(eventSeed(id, 60, 101));
    expect(eventSeed(id, 60, 100)).not.toBe(eventSeed(id.with(43), 60, 100));
    expect(eventSeed(id, 60, 100, 77)).toBe(eventSeed(id, 72, 5, 77));
  });

  it('a Variation draws the same values from the same seed', () => {
    const v = new Variation(); const w = new Variation(123);
    v.set(123);
    expect(v.unit('a')).toBe(w.unit('a')); expect(v.normal('b', 2)).toBe(w.normal('b', 2));
    expect(v.unit('a')).not.toBe(v.unit('b'));
  });

  it('phrase positions survive removing a note, and do not depend on block size or the clock origin', () => {
    const sr = 48000;
    const onsets = [1000, 5800, 10600, 15400, 20200, 200000, 204800];
    const seeds = (list: number[], origin: number) => { const s = new StableVariation(id, sr); return list.map((f) => { s.at(origin + f); return s.onset(60); }); };
    const all = seeds(onsets, 0);
    expect(seeds(onsets, 123456789)).toEqual(all);
    const without = seeds(onsets.filter((_, i) => i !== 2), 0);
    expect(without).toEqual(all.filter((_, i) => i !== 2));
    // Each repeated note in a phrase gets its own variation (no machine gun).
    expect(new Set(all.slice(0, 5)).size).toBe(5);
    // A chord: same frame, different pitches, different seeds, same phrase.
    const s = new StableVariation(id, sr); s.at(10);
    expect(s.onset(60)).not.toBe(s.onset(64));
  });
});

describe('OrganicModulator', () => {
  const sr = 48000;
  const take = (m: OrganicModulator, n: number) => Float64Array.from({ length: n }, () => m.next());

  it('is deterministic, seekable and bounded', () => {
    const a = take(new OrganicModulator(sr, { seed: 3 }), 30000);
    const b = take(new OrganicModulator(sr, { seed: 3 }), 30000);
    expect(Array.from(a)).toEqual(Array.from(b));
    const c = new OrganicModulator(sr, { seed: 3 }); c.seek(12345);
    expect(c.next()).toBe(a[12345]);
    for (const v of a) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('is correlated and slow, unlike white noise', () => {
    const m = take(new OrganicModulator(sr, { seed: 9, rate: 6 }), sr * 4);
    const nz = new Noise(5); const w = Float64Array.from({ length: sr * 4 }, () => nz.next());
    const lag = (x: Float64Array, d: number) => corr(x.subarray(0, x.length - d), x.subarray(d));
    expect(lag(m, 480)).toBeGreaterThan(0.85); // 10 ms apart: almost the same
    expect(Math.abs(lag(w, 480))).toBeLessThan(0.05);
    // Smooth: the sample-to-sample step is tiny compared to the range.
    let step = 0; for (let i = 1; i < m.length; i++) step = Math.max(step, Math.abs(m[i]! - m[i - 1]!));
    expect(step).toBeLessThan(0.002);
    // Different seeds, different curves.
    expect(Math.abs(corr(m, take(new OrganicModulator(sr, { seed: 10, rate: 6 }), sr * 4)))).toBeLessThan(0.4);
  });

  it('a shared stream correlates a section, by the amount asked', () => {
    const a = take(new OrganicModulator(sr, { seed: 1, shared: 0.7, sharedSeed: 99, rate: 3 }), sr * 8);
    const b = take(new OrganicModulator(sr, { seed: 2, shared: 0.7, sharedSeed: 99, rate: 3 }), sr * 8);
    const r = corr(a, b);
    expect(r).toBeGreaterThan(0.4); expect(r).toBeLessThan(0.95);
    const c = take(new OrganicModulator(sr, { seed: 2, rate: 3 }), sr * 8);
    expect(Math.abs(corr(a, c))).toBeLessThan(0.4);
  });

  it('reseed restarts with a new curve', () => {
    const m = new OrganicModulator(sr, { seed: 1 });
    const a = take(m, 1000); m.reseed(1); const b = take(m, 1000); m.reseed(2); const c = take(m, 1000);
    expect(Array.from(b)).toEqual(Array.from(a));
    expect(Array.from(c)).not.toEqual(Array.from(a));
  });
});
