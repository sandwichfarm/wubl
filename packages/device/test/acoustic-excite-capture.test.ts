import { describe, expect, it } from 'vitest';
import { Exciter, Friction, MechanicalNoise, MicPair, Radiator, Waveguide } from '../src/index.ts';
import { verifyInstrument } from '../src/verify.ts';
import { bowed, string } from './fixtures/instruments.ts';

const SR = 48000;
const drain = (e: { next(): number; active: boolean }, max = SR) => { const out: number[] = []; while (e.active && out.length < max) out.push(e.next()); return out; };
const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
/** Share of energy above `hz` (one-pole split): a brightness measure. */
function bright(x: number[], hz: number): number {
  const a = 1 - Math.exp((-2 * Math.PI * hz) / SR); let lp = 0; let hi = 0; let all = 0;
  for (const v of x) { lp += a * (v - lp); hi += (v - lp) ** 2; all += v * v; }
  return hi / Math.max(1e-30, all);
}

describe('Exciter', () => {
  it('a harder hammer blow is shorter and brighter, and carries more momentum', () => {
    const e = new Exciter(SR);
    e.hammer(0.2); const soft = drain(e); const tSoft = e.contact;
    e.hammer(0.9); const hard = drain(e); const tHard = e.contact;
    expect(tHard).toBeLessThan(tSoft);
    expect(sum(hard)).toBeGreaterThan(sum(soft) * 3);
    expect(bright(hard, 2000)).toBeGreaterThan(bright(soft, 2000) * 1.5);
    // Harder felt, same blow: shorter still.
    e.hammer(0.5, { hardness: 0 }); const felt = e.contact; e.hammer(0.5, { hardness: 1 });
    expect(e.contact).toBeLessThan(felt);
  });

  it('strikes: velocity and hardness change the contact, and only hard fast strokes click', () => {
    const e = new Exciter(SR);
    e.strike(0.3, { hardness: 0.2 }); const soft = drain(e);
    e.strike(0.95, { hardness: 0.9 }); const hard = drain(e);
    expect(hard.length).toBeLessThan(soft.length);
    expect(bright(hard, 4000)).toBeGreaterThan(bright(soft, 4000) * 2);
    expect(soft[0]).not.toBe(0); // sounds on its first sample
  });

  it('a pluck has the plucking point comb; a retrigger adds to a pulse still playing', () => {
    const e = new Exciter(SR);
    e.pluck(0.8, { width: 0.1, position: 0.25, period: 400 });
    const x = drain(e);
    expect(Math.min(...x.slice(95, 110))).toBeLessThan(0); // the inverted reflection 100 samples later
    e.strike(1, { contactMs: 5 }); e.next(); e.next();
    const before = e.next();
    e.strike(1, { contactMs: 5 });
    expect(e.next()).toBeGreaterThan(before);
  });

  it('noise bursts are seeded: same event, same noise', () => {
    const e = new Exciter(SR);
    e.noise(0.7, { seed: 5, ms: 10 }); const a = drain(e);
    e.noise(0.7, { seed: 5, ms: 10 }); const b = drain(e);
    e.noise(0.7, { seed: 6, ms: 10 }); const c = drain(e);
    expect(b).toEqual(a); expect(c).not.toEqual(a);
    expect(e.next()).toBe(0);
  });
});

describe('Friction', () => {
  it('sticks at small relative velocity, slips at large, and never injects more than the difference', () => {
    const f = new Friction(1);
    f.process(0.2, 0.2); expect(f.stick).toBeGreaterThan(0.9);
    f.process(0.2, -1); expect(f.stick).toBeLessThan(0.1);
    for (let i = 0; i < 1000; i++) {
      const vb = Math.sin(i) * 2; const vs = Math.cos(i * 1.3) * 2; f.pressure = (i % 11) / 10; f.rosin = (i % 7) / 6;
      const y = f.process(vb, vs);
      expect(Math.abs(y)).toBeLessThanOrEqual(Math.abs(vb - vs) * 1.3 + 0.1);
    }
    expect(f.process(NaN, 1)).toBe(0);
  });

  it('pressure changes the bowed sound (light: airy, heavy: dense), and reseeding makes the grain repeatable', () => {
    const play = (pressure: number, seed: number) => {
      const wg = new Waveguide(SR, 30); wg.tune({ frequency: 196, t60: 1.2, t60High: 0.25 }); wg.setContact(0.12);
      const f = new Friction(); f.reseed(seed); f.pressure = pressure;
      const out: number[] = [];
      for (let i = 0; i < SR / 2; i++) out.push(wg.process(f.process(0.25, wg.contactVelocity())));
      return out;
    };
    const light = play(0.1, 1); const heavy = play(0.9, 1);
    expect(bright(light.slice(SR / 4), 1500)).not.toBeCloseTo(bright(heavy.slice(SR / 4), 1500), 2);
    expect(play(0.5, 3)).toEqual(play(0.5, 3));
    expect(play(0.5, 3)).not.toEqual(play(0.5, 4));
  });
});

describe('MechanicalNoise', () => {
  it('is silent until triggered, follows the event, and ends in exact zero', () => {
    const m = new MechanicalNoise(SR, 4);
    expect(m.next()).toBe(0); expect(m.active).toBe(false);
    m.trigger({ level: 0.1, hz: 1200, decay: 0.05, click: 0.5, thumpHz: 60 }, 7);
    const x = drain(m);
    expect(x.length).toBeLessThan(SR / 2);
    expect(Math.max(...x.map(Math.abs))).toBeGreaterThan(0.01);
    expect(m.next()).toBe(0);
    m.trigger({ level: 0.1, hz: 1200, decay: 0.05 }, 7); const a = drain(m);
    m.trigger({ level: 0.1, hz: 1200, decay: 0.05 }, 7); const b = drain(m);
    expect(b).toEqual(a);
    m.trigger({ level: NaN, hz: 1, decay: 1 }); expect(m.active).toBe(false);
  });
});

describe('Radiator and MicPair', () => {
  it('a radiator adds no delay and no sound; off axis loses highs; small radiators lose lows', () => {
    const on = new Radiator(SR, { size: 0.15, beaming: 1, angle: 0 });
    const off = new Radiator(SR, { size: 0.15, beaming: 1, angle: 1 });
    expect(on.process(1)).not.toBe(0);
    expect(new Radiator(SR).process(0)).toBe(0);
    const hf = (r: Radiator) => { let e = 0; for (let i = 0; i < 2000; i++) { const y = r.process(Math.sin(i * 2.2)); if (i > 200) e += y * y; } return e; };
    expect(hf(off)).toBeLessThan(hf(on) * 0.5);
    const lf = (size: number) => { const r = new Radiator(SR, { size }); let e = 0; for (let i = 0; i < 20000; i++) { const y = r.process(Math.sin((2 * Math.PI * 60 * i) / SR)); if (i > 10000) e += y * y; } return e; };
    expect(lf(0.05)).toBeLessThan(lf(1) * 0.5);
  });

  it('the nearer microphone hears a source at once; nothing sounds without input; it ends in exact zero', () => {
    const mic = new MicPair(SR, 2, { size: 1.5 });
    mic.setSource(0, { x: 0.1 }); mic.setSource(1, { x: 0.9, spread: 1 });
    const o = new Float64Array(2);
    mic.process(o); expect(o[0]).toBe(0); expect(o[1]).toBe(0);
    mic.input(0, 1); mic.process(o);
    expect(o[0] !== 0 || o[1] !== 0).toBe(true);
    let last = 1; for (let i = 0; i < SR; i++) { mic.process(o); last = Math.abs(o[0]!) + Math.abs(o[1]!); }
    expect(last).toBe(0);
  });

  it('moving the microphones while a sound plays glides: no click (DISTANCE, POSITION, WIDTH, AIR all at once)', () => {
    const mic = new MicPair(SR, 2, { size: 1.5 });
    mic.setSource(0, { x: 0.2 }); mic.setSource(1, { x: 0.6, spread: 1 });
    const o = new Float64Array(2); const y: number[] = [];
    for (let i = 0; i < SR; i++) {
      if (i === SR / 2) mic.setPerspective({ distance: 1, position: 0.9, width: 1, air: 1 });
      const x = Math.sin((2 * Math.PI * 220 * i) / SR); mic.input(0, x); mic.input(1, 0.5 * x); mic.process(o); y.push(o[0]!);
    }
    // A click is a jump: the largest second difference after the move stays near the steady sound's.
    const d2 = (a: number, b: number) => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(y[i + 1]! - 2 * y[i]! + y[i - 1]!)); return m; };
    const before = d2(SR / 4, SR / 2 - 1); const after = d2(SR / 2, SR / 2 + 4800);
    expect(after).toBeLessThan(before * 2);
  });

  it('WIDTH makes the channels differ by geometry; DISTANCE moves point sources behind the body; POSITION favours the near end', () => {
    const run = (p: { distance?: number; width?: number; position?: number }, src: number) => {
      const mic = new MicPair(SR, 2, { size: 1.5, reflections: false });
      mic.setSource(0, { x: 0.15 }); mic.setSource(1, { x: 0.6, spread: 1 });
      mic.setPerspective(p);
      const o = new Float64Array(2); const L: number[] = []; const R: number[] = [];
      for (let i = 0; i < 4000; i++) { mic.input(src, Math.sin(i * 0.05) * (i < 3000 ? 1 : 0)); mic.process(o); L.push(o[0]!); R.push(o[1]!); }
      const e = (x: number[]) => x.slice(2000, 3000).reduce((a, b) => a + b * b, 0);
      let d = 0; for (let i = 2000; i < 3000; i++) d += (L[i]! - R[i]!) ** 2;
      return { l: e(L), r: e(R), diff: d / (e(L) + e(R)) };
    };
    expect(run({ width: 1, distance: 0.2 }, 0).diff).toBeGreaterThan(run({ width: 0, distance: 0.2 }, 0).diff * 2);
    const close = run({ distance: 0 }, 0); const far = run({ distance: 1 }, 0);
    const bodyClose = run({ distance: 0 }, 1); const bodyFar = run({ distance: 1 }, 1);
    expect((far.l + far.r) / (bodyFar.l + bodyFar.r)).toBeLessThan((close.l + close.r) / (bodyClose.l + bodyClose.r) * 0.2);
    expect(run({ position: 0, distance: 0.1 }, 0).l + run({ position: 0, distance: 0.1 }, 0).r).toBeGreaterThan(run({ position: 1, distance: 0.1 }, 0).l + run({ position: 1, distance: 0.1 }, 0).r);
  });
});

describe('excitation and capture through the verification kit', () => {
  it('the hammered string (Exciter.hammer, MechanicalNoise, MicPair, Radiator-free) passes every check', () => {
    expect(verifyInstrument(string, { note: 50 }).checks.filter((c) => !c.ok)).toEqual([]);
  }, 60_000);
  it('the bowed string (Friction, Radiator, OrganicModulator) passes every check', () => {
    expect(verifyInstrument(bowed, { note: 55 }).checks.filter((c) => !c.ok)).toEqual([]);
  }, 60_000);
});
