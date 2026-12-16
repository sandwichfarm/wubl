import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/device';
import { buildScale } from '../src/scale.ts';
import { SR, at, dB, play, rms } from './util.ts';

/**
 * Targets are measurements of a real concert grand (Steinway, University of Iowa MIS recordings,
 * mf and ff), taken with the same estimators as below: see devices/piano/README.md.
 */

const on = (t: number, note: number, vel: number): DeviceEvent => ({ t: at(t), kind: 'on', note, vel });
const off = (t: number, note: number): DeviceEvent => ({ t: at(t), kind: 'off', note });

/** Magnitude of the windowed DFT of x[from, from+n) at f Hz. */
function mag(x: Float64Array, from: number, n: number, f: number): number {
  let re = 0; let im = 0; const w = (2 * Math.PI * f) / SR;
  for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); const v = x[from + i]! * h; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); }
  return Math.hypot(re, im);
}
/** The strongest frequency within ±tol (relative) of f: coarse grid, then golden refinement. */
function peak(x: Float64Array, from: number, n: number, f: number, tol: number): number {
  let best = f; let bm = -1;
  for (let k = -40; k <= 40; k++) { const g = f * (1 + (tol * k) / 40); const m = mag(x, from, n, g); if (m > bm) { bm = m; best = g; } }
  let lo = best * (1 - tol / 40); let hi = best * (1 + tol / 40);
  for (let i = 0; i < 30; i++) { const a = lo + (hi - lo) / 3; const b = hi - (hi - lo) / 3; if (mag(x, from, n, a) > mag(x, from, n, b)) hi = b; else lo = a; }
  return (lo + hi) / 2;
}
/** B fitted to measured partial frequencies: (f_k/(k f₁))² = (1 + B k²)/(1 + B). */
function fitB(x: Float64Array, f1Guess: number, ks: number[], Bguess: number): { f1: number; B: number } {
  const from = at(0.25); const n = at(0.75);
  const f1 = peak(x, from, n, f1Guess, 0.01);
  let num = 0; let den = 0;
  for (const k of ks) {
    const want = k * f1 * Math.sqrt((1 + Bguess * k * k) / (1 + Bguess));
    const fk = peak(x, from, n, want, 0.006);
    const y = (fk / (k * f1)) ** 2 - 1; const xk = k * k - 1;
    num += y * xk; den += xk * xk;
  }
  return { f1, B: num / den };
}
/** Slope (dB/s) of the 20 ms RMS envelope over [a, b) seconds. */
function slope(x: Float64Array, a: number, b: number): number {
  const pts: [number, number][] = [];
  for (let t = a; t < b; t += 0.02) pts.push([t, dB(rms(x, at(t), at(t + 0.02)))]);
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length; const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
}
/** Spectral centroid (Hz) of 30–130 ms after the strike. */
function centroid(x: Float64Array, t0: number): number {
  const from = at(t0 + 0.03); const n = at(0.1);
  let s = 0; let w = 0;
  for (let f = 40; f < 12000; f += 20) { const m = mag(x, from, n, f); s += m * f; w += m; }
  return s / w;
}

describe('piano: strings', () => {
  // Reference B (Steinway): C2 2.0e-4, C4 3.2e-4, C6 2.7e-3.
  for (const [note, ref, ks] of [[36, 2.0e-4, [2, 3, 4, 6, 8, 10, 12]], [60, 3.2e-4, [2, 3, 4, 5, 6, 8]], [84, 2.7e-3, [2, 3, 4]]] as const) {
    it(`partials are stretched like a stiff string's (B at MIDI ${note} within 40% of a real grand's)`, () => {
      const { mono } = play([on(0, note, 0.9)], 1.1);
      const f0 = 440 * 2 ** ((note - 69) / 12);
      const { B } = fitB(mono, f0, [...ks], ref);
      console.log(`B(${note}) = ${B.toExponential(2)} (reference ${ref.toExponential(1)})`);
      expect(B).toBeGreaterThan(ref * 0.6);
      expect(B).toBeLessThan(ref * 1.4);
    });
  }

  it('octaves are stretched: the treble sharp and the bass flat of equal temperament, as tuners leave them', () => {
    const k = buildScale(1, 440, 1, 0, 0);
    const cents = (n: number) => 1200 * Math.log2(k[n]!.f1 / (440 * 2 ** ((n - 69) / 12)));
    // Reference (relative to C4): C2 −13, C6 +4, C7 +11 cents.
    expect(cents(96) - cents(60)).toBeGreaterThan(5);
    expect(cents(96) - cents(60)).toBeLessThan(20);
    expect(cents(36) - cents(60)).toBeLessThan(-3);
    const flat = buildScale(1, 440, 0, 0, 0);
    expect(Math.abs(1200 * Math.log2(flat[96]!.f1 / (440 * 2 ** (27 / 12))))).toBeLessThan(0.01);
  });

  it('the rendered pitch is where the scale puts it (C4 within 1.5 cents)', () => {
    const { mono } = play([on(0, 60, 0.7)], 1.1);
    const want = buildScale(1, 440, 1, 0, 0)[60]!.f1;
    const got = peak(mono, at(0.25), at(0.75), want, 0.01);
    expect(Math.abs(1200 * Math.log2(got / want))).toBeLessThan(1.5);
  });

  it('decays in two stages: a fast prompt sound, then a long aftersound (C4: real grand −27 then −1.5…−2 dB/s)', () => {
    const { mono } = play([on(0, 60, 0.7)], 8.2);
    const early = slope(mono, 0.1, 1.0); const late = slope(mono, 3, 8);
    console.log(`C4 decay early ${early.toFixed(1)} dB/s, late ${late.toFixed(1)} dB/s`);
    expect(early).toBeLessThan(-14);
    expect(late).toBeGreaterThan(-4);
    expect(late).toBeLessThan(-0.5);
  });

  it('lower notes sustain longer than high ones', () => {
    const lo = play([on(0, 36, 0.7)], 4.2).mono; const hi = play([on(0, 96, 0.7)], 4.2).mono;
    const drop = (x: Float64Array) => dB(rms(x, at(3.5), at(4))) - dB(rms(x, at(0.05), at(0.25)));
    expect(drop(lo)).toBeGreaterThan(drop(hi) + 6);
  });

  it('unison strings beat: the envelope of a held note swells and falls', () => {
    const { mono } = play([on(0, 60, 0.7)], 6.2, { unison: 6, bloom: 100 });
    const env: number[] = [];
    for (let t = 1.5; t < 6; t += 0.05) env.push(dB(rms(mono, at(t), at(t + 0.05))));
    let ups = 0; for (let i = 2; i < env.length; i++) if (env[i]! > env[i - 2]! + 0.5) ups++;
    expect(ups).toBeGreaterThan(3);
  });
});

describe('piano: hammer', () => {
  it('velocity changes the timbre, not just the level (centroid ff/mf ≥ 1.2; real grand 1.25–1.46)', () => {
    for (const note of [48, 60, 72]) {
      const mf = centroid(play([on(0, note, 0.55)], 0.3).mono, 0);
      const ff = centroid(play([on(0, note, 1)], 0.3).mono, 0);
      console.log(`centroid ${note}: mf ${mf.toFixed(0)} Hz, ff ${ff.toFixed(0)} Hz`);
      expect(ff / mf).toBeGreaterThan(1.2);
    }
  });

  it('pp to ff spans about the dynamic range of a real grand (20–40 dB)', () => {
    const pp = play([on(0, 60, 0.12)], 0.5).mono; const ff = play([on(0, 60, 1)], 0.5).mono;
    const range = dB(rms(ff, 0, at(0.4))) - dB(rms(pp, 0, at(0.4)));
    console.log(`pp→ff ${range.toFixed(1)} dB`);
    expect(range).toBeGreaterThan(20);
    expect(range).toBeLessThan(40);
  });

  it('WARMTH and FELT darken the strike; una corda is softer and darker', () => {
    const base = centroid(play([on(0, 60, 0.8)], 0.3).mono, 0);
    expect(centroid(play([on(0, 60, 0.8)], 0.3, { warmth: 100 }).mono, 0)).toBeLessThan(base * 0.92);
    expect(centroid(play([on(0, 60, 0.8)], 0.3, { felt: 100 }).mono, 0)).toBeLessThan(base * 0.7);
    const uc = play([on(0, 60, 0.8)], 0.5, { soft: 100 }).mono; const n = play([on(0, 60, 0.8)], 0.5).mono;
    expect(rms(uc, 0, at(0.4))).toBeLessThan(rms(n, 0, at(0.4)));
    expect(centroid(uc, 0)).toBeLessThan(base);
  });

  it('striking a ringing string adds to its motion rather than restarting it (no click before the blow)', () => {
    const { mono } = play([on(0, 60, 0.7), on(0.5, 60, 0.7)], 1);
    const before = rms(mono, at(0.45), at(0.5)); const after = rms(mono, at(0.5), at(0.55));
    expect(after).toBeGreaterThan(before);
    let jump = 0; for (let i = at(0.49); i < at(0.5); i++) jump = Math.max(jump, Math.abs(mono[i + 1]! - mono[i]!));
    expect(jump).toBeLessThan(0.05);
  });

  it('per-note TUN moves the pitch by its cents', () => {
    const { mono } = play([{ t: 0, kind: 'fx', note: 60, id: 'tun', value: 50 }, on(0, 60, 0.7)], 1.1);
    const want = buildScale(1, 440, 1, 0, 0)[60]!.f1 * 2 ** (50 / 1200);
    const got = peak(mono, at(0.25), at(0.75), want, 0.02);
    expect(Math.abs(1200 * Math.log2(got / want))).toBeLessThan(3);
  });
});

describe('piano: dampers and pedals', () => {
  const tail = (x: Float64Array) => rms(x, at(1.6), at(2));
  it('a released key is damped within the damper time; the top keys have no dampers', () => {
    const held = play([on(0, 60, 0.7)], 2).mono; const rel = play([on(0, 60, 0.7), off(1, 60)], 2).mono;
    expect(dB(tail(rel)) - dB(tail(held))).toBeLessThan(-30);
    const topHeld = play([on(0, 100, 0.7)], 2).mono; const topRel = play([on(0, 100, 0.7), off(1, 100)], 2).mono;
    expect(dB(tail(topRel)) - dB(tail(topHeld))).toBeGreaterThan(-3);
  });

  it('the sustain pedal keeps released notes ringing; half pedal lets them fade in between', () => {
    const ev = [on(0, 60, 0.7), off(1, 60)];
    const none = tail(play(ev, 2).mono); const full = tail(play(ev, 2, { pedal: 100 }).mono); const half = tail(play(ev, 2, { pedal: 50 }).mono);
    expect(dB(full) - dB(none)).toBeGreaterThan(30);
    expect(half).toBeGreaterThan(none * 3);
    expect(half).toBeLessThan(full * 0.7);
  });

  it('sostenuto holds only the keys down when it is pressed', () => {
    const sost = (t: number): DeviceEvent => ({ t: at(t), kind: 'param', id: 'sost', value: 1 } as unknown as DeviceEvent);
    const caught = play([on(0, 48, 0.7), sost(0.2), off(0.5, 48)], 2).mono;
    const after = play([sost(0.1), on(0.2, 48, 0.7), off(0.5, 48)], 2).mono;
    expect(dB(tail(caught)) - dB(tail(after))).toBeGreaterThan(20);
  });

  it('with the dampers up, the open strings answer (sympathetic resonance adds a ringing tail)', () => {
    const ev = [on(0, 55, 0.8), off(0.15, 55)];
    const dry = play(ev, 2.5, { pedal: 100, res: 0, wood: 0, room: 0, air: 0 }).mono;
    const wet = play(ev, 2.5, { pedal: 100, res: 100, wood: 0, room: 0, air: 0 }).mono;
    expect(dB(rms(wet, at(1.5), at(2.5))) - dB(rms(dry, at(1.5), at(2.5)))).toBeGreaterThan(1);
  });

  it('pressing the pedal is heard (mechanism and the open-string swoosh)', () => {
    const p = (t: number, v: number): DeviceEvent => ({ t: at(t), kind: 'param', id: 'pedal', value: v } as unknown as DeviceEvent);
    const { mono } = play([p(0.2, 100)], 0.6);
    expect(rms(mono, at(0.2), at(0.4))).toBeGreaterThan(1e-4);
    expect(rms(play([p(0.2, 100)], 0.6, { pnoise: 0 }).mono, at(0.2), at(0.4))).toBeLessThan(1e-6);
  });
});

describe('piano: identity, variation and silence', () => {
  it('per-key imperfections are deterministic, and SERIAL NO makes another instrument', () => {
    const a = play([on(0, 60, 0.7)], 0.5).mono; const b = play([on(0, 60, 0.7)], 0.5).mono;
    expect(a.every((v, i) => v === b[i])).toBe(true);
    const c = play([on(0, 60, 0.7)], 0.5, { serial: 7 }).mono;
    expect(c.some((v, i) => v !== a[i])).toBe(true);
  });

  it('VARIATION changes repeated blows deterministically', () => {
    const ev = [0, 0.25, 0.5, 0.75].map((t) => on(t, 60, 0.6));
    const x = play(ev, 1.2, { vary: 100 }).mono; const y = play(ev, 1.2, { vary: 100 }).mono; const z = play(ev, 1.2).mono;
    expect(x.every((v, i) => v === y[i])).toBe(true);
    expect(x.some((v, i) => v !== z[i])).toBe(true);
  });

  it('the bass sits left from the bench and right from the hall', () => {
    const bench = play([on(0, 36, 0.8)], 0.5); const hall = play([on(0, 36, 0.8)], 0.5, { position: 100 });
    expect(rms(bench.L, 0, at(0.4))).toBeGreaterThan(rms(bench.R, 0, at(0.4)) * 1.2);
    expect(rms(hall.R, 0, at(0.4))).toBeGreaterThan(rms(hall.L, 0, at(0.4)) * 1.2);
  });

  it('after the last note and its tails, the output returns to true silence', () => {
    const { mono } = play([on(0, 60, 0.9), off(0.3, 60)], 16);
    for (let i = at(15); i < at(16); i++) expect(mono[i]).toBe(0);
  });

  it('every parameter can move mid-note without a fault (automation)', () => {
    const ev: DeviceEvent[] = [on(0, 48, 0.8), on(0, 64, 0.6)];
    const ids = ['felt', 'warmth', 'age', 'intimacy', 'unison', 'detune', 'stretch', 'decay', 'wood', 'res', 'size', 'bloom', 'touch', 'dyn', 'vary', 'pedal', 'distance', 'width', 'position', 'air', 'soft', 'sost', 'damper', 'halfp', 'tune', 'temper', 'root', 'stiff', 'lid', 'strike', 'hfdamp', 'timing', 'volume', 'poly', 'serial'];
    ids.forEach((id, i) => ev.push({ t: at(0.05 + i * 0.02), kind: 'param', id, value: id === 'tune' ? 432 : id === 'poly' ? 16 : 1 } as unknown as DeviceEvent));
    const { mono } = play(ev, 1.2);
    expect(mono.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    expect(rms(mono, at(0.9), at(1.2))).toBeGreaterThan(1e-5);
  });
});
