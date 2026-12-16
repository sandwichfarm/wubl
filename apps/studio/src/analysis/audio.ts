// Audio analyses that give agents "ears": loudness, stereo image, spectrum,
// masking, onsets and groove, pitch and key. Input is interleaved stereo
// float PCM (L R L R…) unless a function says mono. Every number returned is
// finite (no NaN, no ±Infinity), so results serialise cleanly to JSON.

import { biquad, channel, DB_FLOOR, fft, hann, kWeighting, powDb, powerSpectrum, round, toMono } from './dsp.ts';

/** Frequency bands used for band shares and masking. */
export const BANDS: readonly { name: string; lo: number; hi: number }[] = [
  { name: 'sub', lo: 20, hi: 60 },
  { name: 'bass', lo: 60, hi: 250 },
  { name: 'low_mid', lo: 250, hi: 500 },
  { name: 'mid', lo: 500, hi: 2000 },
  { name: 'high_mid', lo: 2000, hi: 4000 },
  { name: 'presence', lo: 4000, hi: 6000 },
  { name: 'air', lo: 6000, hi: 20000 },
];

const FFT_N = 16384;
const LO_HZ = 20, HI_HZ = 20000;

const db20 = (a: number): number => powDb(a * a);
/** Largest value (−Infinity when empty), without spreading huge arrays into Math.max. */
function maxOf(xs: ArrayLike<number>): number {
  let m = -Infinity;
  for (let i = 0; i < xs.length; i++) if (xs[i]! > m) m = xs[i]!;
  return m;
}
const nullIfFloor = (db: number): number | null => (db <= DB_FLOOR ? null : db);

// ---------------------------------------------------------------- loudness

export interface Loudness {
  readonly integrated_lufs: number | null;
  readonly short_term_max_lufs: number | null;
  readonly momentary_max_lufs: number | null;
  readonly range_lu: number | null;
  readonly true_peak_dbtp: number | null;
  readonly sample_peak_dbfs: number | null;
  readonly rms_dbfs: number | null;
  readonly crest_db: number | null;
}

/** Both channels K-weighted (BS.1770 pre-filter). */
function kWeighted(pcm: Float32Array, sr: number): [Float64Array, Float64Array] {
  const [shelf, hpf] = kWeighting(sr);
  return [biquad(biquad(channel(pcm, 0), shelf), hpf), biquad(biquad(channel(pcm, 1), shelf), hpf)];
}

const lufsOf = (ms: number): number => -0.691 + 10 * Math.log10(ms);

/** Summed channel energy of K-weighted audio in 100 ms steps. */
function subBlocks(l: Float64Array, r: Float64Array, step: number): Float64Array {
  const out = new Float64Array(Math.floor(l.length / step));
  for (let j = 0; j < out.length; j++) {
    let e = 0;
    for (let i = j * step, end = i + step; i < end; i++) e += l[i]! * l[i]! + r[i]! * r[i]!;
    out[j] = e;
  }
  return out;
}

/** Mean-square power of every window of `n` sub-blocks, sliding one sub-block at a time. */
function windows(sub: Float64Array, n: number, step: number): number[] {
  const out: number[] = [];
  if (sub.length < n) return out;
  let e = 0;
  for (let j = 0; j < n; j++) e += sub[j]!;
  out.push(e / (n * step));
  for (let j = n; j < sub.length; j++) {
    e += sub[j]! - sub[j - n]!;
    out.push(Math.max(0, e) / (n * step));
  }
  return out;
}

/** Mean power of blocks above an absolute gate, then above a relative gate below that mean. */
function gated(powers: readonly number[], relLu: number): number[] {
  const abs = powers.filter((p) => p > 0 && lufsOf(p) > -70);
  if (abs.length === 0) return [];
  const rel = lufsOf(abs.reduce((s, p) => s + p, 0) / abs.length) - relLu;
  return abs.filter((p) => lufsOf(p) > rel);
}

function percentile(sorted: readonly number[], q: number): number {
  const x = q * (sorted.length - 1);
  const i = Math.floor(x);
  return sorted[i]! + (sorted[Math.min(i + 1, sorted.length - 1)]! - sorted[i]!) * (x - i);
}

const TP_HALF = 8;
/** Polyphase Kaiser-windowed sinc for 4× true-peak oversampling (phases 1–3; phase 0 is the sample). */
const TP_PHASES: readonly Float64Array[] = [1, 2, 3].map((p) => {
  const i0 = (x: number): number => {
    let s = 1, t = 1;
    for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; }
    return s;
  };
  const beta = 6;
  const h = new Float64Array(2 * TP_HALF);
  for (let j = 0; j < h.length; j++) {
    const d = p / 4 - (j - TP_HALF + 1);
    const sinc = Math.sin(Math.PI * d) / (Math.PI * d);
    const u = d / TP_HALF;
    h[j] = sinc * (i0(beta * Math.sqrt(Math.max(0, 1 - u * u))) / i0(beta));
  }
  const sum = h.reduce((s, v) => s + v, 0);
  return h.map((v) => v / sum);
});

/**
 * Highest absolute value of a 4× oversampled channel (16-tap phases, Kaiser
 * β 6: within 0.05 dB up to 18 kHz at 48 kHz). Interpolation is skipped
 * between samples whose neighbourhood is more than 12 dB below the running
 * peak: an inter-sample peak cannot plausibly overshoot by that much.
 */
function truePeak(x: Float64Array, samplePeak: number): number {
  let tp = samplePeak;
  // Only where the whole kernel is inside the buffer: past the ends it would
  // reconstruct the ringing of a hard cut, not the audio.
  for (let i = TP_HALF - 1; i + TP_HALF < x.length; i++) {
    if (Math.max(Math.abs(x[i]!), Math.abs(x[i + 1]!)) < tp * 0.25) continue;
    for (const h of TP_PHASES) {
      let y = 0;
      for (let j = 0, k = i - TP_HALF + 1; j < h.length; j++, k++) y += h[j]! * x[k]!;
      if (Math.abs(y) > tp) tp = Math.abs(y);
    }
  }
  return tp;
}

/** 400 ms and 3 s block powers and the unrounded gated integrated loudness. */
function blocks(pcm: Float32Array, sr: number): { momentary: number[]; shortTerm: number[]; integrated: number | null } {
  const step = Math.max(1, Math.round(sr / 10));
  const [kl, kr] = kWeighted(pcm, sr);
  const sub = subBlocks(kl, kr, step);
  const momentary = windows(sub, 4, step);
  const integ = gated(momentary, 10);
  const integrated = integ.length ? lufsOf(integ.reduce((s, p) => s + p, 0) / integ.length) : null;
  return { momentary, shortTerm: windows(sub, 30, step), integrated };
}

/**
 * ITU-R BS.1770-4 / EBU R128 loudness of interleaved stereo. Integrated uses
 * 400 ms blocks at 75% overlap with −70 LUFS absolute and −10 LU relative
 * gates; short-term is 3 s; range follows EBU Tech 3342 (10th–95th
 * percentile of gated short-term values, −20 LU relative gate). True peak is
 * measured with 4× oversampling. RMS is the mean square of both channels, so
 * a 0 dBFS sine reads −3.0 dBFS. Values are rounded to 0.1; null means
 * silence, or audio shorter than the window a measure needs (400 ms, 3 s).
 */
export function loudness(pcm: Float32Array, sr: number): Loudness {
  const frames = pcm.length >> 1;
  let peak = 0, sq = 0;
  for (let i = 0; i < frames * 2; i++) {
    const v = pcm[i]!;
    sq += v * v;
    if (Math.abs(v) > peak) peak = Math.abs(v);
  }
  const { momentary, shortTerm, integrated } = blocks(pcm, sr);
  const maxLufs = (ps: readonly number[]): number | null => {
    const m = Math.max(0, maxOf(ps));
    return m > 0 && lufsOf(m) > -70 ? round(lufsOf(m)) : null;
  };
  const st = gated(shortTerm, 20).map(lufsOf).sort((a, b) => a - b);
  const range = st.length >= 2 ? percentile(st, 0.95) - percentile(st, 0.1) : null;
  let tp = 0;
  if (peak > 0) {
    tp = Math.max(truePeak(channel(pcm, 0), peak), truePeak(channel(pcm, 1), peak));
  }
  const rms = frames ? db20(Math.sqrt(sq / (frames * 2))) : DB_FLOOR;
  const pk = db20(peak);
  return {
    integrated_lufs: integrated === null ? null : round(integrated),
    short_term_max_lufs: maxLufs(shortTerm),
    momentary_max_lufs: maxLufs(momentary),
    range_lu: range === null ? null : round(range),
    true_peak_dbtp: peak > 0 ? round(db20(tp)) : null,
    sample_peak_dbfs: peak > 0 ? round(pk) : null,
    rms_dbfs: peak > 0 ? round(rms) : null,
    crest_db: peak > 0 && rms > DB_FLOOR ? round(pk - rms) : null,
  };
}

// ---------------------------------------------------------------- stereo

export interface Stereo {
  readonly correlation: number | null;
  readonly width: number | null;
  readonly mono_loss_db: number | null;
  readonly balance_db: number | null;
}

const WIDTH_CAP = 99;

/**
 * Stereo image. correlation is −1..1 (null if a side is silent); width is side
 * energy over mid energy (0 mono, 1 equal, capped at 99); mono_loss_db is the
 * level of (L+R)/2 against the average channel level (0 for mono, about −3
 * for uncorrelated, down to −120 when L and R cancel); balance_db is L over R
 * (positive = left louder, ±120 when one side is silent).
 */
export function stereo(pcm: Float32Array): Stereo {
  let ll = 0, rr = 0, lr = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) {
    const l = pcm[i]!, r = pcm[i + 1]!;
    ll += l * l; rr += r * r; lr += l * r;
  }
  if (ll + rr === 0) return { correlation: null, width: null, mono_loss_db: null, balance_db: null };
  const mid = (ll + rr + 2 * lr) / 4, side = Math.max(0, (ll + rr - 2 * lr) / 4);
  const corr = ll > 0 && rr > 0 ? Math.max(-1, Math.min(1, lr / Math.sqrt(ll * rr))) : null;
  const width = mid > 0 ? Math.min(WIDTH_CAP, side / mid) : WIDTH_CAP;
  const bal = ll === 0 ? -120 : rr === 0 ? 120 : Math.max(-120, Math.min(120, 10 * Math.log10(ll / rr)));
  return {
    correlation: corr === null ? null : round(corr, 0.01),
    width: round(width, 0.01),
    mono_loss_db: round(powDb(mid / ((ll + rr) / 2))),
    balance_db: round(bal),
  };
}

// ---------------------------------------------------------------- stereo by band and by track

export interface BandStereo {
  readonly band: string;
  readonly lo: number;
  readonly hi: number;
  /** Side over mid energy in this band (0 mono). */
  readonly width: number | null;
  /** L/R correlation in this band, −1..1. */
  readonly correlation: number | null;
  /** Level of the mono fold-down against the average channel, in this band (0 mono, about −3 uncorrelated, very negative: cancels). */
  readonly mono_loss_db: number | null;
  /** This band's share of the mix energy (dB): how much it weighs in the full-band width. */
  readonly share_db: number | null;
}

const ST_N = 4096;

/**
 * The stereo image per frequency band, from the averaged cross-spectrum of L and R (4096-point Hann, 50 % overlap).
 * Full-band width is an energy ratio, so it is dominated by the loudest bands (usually a mono kick and bass): this
 * shows the width each band actually has and how much each band weighs.
 */
export function stereoBands(pcm: Float32Array, sr: number): BandStereo[] {
  const frames = pcm.length >> 1;
  const ll = new Float64Array((ST_N >> 1) + 1), rr = new Float64Array(ll.length), lr = new Float64Array(ll.length);
  const w = hann(ST_N);
  const lre = new Float64Array(ST_N), lim = new Float64Array(ST_N), rre = new Float64Array(ST_N), rim = new Float64Array(ST_N);
  for (let s = 0; s + ST_N <= Math.max(frames, ST_N); s += ST_N >> 1) {
    lre.fill(0); lim.fill(0); rre.fill(0); rim.fill(0);
    for (let i = 0; i < ST_N && s + i < frames; i++) { lre[i] = pcm[(s + i) * 2]! * w[i]!; rre[i] = pcm[(s + i) * 2 + 1]! * w[i]!; }
    fft(lre, lim); fft(rre, rim);
    for (let k = 0; k <= ST_N >> 1; k++) {
      ll[k] = ll[k]! + lre[k]! * lre[k]! + lim[k]! * lim[k]!;
      rr[k] = rr[k]! + rre[k]! * rre[k]! + rim[k]! * rim[k]!;
      lr[k] = lr[k]! + lre[k]! * rre[k]! + lim[k]! * rim[k]!;
    }
    if (frames < ST_N) break;
  }
  const bin = sr / ST_N;
  const sum = (a: Float64Array, lo: number, hi: number) => { let t = 0; for (let k = 1; k < a.length; k++) { const f = k * bin; if (f >= lo && f < hi) t += a[k]!; } return t; };
  const total = sum(ll, LO_HZ, HI_HZ) + sum(rr, LO_HZ, HI_HZ);
  return BANDS.map((b) => {
    const L = sum(ll, b.lo, b.hi), R = sum(rr, b.lo, b.hi), X = sum(lr, b.lo, b.hi);
    if (L + R <= 1e-12) return { band: b.name, lo: b.lo, hi: b.hi, width: null, correlation: null, mono_loss_db: null, share_db: null };
    const mid = (L + R + 2 * X) / 4, side = Math.max(0, (L + R - 2 * X) / 4);
    return {
      band: b.name, lo: b.lo, hi: b.hi,
      width: round(mid > 0 ? Math.min(WIDTH_CAP, side / mid) : WIDTH_CAP, 0.01),
      correlation: L > 0 && R > 0 ? round(Math.max(-1, Math.min(1, X / Math.sqrt(L * R))), 0.01) : null,
      mono_loss_db: round(powDb(mid / ((L + R) / 2))),
      share_db: total > 0 ? round(powDb((L + R) / total)) : null,
    };
  });
}

export interface StemImage {
  readonly name: string;
  readonly width: number | null;
  readonly balance_db: number | null;
  /** Share of all the tracks' side (stereo) energy that comes from this track, 0..1. */
  readonly side_share: number;
  /** Share of all the tracks' mid (centre) energy that comes from this track, 0..1. */
  readonly mid_share: number;
}

/**
 * Who makes the stereo image: each stem's own width and its share of the side and mid energy summed over the
 * stems. Moving a pan on a track with a small mid share barely moves the full-band width when other tracks own
 * the centre, and this says so.
 */
export function stereoByStem(stems: readonly { name: string; pcm: Float32Array }[]): StemImage[] {
  const parts = stems.map((s) => {
    let ll = 0, rr = 0, lr = 0;
    for (let i = 0; i + 1 < s.pcm.length; i += 2) { const l = s.pcm[i]!, r = s.pcm[i + 1]!; ll += l * l; rr += r * r; lr += l * r; }
    return { s, mid: (ll + rr + 2 * lr) / 4, side: Math.max(0, (ll + rr - 2 * lr) / 4), st: stereo(s.pcm) };
  });
  const M = parts.reduce((a, p) => a + p.mid, 0), S = parts.reduce((a, p) => a + p.side, 0);
  return parts.map((p) => ({ name: p.s.name, width: p.st.width, balance_db: p.st.balance_db, side_share: S > 0 ? round(p.side / S, 0.01) : 0, mid_share: M > 0 ? round(p.mid / M, 0.01) : 0 }))
    .sort((a, b) => b.side_share - a.side_share);
}

/**
 * The stereo image in words: which bands set the full-band width (by their weight), how wide each region is, who
 * makes the side energy and who holds the centre. Moving pans on tracks that hold little of the mid energy, under
 * a loud mono low end, barely moves the full-band number: this says so instead of leaving 0.01 unexplained.
 */
export function widthStory(full: number | null, bands: readonly BandStereo[], image: readonly StemImage[]): string {
  const share = (names: string[]) => bands.filter((b) => names.includes(b.band)).reduce((a, b) => a + 10 ** ((b.share_db ?? -120) / 10), 0);
  const wOf = (names: string[]) => {
    const bs = bands.filter((b) => names.includes(b.band) && b.width !== null);
    const w = bs.map((b) => 10 ** ((b.share_db ?? -120) / 10)), W = w.reduce((a, x) => a + x, 0);
    return W > 0 ? bs.reduce((a, b, i) => a + b.width! * w[i]!, 0) / W : null;
  };
  const f = (x: number | null) => (x === null ? 'n/a' : x.toFixed(2));
  const lowShare = share(['sub', 'bass']);
  const parts = [`full-band width ${f(full)}`];
  parts.push(`below 250 Hz ${f(wOf(['sub', 'bass']))} (${Math.round(lowShare * 100)} % of the energy), 250 Hz–4 kHz ${f(wOf(['low_mid', 'mid', 'high_mid']))}, above 4 kHz ${f(wOf(['presence', 'air']))}`);
  if (lowShare > 0.5) parts.push('the low end carries most of the energy, so the full-band number mostly reflects it: judge panning by the mid and high widths');
  const side = image.filter((i) => i.side_share >= 0.1).slice(0, 3), mid = [...image].sort((a, b) => b.mid_share - a.mid_share).filter((i) => i.mid_share >= 0.15).slice(0, 3);
  if (side.length) parts.push(`side energy from ${side.map((i) => `${i.name} ${Math.round(i.side_share * 100)} %`).join(', ')}`);
  if (mid.length) parts.push(`the centre held by ${mid.map((i) => `${i.name} ${Math.round(i.mid_share * 100)} %`).join(', ')}`);
  return parts.join('; ');
}

// ---------------------------------------------------------------- spectrum

export interface Spectrum {
  readonly bands: Record<string, number | null>;
  readonly centroid_hz: number | null;
  readonly rolloff_hz: number | null;
  readonly tilt_db_per_oct: number | null;
}

interface BandPower { readonly ms: Float64Array; readonly total: number }

/** Mean-square power per band (and over 20 Hz–20 kHz) from a power spectrum. */
function bandPower(p: Float64Array, sr: number, n = FFT_N): BandPower {
  const bin = sr / n, ms = new Float64Array(BANDS.length);
  const overlap = (k: number, lo: number, hi: number): number =>
    Math.max(0, Math.min(hi, (k + 0.5) * bin) - Math.max(lo, (k - 0.5) * bin)) / bin;
  let total = 0;
  for (let k = 1; k < p.length; k++) {
    const f = k * bin;
    if (f + bin < LO_HZ || f - bin > HI_HZ) continue;
    // Each bin covers ±half a bin; split it between bands by overlap so edges don't round.
    total += p[k]! * overlap(k, LO_HZ, HI_HZ);
    for (let b = 0; b < BANDS.length; b++) ms[b] = ms[b]! + p[k]! * overlap(k, BANDS[b]!.lo, BANDS[b]!.hi);
  }
  return { ms, total };
}

/** Band shares in dB relative to the total (null if no energy anywhere or in that band). */
function shares(bp: BandPower): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  BANDS.forEach((b, i) => {
    const s = bp.total > 0 ? bp.ms[i]! / bp.total : 0;
    out[b.name] = s > 0 ? round(powDb(s)) : null;
  });
  return out;
}

/** Spectrum of a mono range: the power spectrum and its band powers. */
function monoSpectrum(mono: Float32Array, sr: number, start = 0, end = mono.length): { p: Float64Array; bp: BandPower } {
  const p = powerSpectrum(mono, start, end, FFT_N);
  return { p, bp: bandPower(p, sr) };
}

/** Regression slope of third-octave mean power (dB) against octaves, 50 Hz–16 kHz. White noise reads 0, pink −3. */
function tilt(p: Float64Array, sr: number): number | null {
  const bin = sr / FFT_N, xs: number[] = [], ys: number[] = [];
  for (let i = -13; i <= 12; i++) {
    const fc = 1000 * 2 ** (i / 3), lo = fc * 2 ** (-1 / 6), hi = fc * 2 ** (1 / 6);
    if (hi > sr / 2) break;
    let s = 0, c = 0;
    for (let k = Math.ceil(lo / bin); k * bin < hi && k < p.length; k++) { s += p[k]!; c++; }
    if (c === 0 || s <= 0) continue;
    xs.push(Math.log2(fc)); ys.push(10 * Math.log10(s / c));
  }
  if (xs.length < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i]! - my); den += (x - mx) ** 2; });
  return num / den;
}

/**
 * Averaged power spectrum (16384-point Hann, 50% overlap, so the 40 Hz-wide
 * sub band spans 14 bins) of the mono mix.
 * bands are each band's share of the 20 Hz–20 kHz energy in dB (the linear
 * shares sum to 1); centroid and 85% rolloff are in Hz; tilt is the slope of
 * power spectral density in dB per octave from 50 Hz to 16 kHz (white 0,
 * pink −3, most mixes somewhere around −4 to −6).
 */
export function spectrum(pcm: Float32Array, sr: number): Spectrum {
  const { p, bp } = monoSpectrum(toMono(pcm), sr);
  if (bp.total <= 0) {
    const bands: Record<string, number | null> = {};
    for (const b of BANDS) bands[b.name] = null;
    return { bands, centroid_hz: null, rolloff_hz: null, tilt_db_per_oct: null };
  }
  const bin = sr / FFT_N;
  let c = 0, acc = 0, roll = 0;
  for (let k = 1; k < p.length; k++) {
    const f = k * bin;
    if (f < LO_HZ || f >= HI_HZ) continue;
    c += f * p[k]!;
    acc += p[k]!;
    if (!roll && acc >= 0.85 * bp.total) roll = f;
  }
  const t = tilt(p, sr);
  return {
    bands: shares(bp),
    centroid_hz: Math.round(c / bp.total),
    rolloff_hz: Math.round(roll),
    tilt_db_per_oct: t === null ? null : round(t),
  };
}

// ---------------------------------------------------------------- segments

/** Sorted, clamped, de-duplicated bounds; the whole file when fewer than two remain. */
function cleanBounds(bounds: readonly number[], frames: number): number[] {
  const b = [...new Set(bounds.map((x) => Math.max(0, Math.min(frames, Math.round(x)))))].sort((x, y) => x - y);
  return b.length >= 2 ? b : [0, frames];
}

/**
 * Per-segment measures between consecutive frame bounds (e.g. bar lines).
 * lufs is the ungated mean K-weighted loudness of the segment (null below
 * −70); peak is the sample peak; bands are shares as in `spectrum`.
 */
export function segments(pcm: Float32Array, sr: number, bounds: readonly number[]): {
  start: number; end: number; lufs: number | null; peak_dbfs: number | null; bands: Record<string, number | null>;
}[] {
  const frames = pcm.length >> 1;
  const b = cleanBounds(bounds, frames);
  const [kl, kr] = kWeighted(pcm, sr);
  const mono = toMono(pcm);
  const out = [];
  for (let s = 0; s + 1 < b.length; s++) {
    const start = b[s]!, end = b[s + 1]!;
    let e = 0, peak = 0;
    for (let i = start; i < end; i++) {
      e += kl[i]! * kl[i]! + kr[i]! * kr[i]!;
      peak = Math.max(peak, Math.abs(pcm[i * 2]!), Math.abs(pcm[i * 2 + 1]!));
    }
    const l = end > start && e > 0 ? lufsOf(e / (end - start)) : -Infinity;
    out.push({
      start, end,
      lufs: l > -70 ? round(l) : null,
      peak_dbfs: peak > 0 ? round(db20(peak)) : null,
      bands: shares(monoSpectrum(mono, sr, start, end).bp),
    });
  }
  return out;
}

// ---------------------------------------------------------------- masking

export interface Masking {
  readonly a: string;
  readonly b: string;
  readonly band: string;
  readonly segments: number[];
  readonly severity: number;
}

/** A band counts for a stem when it holds at least this share of the stem's energy… */
const MASK_SHARE = 0.1;
/** …its level is above this floor (dBFS, sine-RMS scale)… */
const MASK_FLOOR_DB = -40;
/** …and it is within this many dB of the band's level summed over every stem (the mix in that band). */
const MASK_MIX_DB = 12;
/** Two stems clash when their band levels are within this many dB. */
const MASK_CLOSE_DB = 6;
/** sub and bass are also read in short windows (85 ms at 48 kHz) inside each segment, so a kick that coincides with a bass note is seen. */
const MASK_LOW = new Set(['sub', 'bass']);
const MASK_WIN = 4096;
/** A segment clashes in a low band when at least this many windows clash. */
const MASK_MIN_WINDOWS = 2;

/** dB level per band for each stem over [s, e), null where the stem is not active there. */
function maskLevels(monos: readonly Float32Array[], sr: number, s: number, e: number): (number | null)[][] {
  const bps = monos.map((m) => bandPower(powerSpectrum(m, s, e, FFT_N), sr));
  const mix = BANDS.map((_, k) => bps.reduce((a, bp) => a + bp.ms[k]!, 0));
  return bps.map((bp) => BANDS.map((_, k) => {
    const ms = bp.ms[k]!, db = powDb(ms);
    return bp.total > 0 && ms / bp.total >= MASK_SHARE && db >= MASK_FLOOR_DB && db >= powDb(mix[k]!) - MASK_MIX_DB ? db : null;
  }));
}

/**
 * dB level of 20–250 Hz (sub + bass together: a short window cannot split
 * them) for each stem in one short window, with the same activity rules.
 */
function maskLowLevels(monos: readonly Float32Array[], sr: number, s: number, e: number): (number | null)[] {
  const low = monos.map((m) => {
    const bp = bandPower(powerSpectrum(m, s, e, MASK_WIN), sr, MASK_WIN);
    return { ms: bp.ms[0]! + bp.ms[1]!, total: bp.total };
  });
  const mix = low.reduce((a, l) => a + l.ms, 0);
  return low.map(({ ms, total }) => {
    const db = powDb(ms);
    return total > 0 && ms / total >= MASK_SHARE && db >= MASK_FLOOR_DB && db >= powDb(mix) - MASK_MIX_DB ? db : null;
  });
}

/**
 * Where pairs of stems fight for the same band. A stem is active in a band
 * over a segment when the band is ≥10% of the stem's energy, above −40 dBFS,
 * and within 12 dB of the mix in that band (all stems summed, buses
 * included); a pair clashes when both are active and within 6 dB of each
 * other. Above 250 Hz that closeness is judged on the segment's mean
 * spectrum. In sub and bass it is judged in 85 ms windows instead (20–250 Hz
 * level, same rules) and the segment clashes when at least 2 windows do, so
 * short coincident hits (a kick on a bass note) count even when the bar
 * means are far apart. Bus stems (returns: `bus: true`) count towards the
 * mix but are never paired: a reverb return carries its sources by design.
 * severity = (share of segments that clash) × (0.5 + 0.5 × mean closeness of
 * their levels). Segment indices are 0-based. Worst 12 first.
 */
export function masking(stems: readonly { name: string; pcm: Float32Array; bus?: boolean }[], sr: number, bounds: readonly number[]): Masking[] {
  if (stems.filter((s) => !s.bus).length < 2) return [];
  const frames = Math.max(...stems.map((s) => s.pcm.length >> 1));
  const b = cleanBounds(bounds, frames);
  const nseg = b.length - 1;
  const monos = stems.map((s) => toMono(s.pcm));
  // seg[i][stem][band] = dB or null; win[i][w][stem] = 20–250 Hz dB or null.
  const seg: (number | null)[][][] = [], win: (number | null)[][][] = [];
  for (let i = 0; i < nseg; i++) {
    seg.push(maskLevels(monos, sr, b[i]!, b[i + 1]!));
    const ws: (number | null)[][] = [];
    for (let s = b[i]!; s + (MASK_WIN >> 1) <= b[i + 1]!; s += MASK_WIN >> 1) ws.push(maskLowLevels(monos, sr, s, Math.min(b[i + 1]!, s + MASK_WIN)));
    win.push(ws);
  }
  // Closeness in [0, 1] when both levels are active and within MASK_CLOSE_DB, else null.
  const near = (la: number | null | undefined, lb: number | null | undefined): number | null => {
    if (la == null || lb == null) return null;
    const d = Math.abs(la - lb);
    return d > MASK_CLOSE_DB ? null : 1 - d / MASK_CLOSE_DB;
  };
  const out: Masking[] = [];
  for (let x = 0; x < stems.length; x++) {
    if (stems[x]!.bus) continue;
    for (let y = x + 1; y < stems.length; y++) {
      if (stems[y]!.bus) continue;
      BANDS.forEach((band, k) => {
        const hits: number[] = [];
        let close = 0;
        for (let i = 0; i < nseg; i++) {
          const la = seg[i]![x]![k], lb = seg[i]![y]![k];
          if (la == null || lb == null) continue;
          if (MASK_LOW.has(band.name)) {
            const cs = win[i]!.map((w) => near(w[x], w[y])).filter((c): c is number => c !== null);
            if (cs.length < MASK_MIN_WINDOWS) continue;
            hits.push(i);
            close += cs.reduce((a, c) => a + c, 0) / cs.length;
          } else {
            const c = near(la, lb);
            if (c === null) continue;
            hits.push(i);
            close += c;
          }
        }
        if (!hits.length) return;
        const severity = (hits.length / nseg) * (0.5 + (0.5 * close) / hits.length);
        out.push({ a: stems[x]!.name, b: stems[y]!.name, band: band.name, segments: hits, severity: round(severity, 0.01) });
      });
    }
  }
  return out.sort((p, q) => q.severity - p.severity).slice(0, 12);
}

// ---------------------------------------------------------------- masking in time

/**
 * A pair of tracks over time in one band, read the way listening works rather than as spectral likeness:
 * how much of the time both actually sound there together, how far apart their levels are while they do
 * (within ~6 dB they compete; a track 6–20 dB under another in its own main band is buried there), whether
 * their attacks land together (a kick and a bass note starting at once smear each other's attack; a bass that
 * plays between kicks is separated in time even when the spectra match), and how sensitive hearing is in that band.
 */
export interface MaskingInTime {
  readonly a: string;
  readonly b: string;
  readonly band: string;
  /** compete: similar levels fight for the band; buries: `quieter` sits well under `louder` in a band that matters to it. */
  readonly kind: 'compete' | 'buries';
  readonly louder: string;
  readonly quieter: string;
  /** Share of the time either sounds in the band that both do (0..1). */
  readonly simultaneous: number;
  /** Median level gap while both sound (dB, louder minus quieter). */
  readonly gap_db: number;
  /** Share of the quieter track's onsets that land within 30 ms of the louder's (0..1; null: too few onsets to tell). */
  readonly attacks_together: number | null;
  /** Share of the quieter track's energy that is in this band (0..1): how much of it is at stake. */
  readonly at_stake: number;
  /** 0..1 estimate of how much this affects what is heard. Uncalibrated: compare pairs and versions, not against a fixed line. */
  readonly perceptual: number;
  readonly confidence: number;
  /** Bars (0-based segments) where it happens most. */
  readonly segments: number[];
  readonly why: string;
}

const MT_WIN = 4096, MT_HOP = 2048;
/** How much a band matters to hearing, roughly (equal-loudness and critical-band spread), uncalibrated. */
const EAR: Readonly<Record<string, number>> = { sub: 0.55, bass: 0.8, low_mid: 0.95, mid: 1, high_mid: 1, presence: 0.9, air: 0.6 };

export function maskingInTime(stems: readonly { name: string; pcm: Float32Array; bus?: boolean }[], sr: number, bounds: readonly number[], seconds: number): MaskingInTime[] {
  const use = stems.filter((s) => !s.bus);
  if (use.length < 2) return [];
  const frames = Math.max(...stems.map((s) => s.pcm.length >> 1));
  const b = cleanBounds(bounds, frames);
  const monos = stems.map((s) => toMono(s.pcm));
  const starts: number[] = [];
  for (let s = 0; s + MT_WIN <= frames; s += MT_HOP) starts.push(s);
  if (!starts.length) return [];
  // lv[stem][window][band] dB; mix per window per band.
  const lv = monos.map((m) => starts.map((s) => bandPower(powerSpectrum(m, s, s + MT_WIN, MT_WIN), sr, MT_WIN).ms));
  const tot = monos.map((m) => bandPower(powerSpectrum(m, 0, frames, FFT_N), sr));
  const mixDb = starts.map((_, w) => BANDS.map((_, k) => powDb(lv.reduce((a, st) => a + st[w]![k]!, 0))));
  const ons = stems.map((s) => onsets(s.pcm, sr).filter((o) => o.strength > 0.15).map((o) => o.frame));
  const segOf = (frame: number) => { let i = 0; while (i + 2 < b.length && frame >= b[i + 1]!) i++; return i; };
  const out: MaskingInTime[] = [];
  const idx = stems.map((s, i) => (s.bus ? -1 : i)).filter((i) => i >= 0);
  for (let xi = 0; xi < idx.length; xi++) for (let yi = xi + 1; yi < idx.length; yi++) {
    const x = idx[xi]!, y = idx[yi]!;
    BANDS.forEach((band, k) => {
      const shX = tot[x]!.total > 0 ? tot[x]!.ms[k]! / tot[x]!.total : 0, shY = tot[y]!.total > 0 ? tot[y]!.ms[k]! / tot[y]!.total : 0;
      if (shX < 0.05 && shY < 0.05) return;
      let either = 0; const gaps: number[] = [], segs = new Map<number, number>(), louderVotes = [0, 0];
      starts.forEach((s, w) => {
        const a = powDb(lv[x]![w]![k]!), c = powDb(lv[y]![w]![k]!), m = mixDb[w]![k]!;
        const on = (d: number) => d >= MASK_FLOOR_DB - 10 && d >= m - 24;
        const ax = on(a), ay = on(c);
        if (ax || ay) either++;
        if (!(ax && ay)) return;
        gaps.push(Math.abs(a - c));
        louderVotes[a >= c ? 0 : 1]!++;
        const sg = segOf(s); segs.set(sg, (segs.get(sg) ?? 0) + 1);
      });
      if (gaps.length < 2 || !either) return;
      const simultaneous = gaps.length / either;
      gaps.sort((p, q) => p - q);
      const gap = gaps[gaps.length >> 1]!;
      const [L, Q] = louderVotes[0]! >= louderVotes[1]! ? [x, y] : [y, x];
      const atStake = L === x ? shY : shX;
      const kind: 'compete' | 'buries' | null = gap <= 6 ? 'compete' : gap <= 20 && atStake >= 0.25 ? 'buries' : null;
      if (!kind) return;
      // Attacks: of the quieter track's onsets, how many land within 30 ms of the louder's.
      const tol = Math.round(0.03 * sr), qo = ons[Q]!, lo = ons[L]!;
      const together = qo.length >= 3 && lo.length >= 3 ? qo.filter((f) => lo.some((g) => Math.abs(g - f) <= tol)).length / qo.length : null;
      const closeness = kind === 'compete' ? 1 - gap / 12 : Math.min(1, (gap - 6) / 14) * atStake * 1.5;
      // Sustained overlap counts fully; attacks that never coincide in a low band leave room (the bass plays between kicks).
      const timing = together === null ? 1 : MASK_LOW.has(band.name) ? 0.55 + 0.45 * together : 0.8 + 0.2 * together;
      const perceptual = Math.min(1, simultaneous * closeness * timing * (EAR[band.name] ?? 1));
      if (perceptual < 0.05) return;
      const confidence = Math.min(1, seconds / 16) * Math.min(1, gaps.length / 20);
      const nm = (i: number) => stems[i]!.name;
      const why = kind === 'compete'
        ? `${nm(x)} and ${nm(y)} sound together in ${band.name} ${Math.round(simultaneous * 100)} % of the time, ${gap.toFixed(1)} dB apart${together === null ? '' : together > 0.5 ? `, and ${Math.round(together * 100)} % of ${nm(Q)}'s attacks land on ${nm(L)}'s` : `, but their attacks mostly fall apart (${Math.round(together * 100)} % together)`}`
        : `${nm(Q)} sits ${gap.toFixed(1)} dB under ${nm(L)} in ${band.name}, where ${Math.round(atStake * 100)} % of its energy is, ${Math.round(simultaneous * 100)} % of the time they overlap`;
      out.push({
        a: nm(x), b: nm(y), band: band.name, kind, louder: nm(L), quieter: nm(Q), simultaneous: round(simultaneous, 0.01), gap_db: round(gap),
        attacks_together: together === null ? null : round(together, 0.01), at_stake: round(atStake, 0.01), perceptual: round(perceptual, 0.01), confidence: round(confidence, 0.01),
        segments: [...segs.entries()].sort((p, q) => q[1] - p[1]).slice(0, 8).map(([sg]) => sg).sort((p, q) => p - q), why,
      });
    });
  }
  return out.sort((p, q) => q.perceptual - p.perceptual).slice(0, 12);
}

// ---------------------------------------------------------------- onsets

export interface Onset { readonly frame: number; readonly strength: number }

const ON_N = 1024, ON_HOP = 256;

/** Rectified log-magnitude spectral flux, one value per hop (frame i centred at i·hop). */
function flux(mono: Float32Array): Float64Array {
  const n = Math.ceil(mono.length / ON_HOP) + 1;
  const out = new Float64Array(n);
  const w = hann(ON_N), re = new Float64Array(ON_N), im = new Float64Array(ON_N);
  let prev = new Float64Array(ON_N / 2 + 1), cur = new Float64Array(ON_N / 2 + 1);
  for (let f = 0; f < n; f++) {
    const s = f * ON_HOP - ON_N / 2;
    for (let i = 0; i < ON_N; i++) {
      const j = s + i;
      re[i] = j >= 0 && j < mono.length ? mono[j]! * w[i]! : 0;
      im[i] = 0;
    }
    fft(re, im);
    let sum = 0;
    for (let k = 1; k <= ON_N / 2; k++) {
      cur[k] = Math.log1p(1000 * Math.hypot(re[k]!, im[k]!));
      if (f > 0 && cur[k]! > prev[k]!) sum += cur[k]! - prev[k]!;
    }
    out[f] = sum;
    [prev, cur] = [cur, prev];
  }
  return out;
}

/** Sample where (differenced) energy rises most sharply near `centre`: max ratio of the next 1 ms to the previous 4 ms. */
function refine(prefix: Float64Array, centre: number, sr: number): number {
  const w = Math.max(4, Math.round(sr / 1000)), wp = 4 * w;
  const lo = Math.max(wp, centre - ON_N / 2 - ON_HOP), hi = Math.min(prefix.length - 1 - w, centre + ON_N / 2 + ON_HOP);
  if (hi <= lo) return Math.max(0, Math.min(centre, prefix.length - 2));
  const eps = 1e-12 + (1e-4 * (prefix[hi + w]! - prefix[lo - wp]!)) / (hi + w - lo + wp);
  let best = lo, bestR = -1;
  for (let n = lo; n <= hi; n++) {
    const cur = (prefix[n + w]! - prefix[n]!) / w, prev = (prefix[n]! - prefix[n - wp]!) / wp;
    const r = cur / (prev + eps);
    if (r >= bestR * (1 - 1e-9)) { if (r > bestR) bestR = r; best = n; }
  }
  return best;
}

/**
 * Onsets of a mono or stereo signal (stereo is mixed down): spectral flux
 * (1024-point frames, 256 hop) with an adaptive threshold (1.5 × the local
 * median over ±100 ms plus 3% of the largest flux), then each peak is moved
 * to the sharpest energy rise near it, accurate to about a millisecond on
 * clicks. Peaks where the energy of the first difference does not rise by
 * 25% within 10 ms (sounds stopping) are dropped.
 * Onsets closer than 50 ms keep the stronger. strength is relative to the
 * strongest onset (0..1).
 */
export function onsets(pcm: Float32Array, sr: number, stereoInput = true): Onset[] {
  const mono = stereoInput ? toMono(pcm) : pcm;
  if (mono.length === 0) return [];
  const fl = flux(mono);
  const top = maxOf(fl);
  if (top <= 0) return [];
  const half = Math.max(1, Math.round((0.1 * sr) / ON_HOP));
  // Energy of the first difference: transients stand out over sustained low notes.
  const prefix = new Float64Array(mono.length + 1);
  for (let i = 0; i < mono.length; i++) { const d = mono[i]! - (i ? mono[i - 1]! : 0); prefix[i + 1] = prefix[i]! + d * d; }
  const found: { frame: number; s: number }[] = [];
  const win: number[] = [];
  for (let i = 1; i < fl.length; i++) {
    const v = fl[i]!;
    let isPeak = true;
    for (let j = Math.max(0, i - 2); j <= Math.min(fl.length - 1, i + 2); j++) if (fl[j]! > v || (j < i && fl[j]! === v)) { isPeak = false; break; }
    if (!isPeak) continue;
    win.length = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(fl.length - 1, i + half); j++) win.push(fl[j]!);
    win.sort((a, b) => a - b);
    if (v <= 1.5 * win[win.length >> 1]! + 0.03 * top) continue;
    const frame = refine(prefix, i * ON_HOP, sr);
    // (Differenced) energy must rise across the onset; a sound stopping abruptly also makes flux.
    const w = Math.round(0.01 * sr), a = Math.max(0, frame - w), b = Math.min(mono.length, frame + w);
    if ((prefix[b]! - prefix[frame]!) / Math.max(1, b - frame) <= 1.25 * ((prefix[frame]! - prefix[a]!) / Math.max(1, frame - a))) continue;
    found.push({ frame, s: v });
  }
  found.sort((a, b) => a.frame - b.frame);
  const gap = Math.round(0.05 * sr), kept: { frame: number; s: number }[] = [];
  for (const o of found) {
    const last = kept.at(-1);
    if (last && o.frame - last.frame < gap) { if (o.s > last.s) kept[kept.length - 1] = o; } else kept.push(o);
  }
  const max = maxOf(kept.map((o) => o.s));
  return kept.map((o) => ({ frame: o.frame, strength: round(o.s / max, 0.01) }));
}

/** Song tempo from onsets: the inter-onset interval histogram, folded into 70–180 BPM. */
export function tempoFromOnsets(ons: readonly { frame: number }[], sr: number): number | null {
  return tempoEstimate(ons, sr)?.bpm ?? null;
}

/**
 * The tempo the onsets suggest, with a confidence (0..1). The confidence is how much the onsets agree, not
 * whether the octave is right (70–180 BPM is assumed, so 90 and 180 can't be told apart): the share of the
 * intervals between nearby onsets that are whole 16ths at this tempo, times the share of onsets within a fifth of
 * a 16th of its grid, times a factor that grows with the onset count (8 or more for full weight).
 */
export function tempoEstimate(ons: readonly { frame: number }[], sr: number): { bpm: number; confidence: number } | null {
  if (ons.length < 4) return null;
  const votes = new Map<number, number>();
  for (let i = 0; i < ons.length; i++) for (let j = i + 1; j < Math.min(ons.length, i + 8); j++) {
    let bpm = 60 / ((ons[j]!.frame - ons[i]!.frame) / sr);
    if (!Number.isFinite(bpm) || bpm <= 0) continue;
    while (bpm < 70) bpm *= 2;
    while (bpm > 180) bpm /= 2;
    const k = Math.round(bpm);
    votes.set(k, (votes.get(k) ?? 0) + 1 / (j - i));
  }
  let best = 0, at = 0;
  for (const [k, v] of votes) { const s = v + (votes.get(k - 1) ?? 0) * 0.5 + (votes.get(k + 1) ?? 0) * 0.5; if (s > best) { best = s; at = k; } }
  if (!at) return null;
  const step = (60 / at / 4) * sr;
  // Agreement: the share of the intervals (weighted as they voted) that are a whole number of 16ths at this tempo.
  let agree = 0, all = 0;
  for (let i = 0; i < ons.length; i++) for (let j = i + 1; j < Math.min(ons.length, i + 8); j++) {
    const r = (ons[j]!.frame - ons[i]!.frame) / step, w = 1 / (j - i);
    all += w;
    if (Math.round(r) >= 1 && Math.abs(r - Math.round(r)) <= 0.12) agree += w;
  }
  const share = all > 0 ? agree / all : 0;
  // Fit: onsets on a 16th grid at this tempo, phased to the onset that puts the most on it.
  let fit = 0;
  for (const o of ons) {
    let n = 0;
    for (const x of ons) { const r = (((x.frame - o.frame) / step) % 1 + 1) % 1; if (Math.min(r, 1 - r) <= 0.2) n++; }
    fit = Math.max(fit, n / ons.length);
  }
  const count = Math.min(1, ons.length / 8);
  return { bpm: at, confidence: Math.round(share * fit * count * 100) / 100 };
}

// ---------------------------------------------------------------- groove

export interface Groove {
  readonly onsets: number;
  readonly per_bar: number[];
  readonly mean_offset_ms: number | null;
  readonly timing_sd_ms: number | null;
  readonly swing: number | null;
  readonly on_grid: number | null;
}

/**
 * Timing of onsets against a 1/16 grid in 4/4 starting at `startFrame`.
 * Offsets are signed ms from the nearest 16th (positive = late). swing is how
 * much later the odd 16ths land than the even ones, as a fraction of a 16th
 * (0 straight, about 0.33 for a triplet feel); on_grid is the share of onsets
 * within 10 ms of the grid; per_bar counts onsets per bar (`bars` bars when
 * given, onsets outside them ignored).
 */
export function groove(ons: readonly Onset[], sr: number, bpm: number, startFrame = 0, bars?: number): Groove {
  const s16 = (sr * 60) / (bpm * 4);
  const end = bars === undefined ? Infinity : startFrame + bars * 16 * s16 - s16 / 2;
  const offs: number[] = [], even: number[] = [], odd: number[] = [], idx: number[] = [];
  for (const o of ons) {
    const pos = (o.frame - startFrame) / s16;
    if (pos < -0.5 || o.frame >= end) continue;
    const k = Math.round(pos), off = pos - k;
    offs.push((off * s16 * 1000) / sr);
    idx.push(k);
    (k % 2 === 0 ? even : odd).push(off);
  }
  const nb = bars ?? (idx.length ? Math.floor(Math.max(...idx) / 16) + 1 : 0);
  const per_bar = new Array<number>(nb).fill(0);
  for (const k of idx) { const bar = Math.min(nb - 1, Math.max(0, Math.floor(k / 16))); per_bar[bar] = per_bar[bar]! + 1; }
  if (!offs.length) return { onsets: 0, per_bar, mean_offset_ms: null, timing_sd_ms: null, swing: null, on_grid: null };
  const avg = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
  const m = avg(offs);
  const sd = Math.sqrt(avg(offs.map((x) => (x - m) ** 2)));
  const swing = odd.length ? avg(odd) - (even.length ? avg(even) : 0) : null;
  return {
    onsets: offs.length,
    per_bar,
    mean_offset_ms: round(m),
    timing_sd_ms: round(sd),
    swing: swing === null ? null : round(swing, 0.01),
    on_grid: round(offs.filter((x) => Math.abs(x) <= 10).length / offs.length, 0.01),
  };
}

// ---------------------------------------------------------------- compare

/** Bands quieter than this (dBFS) count as empty when comparing. */
const COMPARE_FLOOR_DB = -100;

/**
 * Compare B against A after gain-matching B to A's integrated loudness.
 * Band deltas are B − A band levels in dB after matching; crest, width and
 * true-peak deltas are B − A (true peak after matching); a band below
 * −100 dBFS in either is null; difference_db is
 * the energy of A − matched B relative to A (−120 when identical).
 */
export function compare(a: Float32Array, b: Float32Array, sr: number): {
  lufs_a: number | null; lufs_b: number | null; gain_match_db: number | null; bands_delta_db: Record<string, number | null>;
  crest_delta_db: number | null; width_delta: number | null; true_peak_delta_db: number | null; difference_db: number | null;
} {
  const la = loudness(a, sr), lb = loudness(b, sr);
  const ia = blocks(a, sr).integrated, ib = blocks(b, sr).integrated;
  const gain = ia !== null && ib !== null ? ia - ib : null;
  const g = gain ?? 0;
  const pa = monoSpectrum(toMono(a), sr).bp, pb = monoSpectrum(toMono(b), sr).bp;
  const bands: Record<string, number | null> = {};
  BANDS.forEach((band, k) => {
    const x = pa.ms[k]!, y = pb.ms[k]!;
    bands[band.name] = powDb(x) > COMPARE_FLOOR_DB && powDb(y) > COMPARE_FLOOR_DB ? round(powDb(y) + g - powDb(x)) : null;
  });
  const sa = stereo(a), sb = stereo(b);
  const n = Math.min(a.length, b.length), lin = 10 ** (g / 20);
  let ea = 0, ed = 0;
  for (let i = 0; i < n; i++) { const d = a[i]! - lin * b[i]!; ea += a[i]! * a[i]!; ed += d * d; }
  const diff = (x: number | null, y: number | null, step = 0.1): number | null => (x === null || y === null ? null : round(y - x, step));
  return {
    lufs_a: la.integrated_lufs,
    lufs_b: lb.integrated_lufs,
    gain_match_db: gain === null ? null : round(gain),
    bands_delta_db: bands,
    crest_delta_db: diff(la.crest_db, lb.crest_db),
    width_delta: diff(sa.width, sb.width, 0.01),
    true_peak_delta_db: la.true_peak_dbtp === null || lb.true_peak_dbtp === null ? null : round(lb.true_peak_dbtp + g - la.true_peak_dbtp),
    difference_db: ea > 0 ? round(powDb(ed / ea)) : null,
  };
}

// ---------------------------------------------------------------- pitch, chroma, key

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** Note name for a MIDI number, e.g. 45 → "A2". */
export function noteName(midi: number): string {
  const m = Math.round(midi);
  return `${NOTES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

/** YIN on one frame: period in samples (with parabolic interpolation) and aperiodicity. */
function yin(x: Float32Array, start: number, w: number, tmin: number, tmax: number): { tau: number; ap: number } {
  const d = new Float64Array(tmax + 2);
  for (let t = 1; t <= tmax + 1; t++) {
    let s = 0;
    for (let j = start; j < start + w; j++) { const v = x[j]! - x[j + t]!; s += v * v; }
    d[t] = s;
  }
  const dn = new Float64Array(tmax + 2);
  dn[0] = 1;
  let run = 0;
  for (let t = 1; t <= tmax + 1; t++) { run += d[t]!; dn[t] = run > 0 ? (d[t]! * t) / run : 1; }
  let tau = -1;
  for (let t = tmin; t <= tmax; t++) {
    if (dn[t]! < 0.15) { while (t + 1 <= tmax && dn[t + 1]! < dn[t]!) t++; tau = t; break; }
  }
  if (tau < 0) { tau = tmin; for (let t = tmin; t <= tmax; t++) if (dn[t]! < dn[tau]!) tau = t; }
  const a = dn[tau - 1]!, b = dn[tau]!, c = dn[tau + 1]!;
  const den = a - 2 * b + c;
  const shift = den > 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
  return { tau: tau + shift, ap: Math.max(0, b) };
}

/**
 * Fundamental of a mono signal by YIN (40 Hz–2 kHz). Frames within 6 dB of
 * the loudest are tried and the most periodic one wins; confidence is
 * 1 − its aperiodicity (0..1).
 */
export function pitch(mono: Float32Array, sr: number): { hz: number | null; midi: number | null; note: string | null; confidence: number } {
  const w = 2048, tmax = Math.floor(sr / 40), tmin = Math.max(2, Math.floor(sr / 2000)), span = w + tmax + 2;
  const none = { hz: null, midi: null, note: null, confidence: 0 };
  if (mono.length < span) return none;
  const starts: number[] = [], rms: number[] = [];
  for (let s = 0; s + span <= mono.length; s += span >> 1) {
    let e = 0;
    for (let i = s; i < s + w; i++) e += mono[i]! * mono[i]!;
    starts.push(s); rms.push(e);
  }
  const top = maxOf(rms);
  if (top <= 0) return none;
  let cand = starts.filter((_, i) => rms[i]! >= top / 4);
  if (cand.length > 12) cand = Array.from({ length: 12 }, (_, i) => cand[Math.floor((i * cand.length) / 12)]!);
  let best = { tau: 0, ap: Infinity };
  for (const s of cand) { const r = yin(mono, s, w, tmin, tmax); if (r.ap < best.ap) best = r; }
  const hz = sr / best.tau, midi = 69 + 12 * Math.log2(hz / 440);
  return { hz: round(hz), midi: round(midi, 0.01), note: noteName(midi), confidence: round(Math.max(0, 1 - best.ap), 0.01) };
}

/** Energy per pitch class (C = 0) from 65 Hz–5 kHz, normalised to a maximum of 1. */
export function chroma(mono: Float32Array, sr: number): number[] {
  const n = 8192, p = powerSpectrum(mono, 0, mono.length, n), c = new Array<number>(12).fill(0);
  for (let k = 1; k < p.length; k++) {
    const f = (k * sr) / n;
    if (f < 65 || f > 5000) continue;
    const pc = (((Math.round(12 * Math.log2(f / 440)) + 69) % 12) + 12) % 12;
    c[pc] = c[pc]! + Math.sqrt(p[k]!);
  }
  const max = Math.max(...c);
  return c.map((v) => (max > 0 ? round(v / max, 0.001) : 0));
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(x: readonly number[], y: readonly number[]): number {
  const mx = x.reduce((a, b) => a + b, 0) / x.length, my = y.reduce((a, b) => a + b, 0) / y.length;
  let n = 0, dx = 0, dy = 0;
  x.forEach((v, i) => { n += (v - mx) * (y[i]! - my); dx += (v - mx) ** 2; dy += (y[i]! - my) ** 2; });
  return dx > 0 && dy > 0 ? n / Math.sqrt(dx * dy) : 0;
}

/** Krumhansl–Schmuckler key estimate, e.g. "A minor"; confidence is the profile correlation (0..1). */
export function keyOf(chroma: readonly number[]): { key: string; confidence: number } {
  let key = 'none', best = 0;
  for (let t = 0; t < 12; t++) {
    for (const [mode, prof] of [['major', MAJOR], ['minor', MINOR]] as const) {
      const r = pearson(chroma, chroma.map((_, pc) => prof[(pc - t + 12) % 12]!));
      if (r > best) { best = r; key = `${NOTES[t]} ${mode}`; }
    }
  }
  return { key, confidence: round(best, 0.01) };
}
