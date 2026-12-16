import { Biquad, clamp, dbToGain, EnvelopeFollower, gainToDb, type BiquadType, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * fx-eq: an eight-band parametric EQ with per-band dynamics, the mixing EQ an
 * agent reaches for before writing one.
 *
 * Bands, low to high: LOW CUT (12 dB/oct high-pass, off by default), LOW shelf,
 * four peaks P1–P4, HIGH shelf, HIGH CUT (12 dB/oct low-pass, off by default).
 * Every band has FREQ and Q; shelves and peaks have GAIN. All bands run in
 * series as RBJ biquads (the SDK's `Biquad`).
 *
 * Dynamic EQ: each shelf and peak also has DYN (a dB range, ±24, 0 = static)
 * and THR (a threshold, dBFS). A detector listens to the band's own region
 * (a band-pass at the band's FREQ/Q for peaks, a low/high-pass for shelves) and
 * whenever that level is above THR the band's gain moves by the overshoot, dB
 * for dB, up to DYN: negative DYN tames a resonance only when it rings, positive
 * DYN brings a band forward only when it plays.
 *
 * `curveDb(values, sr, hz)` is the static response, computed with the same
 * `bandFilters` code the audio path uses; the surface draws it, and the tests
 * compare it with what the device measurably does. OUT and MIX are not in it.
 *
 * MIX = 0 passes the input through unchanged (the filters keep running so
 * turning MIX up does not click). Every param is smoothed: FREQ/GAIN/Q glide at
 * control rate (every 4 samples), a cut's ON crossfades over 20 ms, and coefficients are recomputed only while
 * something moves, so a static EQ costs eight biquads per channel.
 */

export interface BandSpec {
  readonly key: string;
  readonly name: string;
  readonly kind: 'hp' | 'ls' | 'pk' | 'hs' | 'lp';
  readonly f: number;
  readonly q: number;
  readonly color: string;
}

export const BANDS: readonly BandSpec[] = [
  { key: 'lc', name: 'LOW CUT', kind: 'hp', f: 30, q: Math.SQRT1_2, color: '#9A9AA6' },
  { key: 'ls', name: 'LOW', kind: 'ls', f: 100, q: Math.SQRT1_2, color: '#FF6B1A' },
  { key: 'p1', name: 'P1', kind: 'pk', f: 250, q: 1, color: '#FFC21A' },
  { key: 'p2', name: 'P2', kind: 'pk', f: 800, q: 1, color: '#1FD18A' },
  { key: 'p3', name: 'P3', kind: 'pk', f: 2500, q: 1, color: '#3DD5FF' },
  { key: 'p4', name: 'P4', kind: 'pk', f: 6000, q: 1, color: '#3D7BFF' },
  { key: 'hs', name: 'HIGH', kind: 'hs', f: 10000, q: Math.SQRT1_2, color: '#B07BFF' },
  { key: 'hc', name: 'HIGH CUT', kind: 'lp', f: 18000, q: Math.SQRT1_2, color: '#9A9AA6' },
];
const TYPE: Record<BandSpec['kind'], BiquadType> = { hp: 'highpass', ls: 'lowshelf', pk: 'peak', hs: 'highshelf', lp: 'lowpass' };
const isCut = (b: BandSpec): boolean => b.kind === 'hp' || b.kind === 'lp';
const SHORT: Record<string, string> = { lc: 'LC', ls: 'LS', p1: 'P1', p2: 'P2', p3: 'P3', p4: 'P4', hs: 'HS', hc: 'HC' };

export const FREQ_MIN = 20;
export const FREQ_MAX = 20000;
export const GAIN_RANGE = 24;

function bandParams(b: BandSpec): ParamSpec[] {
  const s = SHORT[b.key]!;
  const f: ParamSpec = { id: `${b.key}_f`, name: `${s} FREQ`, min: FREQ_MIN, max: FREQ_MAX, default: b.f, curve: 'exp', unit: 'Hz' };
  const qMax = b.kind === 'pk' ? 18 : isCut(b) ? 4 : 2;
  const q: ParamSpec = { id: `${b.key}_q`, name: `${s} Q`, min: b.kind === 'pk' ? 0.1 : 0.3, max: qMax, default: Math.round(b.q * 1000) / 1000, curve: 'exp', step: 0.001 };
  if (isCut(b)) return [{ id: `${b.key}_on`, name: `${s} ON`, min: 0, max: 1, default: 0, step: 1, options: ['OFF', 'ON'] }, f, q];
  return [
    f,
    { id: `${b.key}_g`, name: `${s} GAIN`, min: -GAIN_RANGE, max: GAIN_RANGE, default: 0, unit: 'dB', step: 0.1 },
    q,
    { id: `${b.key}_dyn`, name: `${s} DYN`, min: -24, max: 24, default: 0, unit: 'dB', step: 0.1 },
    { id: `${b.key}_thr`, name: `${s} THR`, min: -60, max: 0, default: -24, unit: 'dB', step: 0.1 },
  ];
}

export const params: readonly ParamSpec[] = [
  ...BANDS.flatMap(bandParams),
  { id: 'out', name: 'OUT', min: -24, max: 24, default: 0, unit: 'dB', step: 0.1 },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 100, unit: '%' },
];
const DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(params.map((p) => [p.id, p.default]));

/** One band's static settings from a param record (missing ids take their defaults). */
export function bandSetting(b: BandSpec, v: Readonly<Record<string, number>>): { type: BiquadType; f: number; q: number; g: number; on: boolean } {
  const get = (id: string): number => v[id] ?? DEFAULTS[id]!;
  const on = isCut(b) ? get(`${b.key}_on`) >= 0.5 : true;
  return { type: TYPE[b.kind], f: clamp(get(`${b.key}_f`), FREQ_MIN, FREQ_MAX), q: get(`${b.key}_q`), g: isCut(b) ? 0 : clamp(get(`${b.key}_g`), -GAIN_RANGE, GAIN_RANGE), on };
}

/** Set `f` to a band at frequency/Q/gain; a cut that is off becomes an exact identity (a 0 dB peak). */
export function setBand(f: Biquad, type: BiquadType, on: boolean, hz: number, q: number, gainDb: number): void {
  if (on) f.set(type, hz, q, gainDb);
  else f.set('peak', hz, q, 0);
}
/* The audio path keeps a cut's filter set (on = true) and crossfades it in and out with ON; fully off, it is skipped,
   an exact identity, which is what setBand(…, false, …) gives the curve. */

/** The eight band filters for a param record, as the audio path sets them. */
export function bandFilters(v: Readonly<Record<string, number>>, sr: number): Biquad[] {
  return BANDS.map((b) => { const s = bandSetting(b, v); const f = new Biquad(sr); setBand(f, s.type, s.on, s.f, s.q, s.g); return f; });
}

/** The EQ's static magnitude response at `hz`, in dB: the sum of every band's `Biquad.response`. Excludes OUT and MIX. */
export function curveDb(v: Readonly<Record<string, number>>, sr: number, hz: number): number {
  let d = 0;
  for (const f of bandFilters(v, sr)) d += f.response(hz);
  return d;
}

/** Linear ramp to a target over a fixed time, exact on arrival. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  set(t: number, snap: boolean): void {
    this.target = t;
    if (snap) { this.value = t; this.left = 0; return; }
    this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc;
    return this.value;
  }
}

/** Display only (the surface reads it; nothing here reaches the audio): each band's dynamic gain now, dB. */
export const meters = { dyn: BANDS.map(() => 0), out: 0 };

const CTRL = 4;

/** Safety ceiling on the processed output: linear up to ±2, then a soft shoulder that never reaches the studio's ±4 limit. */
const guard = (x: number): number => {
  const a = x < 0 ? -x : x;
  if (a <= 2) return x;
  const y = 2 + 2 * Math.tanh((a - 2) / 2);
  return x < 0 ? -y : y;
};

export const definition: DeviceDefinition = {
  name: 'fx-eq',
  role: 'effect',
  color: '#3DD5FF',
  params,
  pages: [
    ...BANDS.filter((b) => !isCut(b)).map((b) => ({ name: SHORT[b.key]!, params: [`${b.key}_f`, `${b.key}_g`, `${b.key}_q`, `${b.key}_dyn`] })),
    { name: 'CUTS', params: ['lc_on', 'lc_f', 'hc_on', 'hc_f'] },
    { name: 'THR 1', params: ['ls_thr', 'p1_thr', 'p2_thr', 'p3_thr'] },
    { name: 'THR 2', params: ['p4_thr', 'hs_thr', 'lc_q', 'hc_q'] },
    { name: 'OUT', params: ['out', 'mix'] },
  ],
  surface: { w: 560, h: 280 },
  create({ sampleRate: sr }) {
    const N = BANDS.length;
    const fl = BANDS.map(() => new Biquad(sr)); const fr = BANDS.map(() => new Biquad(sr));
    const det = BANDS.map(() => new Biquad(sr));
    const env = BANDS.map(() => new EnvelopeFollower(sr, 3, 80));
    const v: Record<string, number> = { ...DEFAULTS };
    // Smoothed (current) and target per band: log2 frequency, gain dB, log2 Q; dynamic gain dB.
    const cur = BANDS.map((b) => ({ lf: Math.log2(b.f), g: 0, lq: Math.log2(b.q), dyn: 0 }));
    const tgt = BANDS.map((b) => ({ lf: Math.log2(b.f), g: 0, lq: Math.log2(b.q) }));
    const dirty = BANDS.map(() => true);
    const on = BANDS.map(() => true);
    const wet = BANDS.map(() => new Ramp(1, 20, sr));
    const cutAt = BANDS.map(isCut);
    const dynKey = BANDS.map((b) => `${b.key}_dyn`); const thrKey = BANDS.map((b) => `${b.key}_thr`);
    const dynOn = BANDS.map(() => false);
    const mix = new Ramp(1, 20, sr); const outG = new Ramp(1, 20, sr);
    let started = false; let tick = 0; let peak = 0;
    const fall = Math.exp(-1 / (0.3 * sr));
    const aSmooth = 1 - Math.exp(-CTRL / (0.02 * sr)); // ~20 ms glide at control rate
    const aDyn = 1 - Math.exp(-CTRL / (0.005 * sr));

    const retarget = (i: number): void => {
      const s = bandSetting(BANDS[i]!, v);
      tgt[i]!.lf = Math.log2(s.f); tgt[i]!.g = s.g; tgt[i]!.lq = Math.log2(Math.max(0.05, s.q));
      if (isCut(BANDS[i]!)) wet[i]!.set(s.on ? 1 : 0, !started);
      if (!started) { cur[i]!.lf = tgt[i]!.lf; cur[i]!.g = tgt[i]!.g; cur[i]!.lq = tgt[i]!.lq; }
      dirty[i] = true;
    };
    const apply = (i: number): void => {
      const b = BANDS[i]!; const c = cur[i]!;
      const hz = Math.pow(2, c.lf); const q = Math.pow(2, c.lq);
      const L = fl[i]!; const R = fr[i]!;
      setBand(L, TYPE[b.kind], on[i]!, hz, q, c.g + c.dyn);
      R.b0 = L.b0; R.b1 = L.b1; R.b2 = L.b2; R.a1 = L.a1; R.a2 = L.a2;
      if (!isCut(b)) det[i]!.set(b.kind === 'pk' ? 'bandpass' : b.kind === 'ls' ? 'lowpass' : 'highpass', hz, b.kind === 'pk' ? q : Math.SQRT1_2);
    };
    const glide = (x: number, t: number, a: number): number => { const d = t - x; return Math.abs(d) < 1e-6 ? t : x + d * a; };
    const control = (): void => {
      for (let i = 0; i < N; i++) {
        const b = BANDS[i]!; const c = cur[i]!; const t = tgt[i]!;
        let moved = dirty[i]!;
        if (c.lf !== t.lf || c.g !== t.g || c.lq !== t.lq) { c.lf = glide(c.lf, t.lf, aSmooth); c.g = glide(c.g, t.g, aSmooth); c.lq = glide(c.lq, t.lq, aSmooth); moved = true; }
        if (!isCut(b)) {
          const range = v[dynKey[i]!]!;
          let want = 0;
          if (range !== 0) { const over = gainToDb(env[i]!.value) - v[thrKey[i]!]!; if (over > 0) want = Math.sign(range) * Math.min(Math.abs(range), over); }
          if (c.dyn !== want) { c.dyn = glide(c.dyn, want, aDyn); moved = true; }
          meters.dyn[i] = c.dyn;
        }
        if (moved) { apply(i); dirty[i] = false; }
      }
    };

    return {
      param(id, x) {
        if (id === 'mix') { mix.set(clamp(x, 0, 100) / 100, !started); return; }
        if (id === 'out') { outG.set(dbToGain(clamp(x, -24, 24)), !started); return; }
        if (!(id in v)) return;
        v[id] = x;
        const i = BANDS.findIndex((b) => id.startsWith(`${b.key}_`));
        if (i < 0) return;
        if (id === dynKey[i]) dynOn[i] = x !== 0;
        else if (id !== thrKey[i]) retarget(i);
      },
      panic() { for (let i = 0; i < N; i++) { fl[i]!.reset(); fr[i]!.reset(); det[i]!.reset(); env[i]!.reset(); cur[i]!.dyn = 0; dirty[i] = true; } },
      render(out, off, frames, ctx) {
        if (!started) { started = true; for (let i = 0; i < N; i++) retarget(i); control(); }
        const inp = ctx.input;
        for (let k = 0; k < frames; k++) {
          const j = (off + k) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          let yl = xl; let yr = xr;
          for (let i = 0; i < N; i++) {
            const w = cutAt[i] ? wet[i]!.next() : 1;
            if (w === 1) { yl = fl[i]!.process(yl); yr = fr[i]!.process(yr); }
            else if (w > 0 || wet[i]!.target > 0) { const a = fl[i]!.process(yl); const b = fr[i]!.process(yr); yl += w * (a - yl); yr += w * (b - yr); }
          }
          // Detectors listen to the input (mid), so a band's own cut does not chase its tail.
          const m = 0.5 * (xl + xr);
          for (let i = 1; i < N - 1; i++) if (dynOn[i]) env[i]!.next(det[i]!.process(m));
          const mx = mix.next(); const og = outG.next();
          if (mx === 0 && mix.target === 0) { out[j] = xl; out[j + 1] = xr; }
          else { out[j] = guard(xl + mx * (yl * og - xl)); out[j + 1] = guard(xr + mx * (yr * og - xr)); }
          if (++tick >= CTRL) { tick = 0; control(); }
          const a = Math.max(Math.abs(out[j]!), Math.abs(out[j + 1]!));
          peak = a > peak ? a : peak * fall;
        }
        meters.out = peak;
      },
    };
  },
};
