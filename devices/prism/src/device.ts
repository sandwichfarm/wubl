import { Noise, clamp, type DeviceDefinition, type DeviceProcessor } from '@wubl/device';
import { FxVals, Rack } from './fx.ts';
import { DESTS, DIV_BEATS, DL_OFFSET, FX, FX_ON, LFO_NODES, MATRIX_SLOTS, PARAM_INDEX, idx, pages, params } from './params.ts';
import { Env, Filter, Lfo, NoiseGen, subWave } from './parts.ts';
import { PRESETS } from './presets.ts';
import { FRAMES, TABLE_COUNT, levelFor, prebuild, table, type Wavetable } from './tables.ts';

/**
 * prism: a wavetable synth with Serum's layout and feature set (see
 * docs/prism/00-inventory.md). Per voice: two wavetable oscillators with up to
 * 16 unison voices and 15 warp modes, a sub, noise, one 18-type filter, three
 * envelopes and four LFOs, all routed through a 12-slot mod matrix. After the
 * voices: a 10-module FX rack in any order.
 *
 * Modulation runs at control rate (every CTL samples); levels are ramped across
 * each tick so nothing zippers. The amp envelope runs per sample.
 */

export const CTL = 32;
export const MAX_VOICES = 16;
export const MAX_UNISON = 16;
const N_DEST = DESTS.length + 1;
const TAU = 2 * Math.PI;
const WARP_MAP = 128;
/** Warps that are smooth curves, so a sampled map reads them exactly enough: BEND±, ASYM±, MIRROR. */
const SMOOTH_WARP = new Uint8Array(16); for (const w of [3, 4, 5, 7, 8, 9, 11]) SMOOTH_WARP[w] = 1;

/** Live values the surface draws (the most recent note). Never read by the audio. */
export const live = {
  apos: 0, bpos: 0, cutoff: 1200,
  lfo: new Float64Array(4), lfoPhase: new Float64Array(4), env: new Float64Array(3),
  voices: 0,
  /** Notes whose key is down (gate on, not released). */
  held: [] as number[],
};

// Per-param range data for fast unit → value mapping.
const P_MIN = Float64Array.from(params, (p) => p.min);
const P_MAX = Float64Array.from(params, (p) => p.max);
const P_EXP = Uint8Array.from(params, (p) => (p.curve === 'exp' && p.min > 0 ? 1 : 0));
const P_LOG = Float64Array.from(params, (p) => (p.curve === 'exp' && p.min > 0 ? Math.log(p.max / p.min) : 0));
const DEST_PARAM = Int16Array.from([-1, ...DESTS.map((d) => (d.param ? idx(d.param) : -1))]);
const DEST_VOICE = Uint8Array.from([0, ...DESTS.map((d) => (d.voice ? 1 : 0))]);
const fromUnit = (i: number, u: number): number => {
  const x = u < 0 ? 0 : u > 1 ? 1 : u;
  return P_EXP[i] ? P_MIN[i]! * Math.exp(x * P_LOG[i]!) : P_MIN[i]! + (P_MAX[i]! - P_MIN[i]!) * x;
};
const toUnit = (i: number, v: number): number => {
  if (P_MAX[i] === P_MIN[i]) return 0;
  return P_EXP[i] ? Math.log(v / P_MIN[i]!) / P_LOG[i]! : (v - P_MIN[i]!) / (P_MAX[i]! - P_MIN[i]!);
};

// Param indices used in the hot path.
const I = Object.fromEntries(params.map((p, i) => [p.id, i])) as Record<string, number>;
const OSC = (['a', 'b'] as const).map((x) => ({
  on: I[`${x}on`]!, table: I[`${x}table`]!, pos: I[`${x}pos`]!, oct: I[`${x}oct`]!, semi: I[`${x}semi`]!, fine: I[`${x}fine`]!,
  uni: I[`${x}uni`]!, det: I[`${x}det`]!, blend: I[`${x}blend`]!, phase: I[`${x}phase`]!, rand: I[`${x}rand`]!,
  warp: I[`${x}warp`]!, wamt: I[`${x}wamt`]!, pan: I[`${x}pan`]!, level: I[`${x}level`]!,
  dPos: x === 'a' ? 1 : 9, dPitch: x === 'a' ? 2 : 10, dLevel: x === 'a' ? 3 : 11, dPan: x === 'a' ? 4 : 12,
  dWarp: x === 'a' ? 5 : 13, dDet: x === 'a' ? 6 : 14, dBlend: x === 'a' ? 7 : 15, dPhase: x === 'a' ? 8 : 16,
}));
const D = { subLevel: 17, subPan: 18, noLevel: 19, noPitch: 20, fCut: 21, fRes: 22, fDrive: 23, fVar: 24, fMix: 25, fPan: 26, lfoRate: 27, master: 31 };

/** Per-oscillator state inside a voice. */
class OscState {
  readonly ph = new Float64Array(MAX_UNISON);
  readonly inc = new Float64Array(MAX_UNISON);
  readonly gl = new Float64Array(MAX_UNISON); readonly gr = new Float64Array(MAX_UNISON);
  readonly dgl = new Float64Array(MAX_UNISON); readonly dgr = new Float64Array(MAX_UNISON);
  readonly rnd = new Float64Array(MAX_UNISON);
  n = 0; on = false;
  c0: Float32Array = new Float32Array(33); c1: Float32Array = new Float32Array(33); ff = 0;
  warp = 0; wamt = 0; off = 0;
  last = 0;
  /** The phase warp sampled at 129 points (smooth warps only), rebuilt every tick. */
  readonly map = new Float64Array(WARP_MAP + 1); mapped = false; mapWarp = -1; mapAmt = -1;
}

class Voice {
  note = -1; age = 0; vel = 0;
  cur = 60; target = 60; step = 0;
  rand1 = 0; rand2 = 0;
  ctl = 0;
  readonly env: Env[]; readonly lfo: Lfo[];
  readonly src = new Float64Array(16);
  readonly mod = new Float64Array(N_DEST);
  readonly o = [new OscState(), new OscState()];
  subPh = 0; subInc = 0; subGl = 0; subGr = 0; subOn = false; subShape = 0;
  noGl = 0; noGr = 0; noOn = false; noSpeed = 1;
  readonly noise: NoiseGen; readonly filter: Filter;
  fOn = false; fMix = 1; fPl = 1; fPr = 1;
  constructor(sr: number, seed: number) {
    this.env = [new Env(sr), new Env(sr), new Env(sr)];
    const n = new Noise(seed);
    this.lfo = [new Lfo(n), new Lfo(n), new Lfo(n), new Lfo(n)];
    this.noise = new NoiseGen(new Noise(seed ^ 0x5a5a5a5a));
    this.filter = new Filter(sr);
  }
  active(): boolean { return this.env[0]!.active; }
}

/** Pan law: equal power, 1 at centre. */
function panL(p: number): number { return Math.cos((clamp(p, -1, 1) + 1) * Math.PI / 4) * Math.SQRT2; }
function panR(p: number): number { return Math.sin((clamp(p, -1, 1) + 1) * Math.PI / 4) * Math.SQRT2; }

const frac = (x: number): number => x - Math.floor(x);

/** Phase warps: read phase from oscillator phase `p` (0..1), amount `a` (0..1). */
function warpPhase(mode: number, p: number, a: number): number {
  switch (mode) {
    case 1: case 2: return frac(p * (1 + a * 7));
    case 3: return Math.pow(p, 1 + a * 3);
    case 4: return 1 - Math.pow(1 - p, 1 + a * 3);
    case 5: return p < 0.5 ? 0.5 * Math.pow(2 * p, 1 + a * 3) : 1 - 0.5 * Math.pow(2 - 2 * p, 1 + a * 3);
    case 6: { const w = 1 - a * 0.97; return p < w ? p / w : 0; }
    case 7: case 8: case 9: {
      const s = mode === 7 ? a : mode === 8 ? -a : a * 2 - 1; const k = 0.5 + 0.49 * s;
      return p < k ? (p * 0.5) / k : 0.5 + ((p - k) * 0.5) / (1 - k);
    }
    case 11: { const m = p < 0.5 ? 2 * p : 2 - 2 * p; return p + (m - p) * a; }
    default: return p;
  }
}

function create(env: { sampleRate: number; blockFrames: number }): DeviceProcessor {
  const sr = env.sampleRate;
  const P = Float64Array.from(params, (p) => p.default);
  const U = Float64Array.from(params, (_, i) => toUnit(i, P[i]!));
  const noise = new Noise(0x9e1a5);
  const voices = Array.from({ length: MAX_VOICES }, (_, i) => new Voice(sr, 0x1234567 + i * 7919));
  const tables: Wavetable[] = [table(0), table(0)];
  const nodes = Array.from({ length: 4 }, () => new Float64Array(LFO_NODES));
  const slots = { src: new Uint8Array(MATRIX_SLOTS), dst: new Uint8Array(MATRIX_SLOTS), amt: new Float64Array(MATRIX_SLOTS), bi: new Uint8Array(MATRIX_SLOTS), n: 0, live: new Uint8Array(MATRIX_SLOTS) };
  const rack = new Rack(sr);
  const fx = new FxVals();
  const gsrc = new Float64Array(16);
  const gmod = new Float64Array(N_DEST);
  const MAXF = 8192;
  const mainL = new Float32Array(MAXF); const mainR = new Float32Array(MAXF);
  const dirL = new Float32Array(MAXF); const dirR = new Float32Array(MAXF);
  let clock = 0; let latest: Voice | null = null; let lastNote = -1;
  /** The free-running LFO clock: frames rendered since creation or the last PANIC (the studio sends one before every export). */
  let freeFrame = 0; let bpm = 120; let master = 0.8; let masterTarget = 0.8;
  const stack: number[] = [];
  let anyFx = false;
  /** FX keep running after the last voice until their output has been silent for half a second. */
  let fxAwake = false; let quiet = 0;

  const rebuildMatrix = (): void => {
    let n = 0;
    for (let s = 0; s < MATRIX_SLOTS; s++) {
      const src = Math.round(P[idx(`x${s + 1}src`)]!); const dst = Math.round(P[idx(`x${s + 1}dst`)]!); const amt = P[idx(`x${s + 1}amt`)]! / 100;
      if (src > 0 && dst > 0 && amt !== 0) { slots.live[n] = s; slots.src[n] = src; slots.dst[n] = dst; slots.amt[n] = amt; slots.bi[n] = Math.round(P[idx(`x${s + 1}bi`)]!); n++; }
    }
    slots.n = n;
  };
  const rebuildOrder = (): void => {
    const seen = new Set<number>(); let k = 0;
    for (let i = 0; i < 10; i++) { const m = Math.round(P[idx(`fx${i + 1}`)]!); if (!seen.has(m) && m >= 0 && m < 10) { seen.add(m); fx.order[k++] = m; } }
    for (let m = 0; m < 10; m++) if (!seen.has(m)) fx.order[k++] = m;
    anyFx = false;
    for (let m = 0; m < 10; m++) { fx.on[m] = P[idx(FX_ON[m]!)]! >= 0.5 ? 1 : 0; if (fx.on[m]) anyFx = true; }
  };
  const envParams = (e: number): void => {
    const a = P[I[`e${e + 1}a`]!]! / 1000; const h = P[I[`e${e + 1}h`]!]! / 1000; const d = P[I[`e${e + 1}d`]!]! / 1000;
    const s = P[I[`e${e + 1}s`]!]! / 100; const r = P[I[`e${e + 1}r`]!]! / 1000;
    for (const v of voices) {
      const E = v.env[e]!; E.a = a; E.h = h < 0.0002 ? 0 : h; E.d = d; E.s = s; E.r = r;
      E.setCurves(P[I[`e${e + 1}ac`]!]!, P[I[`e${e + 1}dc`]!]!, P[I[`e${e + 1}rc`]!]!);
    }
  };

  /** Fill a voice's mod sources and per-dest offsets (both voice and global dests). */
  const sources = (v: Voice, out: Float64Array): void => {
    out[0] = 0;
    out[1] = v.env[0]!.value; out[2] = v.env[1]!.value; out[3] = v.env[2]!.value;
    for (let l = 0; l < 4; l++) out[4 + l] = v.lfo[l]!.out;
    out[8] = v.vel; out[9] = clamp(v.cur / 127, 0, 1);
    for (let m = 0; m < 4; m++) out[10 + m] = P[I[`m${m + 1}`]!]! / 100;
    out[14] = v.rand1; out[15] = v.rand2;
  };
  const applyMatrix = (src: Float64Array, mod: Float64Array): void => {
    mod.fill(0);
    for (let k = 0; k < slots.n; k++) {
      const s = src[slots.src[k]!]!; const x = slots.bi[k] ? s * 2 - 1 : s;
      mod[slots.dst[k]!] = mod[slots.dst[k]!]! + slots.amt[k]! * x;
    }
  };
  const eff = (i: number, mod: Float64Array, d: number): number => (d > 0 && mod[d] !== 0 ? fromUnit(i, U[i]! + mod[d]!) : P[i]!);

  const lfoHz = (l: number, mod: Float64Array): number => {
    const div = Math.round(P[I[`l${l + 1}div`]!]!);
    const m = mod[D.lfoRate + l]!;
    if (div > 0) return (bpm / 60 / DIV_BEATS[div]!) * Math.pow(2, m * 4);
    return eff(I[`l${l + 1}rate`]!, mod, D.lfoRate + l);
  };

  /** Control tick for one voice: sources, matrix, then every per-tick value. */
  const tick = (v: Voice): void => {
    // Glide.
    if (v.cur !== v.target) { v.cur += v.step; if ((v.step > 0 && v.cur >= v.target) || (v.step < 0 && v.cur <= v.target) || v.step === 0) v.cur = v.target; }
    // Sources advance by one tick (ENV 1 runs per sample in the render loop).
    v.env[1]!.next(CTL); v.env[2]!.next(CTL);
    const mod = v.mod;
    for (let l = 0; l < 4; l++) {
      const L = I[`l${l + 1}shape`]!;
      v.lfo[l]!.next(CTL, sr, lfoHz(l, mod), Math.round(P[L]!), Math.round(P[L + 1]!), nodes[l]!, P[L + 4]! / 1000, P[L + 5]! / 1000, P[L + 6]! / 100);
    }
    sources(v, v.src);
    applyMatrix(v.src, mod);
    if (v === latest) gsrc.set(v.src);

    // Oscillators.
    for (let k = 0; k < 2; k++) {
      const c = OSC[k]!; const o = v.o[k]!;
      o.on = P[c.on]! >= 0.5;
      if (!o.on) continue;
      const semis = v.cur + P[c.oct]! * 12 + P[c.semi]! + P[c.fine]! / 100 + mod[c.dPitch]! * 24;
      const hz = 440 * Math.pow(2, (semis - 69) / 12);
      const n = Math.round(P[c.uni]!); o.n = n;
      const det = eff(c.det, mod, c.dDet) / 100; const blend = eff(c.blend, mod, c.dBlend) / 100;
      const cents = det * det * 60 + det * 20;
      const mode = Math.round(P[I.unimode!]!); const width = P[I.uniwidth!]! / 100;
      const level = eff(c.level, mod, c.dLevel) / 100; const pan = eff(c.pan, mod, c.dPan) / 100;
      // Unison: spread offsets x in [-1, 1]; centre voices take (1 - blend/2), outer ones blend.
      let norm = 0;
      for (let u = 0; u < n; u++) {
        let x = n === 1 ? 0 : -1 + (2 * u) / (n - 1);
        if (mode === 1) x = Math.sign(x) * Math.pow(Math.abs(x), 1.5);
        else if (mode === 2) x = x * x * x;
        else if (mode === 3 && n > 1) x = o.rnd[u]!;
        o.inc[u] = (hz * Math.pow(2, (x * cents) / 1200)) / sr;
        const centre = n === 1 || (n % 2 === 1 ? u === (n - 1) / 2 : u === n / 2 - 1 || u === n / 2);
        const g = centre ? 1 - blend * 0.5 : blend;
        o.dgl[u] = g; norm += g * g;
      }
      const ng = norm > 0 ? level / Math.sqrt(norm) : 0;
      for (let u = 0; u < n; u++) {
        const x = n === 1 ? 0 : -1 + (2 * u) / (n - 1);
        const p = clamp(pan + x * width * (n > 1 ? 1 : 0), -1, 1);
        const tl = o.dgl[u]! * ng * panL(p); const tr = o.dgl[u]! * ng * panR(p);
        // First tick of a note jumps; later ticks ramp.
        if (v.ctl < 0) { o.gl[u] = tl; o.gr[u] = tr; o.dgl[u] = 0; o.dgr[u] = 0; }
        else { o.dgl[u] = (tl - o.gl[u]!) / CTL; o.dgr[u] = (tr - o.gr[u]!) / CTL; }
      }
      // Wavetable frames and mip.
      const t = tables[k]!;
      const pos = eff(c.pos, mod, c.dPos) / 100 * (FRAMES - 1);
      const f0 = Math.floor(pos); const f1 = Math.min(FRAMES - 1, f0 + 1);
      const top = hz * Math.pow(2, cents / 1200) * (o.warp === 1 || o.warp === 2 ? 1 + o.wamt * 7 : 1);
      const lv = levelFor(top, sr);
      o.c0 = t.cycle(f0, lv); o.c1 = t.cycle(f1, lv); o.ff = pos - f0;
      o.warp = Math.round(P[c.warp]!); o.wamt = eff(c.wamt, mod, c.dWarp) / 100;
      o.off = eff(c.phase, mod, c.dPhase) / 360;
      o.mapped = SMOOTH_WARP[o.warp] === 1;
      if (o.mapped && (o.mapWarp !== o.warp || o.mapAmt !== o.wamt)) {
        o.mapWarp = o.warp; o.mapAmt = o.wamt;
        for (let q = 0; q <= WARP_MAP; q++) o.map[q] = warpPhase(o.warp, q / WARP_MAP, o.wamt);
      }
      if (v === latest) { if (k === 0) live.apos = pos / (FRAMES - 1); else live.bpos = pos / (FRAMES - 1); }
    }
    // Sub.
    v.subOn = P[I.subon!]! >= 0.5;
    if (v.subOn) {
      v.subShape = Math.round(P[I.subshape!]!);
      v.subInc = 440 * Math.pow(2, (v.cur + P[I.suboct!]! * 12 - 69) / 12) / sr;
      const lv = eff(I.sublevel!, mod, D.subLevel) / 100 * 0.75; const pn = eff(I.subpan!, mod, D.subPan) / 100;
      v.subGl = lv * panL(pn); v.subGr = lv * panR(pn);
    }
    // Noise.
    v.noOn = P[I.noon!]! >= 0.5;
    if (v.noOn) {
      const pitch = eff(I.nopitch!, mod, D.noPitch);
      v.noSpeed = Math.pow(2, ((pitch - 100) / 100) * 8) * (P[I.nokey!]! >= 0.5 ? Math.pow(2, (v.cur - 60) / 12) : 1);
      const lv = eff(I.nolevel!, mod, D.noLevel) / 100 * 0.5; const pn = P[I.nopan!]! / 100;
      v.noGl = lv * panL(pn); v.noGr = lv * panR(pn);
    }
    // Filter.
    v.fOn = P[I.fon!]! >= 0.5;
    if (v.fOn) {
      const cut = eff(I.fcut!, mod, D.fCut) * Math.pow(2, (P[I.fkey!]! / 100) * (v.cur - 60) / 12);
      v.filter.set(Math.round(P[I.ftype!]!), cut, eff(I.fres!, mod, D.fRes) / 100, eff(I.fdrive!, mod, D.fDrive) / 100, eff(I.fvar!, mod, D.fVar) / 100);
      v.fMix = eff(I.fmix!, mod, D.fMix) / 100;
      const fp = eff(I.fpan!, mod, D.fPan) / 100; v.fPl = fp > 0 ? 1 - fp : 1; v.fPr = fp < 0 ? 1 + fp : 1;
      if (v === latest) live.cutoff = cut;
    }
    v.ctl = CTL;
  };

  // Per-tick scratch: oscillator output headed for the filter (F) or past it (X).
  const tFL = new Float64Array(CTL); const tFR = new Float64Array(CTL); const tXL = new Float64Array(CTL); const tXR = new Float64Array(CTL);

  /**
   * One oscillator's unison stack over `n` samples, added into `L`/`R` (and its unison
   * sum into `mono`): each unison voice in its own tight loop. FM/AM/RM read the
   * other oscillator from `mod` (its unison sum, scaled by `modScale`), one sample
   * late when `late` (then `modLast` is the sample before this tick).
   */
  const oscBlock = (o: OscState, n: number, L: Float64Array, R: Float64Array, mono: Float64Array, mod: Float64Array, modScale: number, late: boolean, modLast: number): void => {
    const c0 = o.c0; const c1 = o.c1; const len = c0.length - 1; const ff = o.ff; const off = o.off - Math.floor(o.off);
    const warp = o.warp; const a = o.wamt; const map = o.map; const mapped = o.mapped;
    for (let u = 0; u < o.n; u++) {
      let ph = o.ph[u]!; const inc = o.inc[u]!;
      let gl = o.gl[u]!; let gr = o.gr[u]!; const dgl = o.dgl[u]!; const dgr = o.dgr[u]!;
      if (warp === 0 || mapped) {
        for (let i = 0; i < n; i++) {
          let p = ph + off; if (p >= 1) p -= 1;
          if (mapped) { const y = p * WARP_MAP; const q = y | 0; p = map[q]! + (map[q + 1]! - map[q]!) * (y - q); if (p >= 1) p = 0.9999999; }
          const x = p * len; const j = x | 0; const f = x - j;
          const s0 = c0[j]! + (c0[j + 1]! - c0[j]!) * f; const s1 = c1[j]! + (c1[j + 1]! - c1[j]!) * f;
          const s = s0 + (s1 - s0) * ff;
          L[i] = L[i]! + s * gl; R[i] = R[i]! + s * gr; mono[i] = mono[i]! + s;
          gl += dgl; gr += dgr; ph += inc; if (ph >= 1) ph -= 1;
        }
      } else {
        for (let i = 0; i < n; i++) {
          let p = ph + off; if (p >= 1) p -= 1;
          let rp = warp >= 12 ? p : warpPhase(warp, p, a);
          const m = warp >= 13 ? (late ? (i === 0 ? modLast : mod[i - 1]! * modScale) : mod[i]! * modScale) : 0;
          if (warp === 13) { rp += a * 1.5 * m; rp -= Math.floor(rp); }
          const x = rp * len; const j = x | 0; const f = x - j;
          const s0 = c0[j]! + (c0[j + 1]! - c0[j]!) * f; const s1 = c1[j]! + (c1[j + 1]! - c1[j]!) * f;
          let s = s0 + (s1 - s0) * ff;
          switch (warp) {
            case 2: s *= 0.5 - 0.5 * Math.cos(TAU * p); break;
            case 10: if (p > 1 - a) s = -s; break;
            case 12: { const steps = Math.max(1, Math.pow(2, 8 * (1 - a))); s = Math.round(s * steps) / steps; break; }
            case 14: s *= 1 - a * 0.5 * (1 - m); break;
            case 15: s *= 1 - a + a * m; break;
          }
          L[i] = L[i]! + s * gl; R[i] = R[i]! + s * gr; mono[i] = mono[i]! + s;
          gl += dgl; gr += dgr; ph += inc; if (ph >= 1) ph -= 1;
        }
      }
      o.ph[u] = ph; o.gl[u] = gl; o.gr[u] = gr;
    }
  };
  const mA = new Float64Array(CTL); const mB = new Float64Array(CTL);

  /** Render `n` samples (≤ CTL) of one voice into the buses at `off`. */
  const renderVoice = (v: Voice, off: number, n: number): void => {
    const A = v.o[0]!; const B = v.o[1]!;
    if (!(A.on && A.warp >= 13 && B.on && B.warp >= 13)) { renderVoiceFast(v, off, n); return; }
    const routeA = P[I.fa!]! >= 0.5; const routeB = P[I.fb!]! >= 0.5; const routeN = P[I.fn!]! >= 0.5; const routeS = P[I.fs!]! >= 0.5;
    const subDirect = P[I.subdirect!]! >= 0.5;
    const amp = v.env[0]!;
    for (let i = 0; i < n; i++) {
      let fl = 0; let fr = 0; let bl = 0; let br = 0;
      // OSC A then OSC B (B can take A as its FM/AM/RM modulator, A takes B's last sample).
      for (let k = 0; k < 2; k++) {
        const o = k === 0 ? A : B;
        if (!o.on) continue;
        const other = k === 0 ? B.last : A.last;
        const c0 = o.c0; const c1 = o.c1; const len = c0.length - 1; const ff = o.ff;
        const warp = o.warp; const a = o.wamt;
        let sl = 0; let sr2 = 0; let mono = 0;
        for (let u = 0; u < o.n; u++) {
          let p = o.ph[u]! + o.off; p -= Math.floor(p);
          let rp = warp === 0 || warp >= 12 ? p : warpPhase(warp, p, a);
          if (warp === 13) { rp += a * 1.5 * other; rp -= Math.floor(rp); }
          const x = rp * len; const j = x | 0; const f = x - j;
          const s0 = c0[j]! + (c0[j + 1]! - c0[j]!) * f; const s1 = c1[j]! + (c1[j + 1]! - c1[j]!) * f;
          let s = s0 + (s1 - s0) * ff;
          switch (warp) {
            case 2: s *= 0.5 - 0.5 * Math.cos(TAU * p); break;
            case 6: if (rp === 0 && p >= 1 - a * 0.97) s = c0[0]! + (c1[0]! - c0[0]!) * ff; break;
            case 10: if (p > 1 - a) s = -s; break;
            case 12: { const steps = Math.max(1, Math.pow(2, 8 * (1 - a))); s = Math.round(s * steps) / steps; break; }
            case 14: s *= 1 - a * 0.5 * (1 - other); break;
            case 15: s *= 1 - a + a * other; break;
          }
          mono += s;
          sl += s * o.gl[u]!; sr2 += s * o.gr[u]!;
          o.gl[u] = o.gl[u]! + o.dgl[u]!; o.gr[u] = o.gr[u]! + o.dgr[u]!;
          let ph = o.ph[u]! + o.inc[u]!; if (ph >= 1) ph -= 1; o.ph[u] = ph;
        }
        o.last = o.n > 0 ? mono / o.n : 0;
        if ((k === 0 ? routeA : routeB) && v.fOn) { fl += sl; fr += sr2; } else { bl += sl; br += sr2; }
      }
      let dl = 0; let dr = 0;
      if (v.subOn) {
        const s = subWave(v.subShape, v.subPh, v.subInc);
        v.subPh += v.subInc; if (v.subPh >= 1) v.subPh -= 1;
        if (subDirect) { dl += s * v.subGl; dr += s * v.subGr; }
        else if (routeS && v.fOn) { fl += s * v.subGl; fr += s * v.subGr; } else { bl += s * v.subGl; br += s * v.subGr; }
      }
      if (v.noOn) {
        const s = v.noise.next(Math.round(P[I.nocolor!]!), v.noSpeed);
        if (routeN && v.fOn) { fl += s * v.noGl; fr += s * v.noGr; } else { bl += s * v.noGl; br += s * v.noGr; }
      }
      if (v.fOn) {
        v.filter.process(fl, fr);
        bl += (fl + (v.filter.out0 - fl) * v.fMix) * v.fPl; br += (fr + (v.filter.out1 - fr) * v.fMix) * v.fPr;
      }
      const e = amp.next(1);
      const j = off + i;
      mainL[j] = mainL[j]! + bl * e; mainR[j] = mainR[j]! + br * e;
      if (dl !== 0 || dr !== 0) { dirL[j] = dirL[j]! + dl * e; dirR[j] = dirR[j]! + dr * e; }
      if (!amp.active) { v.filter.reset(); v.note = -1; return; }
    }
  };

  /** As renderVoice, without oscillator cross-modulation: oscillators render per unison voice first. */
  const renderVoiceFast = (v: Voice, off: number, n: number): void => {
    const A = v.o[0]!; const B = v.o[1]!;
    const routeA = P[I.fa!]! >= 0.5; const routeB = P[I.fb!]! >= 0.5; const routeN = P[I.fn!]! >= 0.5; const routeS = P[I.fs!]! >= 0.5;
    const subDirect = P[I.subdirect!]! >= 0.5;
    tFL.fill(0, 0, n); tFR.fill(0, 0, n); tXL.fill(0, 0, n); tXR.fill(0, 0, n); mA.fill(0, 0, n); mB.fill(0, 0, n);
    const fA = routeA && v.fOn; const fB = routeB && v.fOn;
    const sA = A.n > 0 ? 1 / A.n : 0; const sB = B.n > 0 ? 1 / B.n : 0;
    // The modulator renders first: B takes A in step; A takes B one sample late (as when both run per sample).
    if (A.on && A.warp >= 13) {
      if (B.on) oscBlock(B, n, fB ? tFL : tXL, fB ? tFR : tXR, mB, mA, 0, false, 0);
      oscBlock(A, n, fA ? tFL : tXL, fA ? tFR : tXR, mA, mB, sB, true, B.last);
    } else {
      if (A.on) oscBlock(A, n, fA ? tFL : tXL, fA ? tFR : tXR, mA, mB, 0, false, 0);
      if (B.on) oscBlock(B, n, fB ? tFL : tXL, fB ? tFR : tXR, mB, mA, B.on && !A.on ? 0 : sA, false, 0);
    }
    if (n > 0) { A.last = mA[n - 1]! * sA; B.last = mB[n - 1]! * sB; }
    const amp = v.env[0]!; const color = Math.round(P[I.nocolor!]!);
    for (let i = 0; i < n; i++) {
      let fl = tFL[i]!; let fr = tFR[i]!; let bl = tXL[i]!; let br = tXR[i]!;
      let dl = 0; let dr = 0;
      if (v.subOn) {
        const s = subWave(v.subShape, v.subPh, v.subInc);
        v.subPh += v.subInc; if (v.subPh >= 1) v.subPh -= 1;
        if (subDirect) { dl += s * v.subGl; dr += s * v.subGr; }
        else if (routeS && v.fOn) { fl += s * v.subGl; fr += s * v.subGr; } else { bl += s * v.subGl; br += s * v.subGr; }
      }
      if (v.noOn) {
        const s = v.noise.next(color, v.noSpeed);
        if (routeN && v.fOn) { fl += s * v.noGl; fr += s * v.noGr; } else { bl += s * v.noGl; br += s * v.noGr; }
      }
      if (v.fOn) {
        v.filter.process(fl, fr);
        bl += (fl + (v.filter.out0 - fl) * v.fMix) * v.fPl; br += (fr + (v.filter.out1 - fr) * v.fMix) * v.fPr;
      }
      const e = amp.next(1);
      const j = off + i;
      mainL[j] = mainL[j]! + bl * e; mainR[j] = mainR[j]! + br * e;
      if (dl !== 0 || dr !== 0) { dirL[j] = dirL[j]! + dl * e; dirR[j] = dirR[j]! + dr * e; }
      if (!amp.active) { v.filter.reset(); v.note = -1; return; }
    }
  };

  const setFx = (): void => {
    const m = gmod;
    fx.bpm = bpm;
    fx.hydet = P[I.hydet!]! / 100; fx.hyrate = P[I.hyrate!]!; fx.hymix = eff(I.hymix!, m, 32) / 100;
    fx.dimode = Math.round(P[I.dimode!]!); fx.didrive = eff(I.didrive!, m, 33) / 100; fx.dimix = eff(I.dimix!, m, 34) / 100;
    fx.flrate = P[I.flrate!]!; fx.flfb = P[I.flfb!]! / 100; fx.flmix = eff(I.flmix!, m, 35) / 100;
    fx.phrate = P[I.phrate!]!; fx.phfreq = eff(I.phfreq!, m, 36); fx.phfb = P[I.phfb!]! / 100; fx.phmix = P[I.phmix!]! / 100;
    fx.chrate = P[I.chrate!]!; fx.chdepth = P[I.chdepth!]! / 100; fx.chmix = eff(I.chmix!, m, 37) / 100;
    fx.dlbeats = DIV_BEATS[Math.round(P[I.dltime!]!) + DL_OFFSET]!; fx.dlfb = eff(I.dlfb!, m, 38) / 100; fx.dlping = Math.round(P[I.dlmode!]!); fx.dlmix = eff(I.dlmix!, m, 39) / 100;
    fx.cothresh = P[I.cothresh!]!; fx.coratio = P[I.coratio!]!; fx.comulti = Math.round(P[I.comode!]!); fx.comix = P[I.comix!]! / 100;
    fx.eqlow = P[I.eqlow!]!; fx.eqmid = P[I.eqmid!]!; fx.eqhigh = P[I.eqhigh!]!;
    fx.xftype = Math.round(P[I.xftype!]!); fx.xfcut = eff(I.xfcut!, m, 40); fx.xfres = P[I.xfres!]! / 100; fx.xfmix = P[I.xfmix!]! / 100;
    fx.rvsize = eff(I.rvsize!, m, 41) / 100; fx.rvdamp = P[I.rvdamp!]! / 100; fx.rvwidth = P[I.rvwidth!]! / 100; fx.rvmix = eff(I.rvmix!, m, 42) / 100;
  };

  const trigger = (v: Voice, note: number, vel: number, retrigger: boolean): void => {
    const porta = P[I.porta!]!;
    const from = porta > 2 && lastNote >= 0 ? (v.active() ? v.cur : lastNote) : note;
    v.note = note; v.target = note; v.cur = from;
    v.step = (note - from) / Math.max(1, (porta / 1000) * sr / CTL);
    lastNote = note;
    latest = v;
    if (!retrigger) return;
    v.vel = vel; v.age = ++clock;
    v.rand1 = noise.next() * 0.5 + 0.5; v.rand2 = noise.next() * 0.5 + 0.5;
    const fresh = !v.active();
    for (const e of v.env) e.gate(true);
    for (let l = 0; l < 4; l++) {
      const mode = Math.round(P[I[`l${l + 1}mode`]!]!);
      const ph0 = P[I[`l${l + 1}phase`]!]! / 360;
      // OFF (free): one running cycle that every note joins, on the device's own clock.
      const hz = lfoHz(l, v.mod);
      v.lfo[l]!.start(mode === 2 ? ph0 + (freeFrame / sr) * hz : ph0);
    }
    for (let k = 0; k < 2; k++) {
      const c = OSC[k]!; const o = v.o[k]!;
      const rnd = P[c.rand]! / 100;
      for (let u = 0; u < MAX_UNISON; u++) { o.rnd[u] = noise.next(); o.ph[u] = frac(rnd * (noise.next() * 0.5 + 0.5)); }
    }
    if (fresh) { v.filter.reset(); v.noise.reset(); v.subPh = 0; }
    v.ctl = -1; tick(v);
  };

  const pool = (): Voice[] => voices.slice(0, Math.max(1, Math.round(P[I.poly!]!)));

  // Apply every param once (the core does too, but derived state needs a first build).
  const onParam = (i: number, x: number): void => {
    P[i] = x; U[i] = toUnit(i, x);
    const id = params[i]!.id;
    if (id === 'atable' || id === 'btable') tables[id === 'atable' ? 0 : 1] = table(clamp(Math.round(x), 0, TABLE_COUNT - 1));
    else if (/^x\d+/.test(id)) rebuildMatrix();
    else if (/^fx\d+$/.test(id) || (FX_ON as readonly string[]).includes(id)) rebuildOrder();
    else if (/^e[123]/.test(id)) envParams(Number(id[1]) - 1);
    else if (/^l[1-4]n\d$/.test(id)) nodes[Number(id[1]) - 1]![Number(id[3])] = x / 100;
    else if (id === 'master') masterTarget = x / 100;
    else if (id === 'poly' || id === 'vmode') { for (const v of voices.slice(Math.round(P[I.poly!]!))) { v.env[0]!.kill(); v.note = -1; } stack.length = 0; }
  };
  for (let i = 0; i < params.length; i++) onParam(i, P[i]!);
  rebuildMatrix(); rebuildOrder(); setFx();
  prebuild();

  return {
    noteOn(note, vel) {
      if (!(vel > 0)) return;
      const mode = Math.round(P[I.vmode!]!);
      if (mode === 0) {
        const vs = pool();
        const v = vs.find((x) => x.note === note && x.active()) ?? vs.find((x) => !x.active()) ?? vs.reduce((a, b) => (a.age < b.age ? a : b));
        trigger(v, note, clamp(vel, 0, 1), true);
      } else {
        const v = voices[0]!;
        const held = stack.length > 0 && v.active();
        const i = stack.indexOf(note); if (i >= 0) stack.splice(i, 1);
        stack.push(note);
        trigger(v, note, clamp(vel, 0, 1), !(mode === 2 && held));
      }
    },
    noteOff(note) {
      const mode = Math.round(P[I.vmode!]!);
      if (mode === 0) { for (const v of voices) if (v.note === note && v.active()) for (const e of v.env) e.gate(false); return; }
      const i = stack.indexOf(note); if (i >= 0) stack.splice(i, 1);
      const v = voices[0]!;
      if (v.note !== note) return;
      if (stack.length > 0) trigger(v, stack[stack.length - 1]!, v.vel, false);
      else for (const e of v.env) e.gate(false);
    },
    panic() {
      for (const v of voices) { for (const e of v.env) e.kill(); v.filter.reset(); v.note = -1; }
      stack.length = 0; rack.reset(); fxAwake = false; quiet = 0; latest = null; freeFrame = 0;
    },
    param(id, x) { const i = PARAM_INDEX.get(id); if (i !== undefined) onParam(i, x); },
    render(out, off, frames, ctx) {
      bpm = ctx.bpm; freeFrame += frames;
      let anyVoice = false;
      for (const v of voices) if (v.active()) { anyVoice = true; break; }
      if (anyVoice) fxAwake = anyFx;
      if (!anyVoice && !fxAwake) { live.voices = 0; live.held.length = 0; return; }
      if (frames > MAXF) return;
      mainL.fill(0, 0, frames); mainR.fill(0, 0, frames); dirL.fill(0, 0, frames); dirR.fill(0, 0, frames);
      for (let c = 0; c < frames; c += CTL) {
        const n = Math.min(CTL, frames - c);
        for (const v of voices) {
          if (!v.active()) continue;
          // Ticks land every CTL samples of the voice's own life, wherever the block splits.
          let done = 0;
          while (done < n) {
            if (v.ctl <= 0) tick(v);
            const k = Math.min(n - done, v.ctl);
            renderVoice(v, c + done, k);
            v.ctl -= k; done += k;
            if (!v.active()) break;
          }
        }
        applyMatrix(gsrc, gmod);
        masterTarget = eff(I.master!, gmod, D.master) / 100;
        if (anyFx) { setFx(); rack.process(mainL, mainR, c, n, fx); }
      }
      // Master, then a soft ceiling so a stack of voices can't pass full scale.
      let m = master; const dm = (masterTarget - master) / frames;
      let count = 0;
      for (let i = 0; i < frames; i++) {
        m += dm;
        let l = (mainL[i]! + dirL[i]!) * m; let r = (mainR[i]! + dirR[i]!) * m;
        l = l > 0.9 ? 0.9 + 0.1 * Math.tanh((l - 0.9) * 10) : l < -0.9 ? -0.9 - 0.1 * Math.tanh((-l - 0.9) * 10) : l;
        r = r > 0.9 ? 0.9 + 0.1 * Math.tanh((r - 0.9) * 10) : r < -0.9 ? -0.9 - 0.1 * Math.tanh((-r - 0.9) * 10) : r;
        const j = (off + i) * 2; out[j] = l; out[j + 1] = r;
      }
      master = masterTarget;
      if (!anyVoice) {
        let pk = 0; for (let i = off * 2, n = (off + frames) * 2; i < n; i++) { const a = Math.abs(out[i]!); if (a > pk) pk = a; }
        quiet = pk < 1e-6 ? quiet + frames : 0;
        if (quiet > sr * 0.5) { fxAwake = false; quiet = 0; }
      } else quiet = 0;
      if (latest) {
        for (let l = 0; l < 4; l++) { live.lfo[l] = latest.lfo[l]!.out; live.lfoPhase[l] = latest.lfo[l]!.phase; }
        for (let e = 0; e < 3; e++) live.env[e] = latest.env[e]!.value;
      }
      live.held.length = 0;
      for (const v of voices) if (v.active()) { count++; if (v.env[0]!.stage !== 5 && v.note >= 0) live.held.push(v.note); }
      live.voices = count;
    },
  };
}

export const definition: DeviceDefinition = {
  name: 'prism',
  role: 'instrument',
  color: '#B46CFF',
  surface: { w: 1040, h: 660 },
  params,
  pages,
  // The surface's list starts with its own INIT; the shell has one already.
  presets: PRESETS.filter((p) => p.name !== 'INIT'),
  create,
};

export { FX, DEST_PARAM, DEST_VOICE };
