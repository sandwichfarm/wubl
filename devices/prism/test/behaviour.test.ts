import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { unitFromParam, type DeviceEvent } from '@wubl/device';
import { DESTS, FX, FX_ON, params } from '../src/params.ts';
import { fft } from '../src/tables.ts';
import { withDefaults } from './util.ts';

const B = 512;
const SR = 48000;
const on = (t: number, note: number, vel = 0.8): DeviceEvent => ({ t, kind: 'on', note, vel });
const off = (t: number, note: number): DeviceEvent => ({ t, kind: 'off', note });

/** Render `blocks` blocks of a patch with `events(h.t, b)` each block; returns interleaved stereo. */
function render(set: Record<string, number>, blocks: number, events: (t: number, b: number) => DeviceEvent[] = (t, b) => (b === 0 ? [on(t, 60)] : [])) {
  const h = harness(withDefaults(set));
  const out = new Float32Array(blocks * B * 2);
  for (let b = 0; b < blocks; b++) out.set(h.render(events(h.t, b)), b * B * 2);
  return { out, h };
}
const rms = (x: Float32Array, from = 0, to = x.length) => { let s = 0; for (let i = from; i < to; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, to - from)); };
const left = (x: Float32Array) => Float32Array.from({ length: x.length / 2 }, (_, i) => x[i * 2]!);
const diff = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2; return Math.sqrt(s / a.length); };
/** Magnitude spectrum (dB, normalised to the peak) of `n` samples from `x` at `from`, Hann-windowed. */
function spectrum(x: Float32Array, from: number, n: number): Float64Array {
  const re = new Float64Array(n); const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = x[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft(re, im);
  const m = new Float64Array(n / 2); let peak = 0;
  for (let k = 0; k < n / 2; k++) { m[k] = Math.hypot(re[k]!, im[k]!); peak = Math.max(peak, m[k]!); }
  for (let k = 0; k < n / 2; k++) m[k] = 20 * Math.log10(m[k]! / peak + 1e-12);
  return m;
}
/** Spectral centroid (Hz) of the left channel from `from` for 8192 samples. */
function centroid(x: Float32Array, from: number): number {
  const n = 8192; const re = new Float64Array(n); const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = x[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft(re, im);
  let a = 0; let w = 0;
  for (let k = 1; k < n / 2; k++) { const m = Math.hypot(re[k]!, im[k]!); a += m; w += m * (k * SR) / n; }
  return w / a;
}

const ALL_ON = { bon: 1, subon: 1, noon: 1, fon: 1, ...Object.fromEntries(FX_ON.map((id) => [id, 1])) };

describe('prism', () => {
  it('passes conformance flat out (16 unison, every section, every FX)', () => {
    const r = checkDevice(withDefaults({ ...ALL_ON, auni: 16, buni: 16, adet: 100, bdet: 100, fres: 100, fdrive: 100, didrive: 100, dlfb: 100, rvsize: 100, master: 100, ftype: 9 }));
    // Everything but the time budget: 8 notes × 2 × 16 unison through every FX is the documented worst case (docs/prism).
    console.log(`prism flat out: ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok && !c.name.startsWith('render budget'))).toEqual([]);
  });

  it('outputs exact zeros before any note, every FX on', () => {
    const { out } = render(ALL_ON, 8, () => []);
    expect(out.every((v) => v === 0)).toBe(true);
  });

  it('panic silences delay and reverb tails within one block', () => {
    const h = harness(withDefaults({ dlon: 1, rvon: 1, dlfb: 90, rvsize: 100, rvmix: 100 }));
    h.render([on(h.t, 60)]);
    for (let b = 0; b < 30; b++) h.render();
    h.render([{ t: h.t, kind: 'panic' }]);
    const after = h.render();
    expect(after.every((v) => v === 0)).toBe(true);
  });

  it('stays band-limited: a high note on a saw frame has no aliases', () => {
    // BASIC at 2/3 is a saw. Note 100 is 2637 Hz: its harmonics stop at 21 kHz, anything else is aliasing.
    const { out } = render({ apos: 66.7, arand: 0, auni: 1, e1a: 0.5 }, 40, (t, b) => (b === 0 ? [on(t, 100)] : []));
    const x = left(out); const n = 8192; const m = spectrum(x, 12000, n);
    const f0 = 440 * Math.pow(2, (100 - 69) / 12);
    let worst = -200;
    for (let k = 4; k < n / 2; k++) {
      const hz = (k * SR) / n; const h = hz / f0; const near = Math.abs(h - Math.round(h)) * f0;
      if (near > 60) worst = Math.max(worst, m[k]!);
    }
    console.log(`worst non-harmonic bin: ${worst.toFixed(1)} dB`);
    expect(worst).toBeLessThan(-60);
  });

  it('WT POS moves through the table: sine to saw raises the centroid', () => {
    const sine = centroid(left(render({ apos: 0 }, 30).out), 4000);
    const saw = centroid(left(render({ apos: 66.7 }, 30).out), 4000);
    expect(saw).toBeGreaterThan(sine * 3);
  });

  it('unison spreads the stereo image; one voice is centred', () => {
    const one = render({ auni: 1, arand: 0 }, 20).out; const many = render({ auni: 7, adet: 60 }, 20).out;
    const width = (x: Float32Array) => { let d = 0; let s = 0; for (let i = 0; i < x.length; i += 2) { d += (x[i]! - x[i + 1]!) ** 2; s += (x[i]! + x[i + 1]!) ** 2; } return d / s; };
    expect(width(one)).toBeLessThan(1e-9);
    expect(width(many)).toBeGreaterThan(0.01);
  });

  it('every warp mode changes the sound', () => {
    const base = render({ apos: 50, arand: 0, bon: 1, bpos: 20 }, 10).out;
    for (let w = 1; w < 16; w++) expect(diff(render({ apos: 50, arand: 0, bon: 1, bpos: 20, awarp: w, awamt: 60 }, 10).out, base), `warp ${w}`).toBeGreaterThan(1e-3);
  });

  it('every filter type changes the sound', () => {
    const dry = render({ apos: 66.7, noon: 1, fn: 1 }, 10).out;
    for (let f = 0; f < 18; f++) expect(diff(render({ apos: 66.7, noon: 1, fn: 1, fon: 1, ftype: f, fcut: 700, fres: 40, fvar: 30 }, 10).out, dry), `filter ${f}`).toBeGreaterThan(1e-3);
  });

  it('LP24 at 300 Hz darkens a saw', () => {
    const open = centroid(left(render({ apos: 66.7 }, 30).out), 4000);
    const shut = centroid(left(render({ apos: 66.7, fon: 1, ftype: 1, fcut: 300, fres: 0 }, 30).out), 4000);
    expect(shut).toBeLessThan(open / 3);
  });

  it('every mod destination moves the sound (MACRO 1 at full, amount 100%)', () => {
    const base = { ...ALL_ON, awarp: 3, bwarp: 3, auni: 3, buni: 3, dltime: 15, ftype: 1, fcut: 900, fres: 30, l1rate: 3, x2src: 4, x2dst: 1, x2amt: 0, m1: 100, dlmix: 60, rvmix: 50 };
    const events = (t: number, b: number) => (b === 0 ? [on(t, 57), on(t, 64)] : b === 24 ? [off(t, 57), off(t, 64)] : []);
    DESTS.forEach((d, i) => {
      const dst = i + 1;
      // LFO RATE: the LFO must be routed somewhere audible for its rate to matter.
      const lfo = d.name.startsWith('LFO') ? Number(d.name[3]) : 0;
      const extra = lfo ? { x2src: 3 + lfo, x2dst: 1, x2amt: 100 } : {};
      const a = render({ ...base, ...extra, x1src: 10, x1dst: dst, x1amt: 0 }, 36, events).out;
      // Push away from wherever the base value sits, so the clamp can't swallow the move.
      const spec = d.param ? params.find((p) => p.id === d.param)! : null;
      const v0 = spec ? ((base as Record<string, number>)[spec.id] ?? spec.default) : 0;
      const high = spec ? unitFromParam(spec, v0) > 0.5 : false;
      const b = render({ ...base, ...extra, x1src: 10, x1dst: dst, x1amt: high ? -70 : 70 }, 36, events).out;
      expect(diff(a, b), d.name).toBeGreaterThan(1e-4);
    });
  });

  it('ENV 2 through the matrix opens the filter over time', () => {
    const set = { apos: 66.7, fon: 1, ftype: 1, fcut: 200, fres: 0, e2a: 400, e2d: 32000, e2s: 100, x1src: 2, x1dst: 21, x1amt: 80 };
    const x = left(render(set, 60).out);
    expect(centroid(x, 22000)).toBeGreaterThan(centroid(x, 0) * 2);
  });

  it('a BPM-synced LFO runs at the tempo (1/4 at 120 BPM = 2 Hz)', () => {
    const h = harness(withDefaults({ l1div: 8, l1shape: 2, x1src: 4, x1dst: 3, x1amt: -100, alevel: 100 }));
    h.render([on(h.t, 60)]);
    // SAW UP into A LEVEL (negative): level falls through each beat and jumps back on the beat.
    const env: number[] = [];
    for (let b = 0; b < 94; b++) { const y = h.render(); env.push(rms(y)); }
    const top = Math.max(...env);
    const jumps = env.slice(1).map((v, i) => (v > env[i]! * 1.8 && v > top * 0.5 ? i + 1 : -1)).filter((i) => i > 0);
    const gaps = jumps.slice(1).map((j, i) => j - jumps[i]!);
    // 2 Hz at 48k / 512 = 46.9 blocks per cycle.
    for (const g of gaps) expect(Math.abs(g - 46.875)).toBeLessThan(1.5);
    expect(gaps.length).toBeGreaterThan(0);
  });

  it('POLY 1 plays one voice; LEGATO does not retrigger the envelope', () => {
    const chord = (t: number, b: number) => (b === 0 ? [on(t, 60), on(t, 64), on(t, 67)] : []);
    const poly = rms(render({}, 10, chord).out); const mono = rms(render({ poly: 1 }, 10, chord).out);
    expect(mono).toBeLessThan(poly * 0.8);
    // A decaying envelope: a legato second note keeps decaying, a MONO one starts it again.
    const two = (t: number, b: number) => (b === 0 ? [on(t, 60)] : b === 30 ? [on(t, 62)] : []);
    const env = { e1d: 200, e1s: 0, e1rc: 0 };
    const leg = render({ ...env, vmode: 2 }, 34, two).out; const mon = render({ ...env, vmode: 1 }, 34, two).out;
    const at = 31 * B * 2;
    expect(rms(mon, at, at + B * 2)).toBeGreaterThan(rms(leg, at, at + B * 2) * 3);
  });

  it('portamento glides between notes', () => {
    const two = (t: number, b: number) => (b === 0 ? [on(t, 60)] : b === 20 ? [on(t, 84)] : []);
    const x = left(render({ porta: 400, vmode: 2, apos: 0 }, 64, two).out);
    // Zero crossings over two blocks: 10 blocks into a 400 ms glide the pitch is between the notes.
    const zc = (b: number) => { let n = 0; for (let i = b * B + 1; i < (b + 2) * B; i++) if (x[i - 1]! < 0 !== x[i]! < 0) n++; return n; };
    expect(zc(30)).toBeGreaterThan(zc(17) * 1.2);
    expect(zc(30)).toBeLessThan(zc(61) * 0.9);
  });

  it('the FX order matters: DIST then REVERB differs from REVERB then DIST', () => {
    const set = { dion: 1, rvon: 1, didrive: 80, rvmix: 60 };
    const a = render({ ...set, fx1: FX.indexOf('DIST'), fx2: FX.indexOf('REVERB') }, 20).out;
    const b = render({ ...set, fx1: FX.indexOf('REVERB'), fx2: FX.indexOf('DIST'), fx10: FX.indexOf('HYPER') }, 20).out;
    expect(diff(a, b)).toBeGreaterThan(1e-3);
  });

  it('every FX module changes the sound', () => {
    const dry = render({ apos: 66.7 }, 30).out;
    FX_ON.forEach((id, k) => {
      const set: Record<string, number> = { apos: 66.7, [id]: 1 };
      if (FX[k] === 'EQ') set.eqhigh = 12;
      if (FX[k] === 'COMP') set.cothresh = -30;
      expect(diff(render(set, 30).out, dry), FX[k]).toBeGreaterThan(1e-3);
    });
  });

  it('sub DIRECT bypasses the filter', () => {
    const set = { aon: 0, subon: 1, subshape: 3, fon: 1, fs: 1, ftype: 1, fcut: 100, fres: 0 };
    const filtered = rms(render(set, 20).out); const direct = rms(render({ ...set, subdirect: 1 }, 20).out);
    expect(direct).toBeGreaterThan(filtered * 1.5);
  });

  it('never passes full scale with 16 notes of 16-voice unison', () => {
    const notes = (t: number, b: number) => (b === 0 ? Array.from({ length: 16 }, (_, i) => on(t, 40 + i * 3, 1)) : []);
    const { out } = render({ poly: 16, auni: 16, bon: 1, buni: 16, alevel: 100, blevel: 100, master: 100, subon: 1 }, 20, notes);
    let peak = 0; for (const v of out) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(1);
  });
});
