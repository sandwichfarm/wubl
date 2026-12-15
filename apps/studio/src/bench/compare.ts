// compare_modules: render the same material through two modules (two versions, a draft and the installed one, or two
// different modules), match their loudness, and say how they differ: the level offset that was taken out, the
// tone by band, the width, the dynamics, and what is left when one is subtracted from the other (a null test).
// Loudness matching matters: louder reads as better, so an A/B that isn't matched says nothing. Matching is by
// integrated loudness (LUFS) after a 20 Hz high-pass, so DC offsets are reported but never matched.

import type { DeviceEvent } from '@wubl/protocol';
import { noise, play, sine, SR, type Opener } from './driver.ts';
import { amplitudeSpectrum, dbOf, mono, peakOf, r1, r2, rmsOf } from './measure.ts';
import { loudness } from '../analysis/audio.ts';

export interface CompareOptions {
  /** Instruments: notes to play (default a C minor chord over a bass note, then a run). */
  readonly notes?: readonly number[];
  /** Effects: what goes in (default a drum-like mix of pulses, a bass sine and noise). */
  readonly input?: 'mix' | 'noise' | 'sine';
  readonly seconds?: number;
  readonly paramsA?: Readonly<Record<string, number>>;
  readonly paramsB?: Readonly<Record<string, number>>;
}

export const BANDS: readonly { readonly name: string; readonly lo: number; readonly hi: number }[] = [
  { name: 'sub', lo: 20, hi: 60 }, { name: 'low', lo: 60, hi: 250 }, { name: 'low-mid', lo: 250, hi: 800 }, { name: 'mid', lo: 800, hi: 2500 },
  { name: 'high-mid', lo: 2500, hi: 6000 }, { name: 'high', lo: 6000, hi: 12000 }, { name: 'air', lo: 12000, hi: 20000 },
];

export interface Side { readonly name: string; readonly lufs: number | null; readonly dc: number; readonly rms_dbfs: number; readonly peak_dbfs: number; readonly crest_db: number; readonly width: number; readonly bands_db: readonly number[] }
export interface Comparison {
  readonly scenario: string;
  readonly a: Side;
  readonly b: Side;
  /** Gain applied to B so it matches A's integrated loudness (RMS when too short to gate), dB. */
  readonly matched_gain_db: number;
  /** After matching, B minus A per band (dB). */
  readonly tone_db: readonly { readonly band: string; readonly db: number }[];
  /** Level of B − A after matching, relative to A (dB). Below −40 = the same sound; above −20 = clearly different. */
  readonly null_db: number;
  readonly crest_change_db: number;
  readonly width_change: number;
  readonly verdict: string;
  /** Loudness-matched audio, A then B, for listening. */
  readonly audio: { readonly a: Float32Array; readonly b: Float32Array };
}

const S = (s: number) => Math.round(s * SR);

/** The default material: for instruments a chord and a run; for effects a beat-like mix. */
function material(role: 'instrument' | 'effect', o: CompareOptions): { frames: number; events: DeviceEvent[]; input?: Float32Array; scenario: string } {
  const m = content(role, o);
  // 100 ms of nothing first, so both modules' param smoothing settles before the material starts.
  const lead = S(0.1);
  const input = m.input ? new Float32Array((m.frames + lead) * 2) : undefined;
  if (input && m.input) input.set(m.input, lead * 2);
  return { frames: m.frames + lead, events: m.events.map((e) => ({ ...e, t: e.t + lead })), ...(input ? { input } : {}), scenario: m.scenario };
}

function content(role: 'instrument' | 'effect', o: CompareOptions): { frames: number; events: DeviceEvent[]; input?: Float32Array; scenario: string } {
  const frames = S(o.seconds ?? 3);
  if (role === 'instrument') {
    const ev: DeviceEvent[] = [];
    if (o.notes?.length) {
      for (const n of o.notes) ev.push({ t: 0, kind: 'on', note: n, vel: 0.8 }, { t: Math.round(frames * 0.6), kind: 'off', note: n });
      return { frames, events: ev, scenario: `notes ${o.notes.join(' ')} held for ${r2((frames * 0.6) / SR)} s` };
    }
    for (const n of [36, 60, 63, 67]) ev.push({ t: 0, kind: 'on', note: n, vel: 0.8 }, { t: S(1), kind: 'off', note: n });
    [60, 62, 63, 65, 67, 70, 72, 75].forEach((n, i) => ev.push({ t: S(1.2 + i * 0.15), kind: 'on', note: n, vel: 0.5 + (i % 3) * 0.2 }, { t: S(1.2 + i * 0.15 + 0.12), kind: 'off', note: n }));
    ev.sort((x, y) => x.t - y.t);
    return { frames, events: ev, scenario: 'a C minor chord over C2 for 1 s, then an eight-note run' };
  }
  const kind = o.input ?? 'mix';
  if (kind === 'noise') return { frames, events: [], input: noise(frames, 0.35), scenario: 'pink-ish noise at −9 dBFS' };
  if (kind === 'sine') return { frames, events: [], input: sine(frames, 220, 0.5), scenario: 'a 220 Hz sine at −6 dBFS' };
  // Kick-like pulses every half second, a 55 Hz bass, hat-like noise bursts.
  const x = new Float32Array(frames * 2), hat = noise(frames, 0.25);
  for (let i = 0; i < frames; i++) {
    const tb = (i % S(0.5)) / SR, th = (i % S(0.25)) / SR;
    const kick = Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-tb * 30)) * tb) * Math.exp(-tb * 9) * 0.7;
    const bass = 0.2 * Math.sin((2 * Math.PI * 55 * i) / SR);
    const h = Math.exp(-th * 60);
    x[i * 2] = kick + bass + hat[i * 2]! * h; x[i * 2 + 1] = kick + bass + hat[i * 2 + 1]! * h * 0.8;
  }
  return { frames, events: [], input: x, scenario: 'a beat: kick pulses every 0.5 s, a 55 Hz bass and hat-like noise' };
}

/**
 * A copy high-passed at 20 Hz (2nd-order Butterworth, per channel): DC and the sub-audible offsets that move with a
 * note's envelope are reported, never matched or compared as if they were sound. `dc` is the larger channel mean.
 */
function centred(pcm: Float32Array): { pcm: Float32Array; dc: number } {
  const out = new Float32Array(pcm.length), n = pcm.length >> 1;
  const w = (2 * Math.PI * 20) / SR, cw = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
  const b0 = (1 + cw) / 2 / a0, b1 = -(1 + cw) / a0, b2 = b0, a1 = (-2 * cw) / a0, a2 = (1 - al) / a0;
  let worst = 0;
  for (let c = 0; c < 2; c++) {
    let m = 0; for (let i = c; i < pcm.length; i += 2) m += pcm[i]!;
    worst = Math.max(worst, Math.abs(m / Math.max(1, n)));
    let z1 = 0, z2 = 0;
    for (let i = c; i < pcm.length; i += 2) { const x = pcm[i]!, y = b0 * x + z1; z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; out[i] = y; }
  }
  return { pcm: out, dc: worst };
}

function side(name: string, pcm: Float32Array, dc: number): Side {
  const x = mono(pcm);
  const rms = rmsOf(x), peak = peakOf(pcm);
  let m = 0, s = 0;
  for (let i = 0; i < pcm.length; i += 2) { const l = pcm[i]!, r = pcm[i + 1]!; m += (l + r) ** 2; s += (l - r) ** 2; }
  const L = loudness(pcm, SR).integrated_lufs;
  return { name, lufs: L === null ? null : r1(L), dc: r2(dc), rms_dbfs: r1(dbOf(rms)), peak_dbfs: r1(dbOf(peak)), crest_db: r1(dbOf(peak) - dbOf(rms)), width: r2(m > 0 ? Math.sqrt(s / m) : 0), bands_db: bandsOf(x) };
}

/** Average band levels (dB) over the render, 8192-point frames hopping by half. */
export function bandsOf(x: Float64Array): number[] {
  const N = 8192, acc = new Float64Array(N / 2);
  let frames = 0;
  for (let at = 0; at + N <= x.length; at += N / 2, frames++) { const sp = amplitudeSpectrum(x, at, N); for (let k = 0; k < acc.length; k++) acc[k]! += sp[k]! * sp[k]!; }
  return BANDS.map((b) => {
    const k0 = Math.max(1, Math.floor((b.lo * N) / SR)), k1 = Math.min(acc.length - 1, Math.ceil((b.hi * N) / SR));
    let p = 0; for (let k = k0; k <= k1; k++) p += acc[k]!;
    return r1(10 * Math.log10(p / Math.max(1, frames) + 1e-30));
  });
}

export async function compareModules(openA: Opener, openB: Opener, names: [string, string], o: CompareOptions = {}): Promise<Comparison> {
  const da = await openA();
  let db;
  try { db = await openB(); } catch (e) { da.close(); throw e; }
  try {
    if (da.hello.role !== db.hello.role) throw new Error(`${names[0]} is ${da.hello.role === 'effect' ? 'an effect' : 'an instrument'} and ${names[1]} is not: compare like with like`);
    const m = material(da.hello.role, o);
    const ra = await play(da, { frames: m.frames, events: m.events, ...(m.input ? { input: m.input } : {}), params: { ...o.paramsA } });
    const rb = await play(db, { frames: m.frames, events: m.events, ...(m.input ? { input: m.input } : {}), params: { ...o.paramsB } });
    const ca = centred(ra.pcm), cb = centred(rb.pcm);
    const a = side(names[0], ca.pcm, ca.dc), b0 = side(names[1], cb.pcm, cb.dc);
    if (a.rms_dbfs <= -150 || b0.rms_dbfs <= -150) throw new Error(`${a.rms_dbfs <= -150 ? names[0] : names[1]} was silent for ${m.scenario}: nothing to compare`);
    // Match by integrated loudness (K-weighted, gated), falling back to RMS for material too short to gate. DC is out.
    const la = loudness(ca.pcm, SR).integrated_lufs, lb = loudness(cb.pcm, SR).integrated_lufs;
    const gainDb = la !== null && lb !== null ? la - lb : dbOf(rmsOf(mono(ca.pcm)) / rmsOf(mono(cb.pcm))), g = 10 ** (gainDb / 20);
    const bm = cb.pcm.map((v) => v * g);
    const b = side(names[1], bm, cb.dc * g);
    const ref = ca.pcm;
    let d = 0; for (let i = 0; i < bm.length; i++) d += (bm[i]! - ref[i]!) ** 2;
    const nullDb = r1(dbOf(Math.sqrt(d / (bm.length / 2))) - a.rms_dbfs);
    const tone = BANDS.map((band, i) => ({ band: band.name, db: r1(b.bands_db[i]! - a.bands_db[i]!) })).filter((t, i) => a.bands_db[i]! > -100 || b.bands_db[i]! > -100);
    const big = tone.filter((t) => Math.abs(t.db) >= 1.5).sort((x, y) => Math.abs(y.db) - Math.abs(x.db));
    const crest = r1(b.crest_db - a.crest_db), width = r2(b.width - a.width);
    const parts: string[] = [];
    if (nullDb < -40) parts.push('the two are practically identical once matched (null below −40 dB)');
    else {
      if (big.length) parts.push(`${names[1]} is ${big.slice(0, 3).map((t) => `${t.db > 0 ? '+' : ''}${t.db} dB in the ${t.band}`).join(', ')} against ${names[0]}`);
      else parts.push('the tone is within 1.5 dB in every band');
      if (Math.abs(crest) >= 1) parts.push(`${crest < 0 ? 'denser' : 'punchier'} (crest ${crest > 0 ? '+' : ''}${crest} dB)`);
      if (Math.abs(width) >= 0.05) parts.push(`${width > 0 ? 'wider' : 'narrower'} (side/mid ${width > 0 ? '+' : ''}${width})`);
    }
    if (Math.abs(a.dc - cb.dc) >= 0.01) parts.push(`DC offset ${r2(ca.dc)} → ${r2(cb.dc)} (taken out before matching)`);
    return {
      scenario: m.scenario, a, b, matched_gain_db: r1(gainDb), tone_db: tone, null_db: nullDb, crest_change_db: crest, width_change: width,
      verdict: `${Math.abs(gainDb) >= 0.5 ? `${names[1]} was ${r1(Math.abs(gainDb))} dB ${gainDb < 0 ? 'louder' : 'quieter'}; matched, ` : 'matched, '}${parts.join('; ')}`,
      audio: { a: ca.pcm, b: bm },
    };
  } finally { da.close(); db.close(); }
}
