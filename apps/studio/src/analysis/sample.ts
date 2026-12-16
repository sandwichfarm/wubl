// Sample characterisation (issue #47): what a stored sample sounds like, as
// numbers a search can filter on and words a person or an agent would use.
// Measured, never guessed beyond what the numbers support: a category is a
// heuristic with a confidence, pitch is null when it is not clear, a key only
// for material long and tonal enough to have one. Licence, attribution and
// tags come from people, not from here.
//
// Input is interleaved stereo at 48 kHz (the sample store's rate).

import { BANDS, chroma, keyOf, loudness, noteName, onsets, pitch, spectrum, stereo, tempoEstimate } from './audio.ts';
import { powerSpectrum, round, toMono } from './dsp.ts';

/** Bump when the traits change shape or meaning: stored traits with another version are measured again. */
export const TRAITS_VERSION = 2;
/** At most this much of a sample is analysed (one-shots are far shorter; loops repeat). */
export const ANALYSE_SECONDS = 30;

export const CATEGORIES = ['kick', 'snare', 'clap', 'hat', 'cymbal', 'perc', 'tom', 'bass', 'lead', 'keys', 'pad', 'vocal', 'fx', 'drum-loop', 'music-loop', 'texture'] as const;
export type Category = (typeof CATEGORIES)[number];
export const KINDS = ['one-shot', 'loop', 'sustained'] as const;
export type Kind = (typeof KINDS)[number];

export interface Traits {
  readonly version: number;
  readonly seconds: number;
  /** How long it actually sounds: from the first frame above −40 dB of its peak to the last. */
  readonly sound_ms: number;
  /** Silence (below −60 dBFS) before the sound starts and after it ends. */
  readonly lead_silence_ms: number;
  readonly tail_silence_ms: number;
  readonly peak_dbfs: number | null;
  readonly lufs: number | null;
  /**
   * Rise time of the first sound: from −20 dB of its own peak up to that peak (within 1 dB), where the first sound
   * runs from where the sample starts sounding to the next onset (the whole sample when there is none). For a
   * loop this is the first hit's attack, not the time to the loudest hit (that is `peak_ms`).
   */
  readonly attack_ms: number;
  /** From where the sound starts (−40 dB of the peak) to its loudest point. Equals `attack_ms` for most one-shots. */
  readonly peak_ms: number;
  /** From the loudest point down to −40 dB of it (or the end). */
  readonly decay_ms: number;
  /** 0 (soft swell) .. 1 (hard click): attack time and how much the peak stands above the body. */
  readonly transient: number;
  readonly centroid_hz: number | null;
  /** 0 (dark) .. 1 (bright): the centroid on a log scale from 150 Hz to 6 kHz. */
  readonly brightness: number;
  /** 0 (pure tone) .. 1 (white noise): spectral flatness, 100 Hz–16 kHz. */
  readonly noisiness: number;
  /** Broadband noise under the quiet parts (hiss, crackle, room), 0..1. */
  readonly noise_floor: number;
  /** Band shares in dB, as in render_preview. */
  readonly bands: Readonly<Record<string, number | null>>;
  readonly width: number | null;
  /** Fundamental in Hz and as a note: by YIN when periodic, else the strongest low partial of a low percussive sound. */
  readonly fundamental_hz: number | null;
  readonly root: number | null;
  readonly root_note: string | null;
  /** Cents the fundamental sits from `root` (−50..50). */
  readonly cents: number | null;
  readonly pitch_confidence: number;
  readonly pitch_source: 'yin' | 'low-partial' | null;
  /** Only for loops and sustained tonal material. */
  readonly key: string | null;
  readonly key_confidence: number | null;
  /** Only for loops: the tempo the onsets suggest. */
  readonly bpm: number | null;
  /**
   * How much the onsets agree on `bpm`, 0..1 (null with no bpm): regular hits on a 16th grid score high, loose
   * or sparse ones low. Half and double tempo can't be told apart (70–180 BPM is assumed).
   */
  readonly bpm_confidence: number | null;
  readonly onsets: number;
  /** 0 (noise) .. 1 (clearly pitched). */
  readonly tonal: number;
  readonly kind: Kind;
  readonly category: Category;
  readonly category_confidence: number;
  /** Words that describe it: warm, bright, dark, dusty, punchy, soft, short, long, tonal, noisy, wide, mono, sub, airy, clean. */
  readonly character: readonly string[];
  /** Normalised features for similarity (see `distance`). */
  readonly vector: readonly number[];
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : Number.isFinite(x) ? x : 0);
const ENV_MS = 5;

/** RMS envelope of a mono signal in 5 ms hops. */
function envelope(mono: Float32Array, sr: number): Float64Array {
  const hop = Math.max(1, Math.round((sr * ENV_MS) / 1000));
  const n = Math.max(1, Math.ceil(mono.length / hop));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const a = i * hop, b = Math.min(mono.length, a + hop);
    for (let j = a; j < b; j++) s += mono[j]! * mono[j]!;
    out[i] = Math.sqrt(s / Math.max(1, b - a));
  }
  return out;
}

/** Geometric over arithmetic mean of power from 100 Hz to 16 kHz. */
function flatness(p: Float64Array, sr: number, n: number): number {
  const bin = sr / n;
  let lg = 0, ar = 0, c = 0;
  for (let k = Math.ceil(100 / bin); k * bin <= 16000 && k < p.length; k++) {
    const v = p[k]! + 1e-20;
    lg += Math.log(v); ar += v; c++;
  }
  if (!c || ar <= 0) return 0;
  return Math.exp(lg / c) / (ar / c);
}

/** Flatness and mean power of 4–16 kHz. */
function highBand(p: Float64Array, sr: number, n: number): { flat: number; power: number } {
  const bin = sr / n;
  let lg = 0, ar = 0, c = 0;
  for (let k = Math.ceil(4000 / bin); k * bin <= 16000 && k < p.length; k++) { const v = p[k]! + 1e-20; lg += Math.log(v); ar += v; c++; }
  return c && ar > 0 ? { flat: Math.exp(lg / c) / (ar / c), power: ar } : { flat: 0, power: 0 };
}

/** Strongest partial from 30 to 200 Hz, with parabolic interpolation. */
function lowPartial(mono: Float32Array, from: number, to: number, sr: number): number | null {
  const n = 16384;
  const p = powerSpectrum(mono, from, to, n);
  const bin = sr / n;
  let best = -1, at = 0, total = 0;
  for (let k = 1; k < p.length; k++) total += p[k]!;
  for (let k = Math.ceil(30 / bin); k * bin <= 200; k++) if (p[k]! > best) { best = p[k]!; at = k; }
  if (best <= 0 || best < total * 0.02) return null;
  const a = Math.log(p[at - 1]! + 1e-20), b = Math.log(p[at]! + 1e-20), c = Math.log(p[at + 1]! + 1e-20);
  const den = a - 2 * b + c;
  const shift = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
  return (at + shift) * bin;
}

const share = (bands: Readonly<Record<string, number | null>>, k: string) => {
  const v = bands[k];
  return v === null || v === undefined ? 0 : Math.pow(10, v / 10);
};

/** Measure a sample. Deterministic; about 30 ms per second of audio. */
export function characterise(pcmIn: Float32Array, sr = 48000): Traits {
  const total = pcmIn.length >> 1;
  const pcm = total > ANALYSE_SECONDS * sr ? pcmIn.subarray(0, ANALYSE_SECONDS * sr * 2) : pcmIn;
  const mono = toMono(pcm);
  const seconds = total / sr;
  const env = envelope(mono, sr);
  let pk = 0, pkAt = 0;
  for (let i = 0; i < env.length; i++) if (env[i]! > pk) { pk = env[i]!; pkAt = i; }
  let absPeak = 0;
  for (let i = 0; i < pcm.length; i++) { const v = Math.abs(pcm[i]!); if (v > absPeak) absPeak = v; }
  const silent = 0.001; // −60 dBFS
  let first = 0; while (first < env.length && env[first]! < silent) first++;
  let last = env.length - 1; while (last > 0 && env[last]! < silent) last--;
  const lead = first >= env.length ? seconds * 1000 : first * ENV_MS;
  // Against the analysed window: past the 30 s cap the tail is unknown, not silent.
  const tail = first >= env.length ? 0 : Math.max(0, ((pcm.length >> 1) / sr) * 1000 - (last + 1) * ENV_MS);
  // Sound: −40 dB of the peak.
  const th = pk * 0.01;
  let s0 = 0; while (s0 < env.length && env[s0]! < th) s0++;
  let s1 = env.length - 1; while (s1 > s0 && env[s1]! < th) s1--;
  // Onsets the envelope agrees with (spectral flux alone finds ripples in steady tones).
  const hop = Math.round((sr * ENV_MS) / 1000);
  const ons = onsets(pcm, sr).filter((o) => {
    const i = Math.floor(o.frame / hop), before = env[Math.max(0, i - 3)]!, after = Math.max(env[i + 1] ?? 0, env[i + 2] ?? 0, env[i + 3] ?? 0);
    return o.strength >= 0.2 && after >= before * 1.41;
  });
  // Attack of the first sound: from where it starts sounding up to the next onset (20 ms on, so the first onset's
  // own ripples don't count), its peak, and the rise from −20 dB of that peak to it (a click's first hop counts as 0).
  const nextOn = ons.map((o) => Math.floor(o.frame / hop)).find((i) => i > s0 + Math.round(20 / ENV_MS));
  const firstEnd = Math.min(env.length, nextOn ?? env.length);
  let fp = 0, fpAt = s0;
  for (let i = s0; i < firstEnd; i++) if (env[i]! > fp) { fp = env[i]!; fpAt = i; }
  let a0 = fpAt; while (a0 > s0 && env[a0 - 1]! >= fp * 0.1) a0--;
  let a1 = a0; while (a1 < fpAt && env[a1]! < fp * 0.89) a1++;
  const attack = (a1 - a0) * ENV_MS;
  const peakMs = Math.max(0, pkAt - s0) * ENV_MS;
  let d1 = pkAt; while (d1 < env.length - 1 && env[d1]! >= th) d1++;
  const decay = (d1 - pkAt) * ENV_MS;
  let body = 0, bc = 0;
  for (let i = s0; i <= s1; i++) { body += env[i]!; bc++; }
  const envCrest = bc && body > 0 ? 20 * Math.log10(pk / (body / bc)) : 0;
  const transient = pk > 0 ? round(0.6 * (1 - clamp01(Math.log(Math.max(1, attack)) / Math.log(300))) + 0.4 * clamp01((envCrest - 1) / 14), 0.01) : 0;

  const sp = spectrum(pcm, sr);
  const n = 8192;
  const ps = powerSpectrum(mono, s0 * Math.round((sr * ENV_MS) / 1000), (s1 + 1) * Math.round((sr * ENV_MS) / 1000), n);
  const noisiness = round(clamp01(flatness(ps, sr, n) / 0.55), 0.01);
  // Noise floor: in the quietest fifth of the sound, hiss is flat above 4 kHz where tones are peaky; weighted by its level.
  const quiet: number[] = [];
  for (let i = s0; i <= s1; i++) if (env[i]! > silent) quiet.push(i);
  quiet.sort((x, y) => env[x]! - env[y]! || x - y);
  const pickQ = quiet.slice(0, Math.max(4, Math.floor(quiet.length / 5))).slice(0, 24);
  let qf = 0, qp = 0;
  for (const i of pickQ) { const hb = highBand(powerSpectrum(mono, i * hop, i * hop + 1024, 1024), sr, 1024); qf += hb.flat; qp += hb.power; }
  const noiseFloor = pk > 0 && pickQ.length && seconds > 0.15
    ? round(clamp01((qf / pickQ.length - 0.15) / 0.45) * clamp01((10 * Math.log10(qp / pickQ.length / (pk * pk) + 1e-12) + 75) / 35), 0.01) : 0;
  const centroid = sp.centroid_hz;
  const brightness = centroid ? round(clamp01(Math.log(centroid / 150) / Math.log(6000 / 150)), 0.01) : 0;
  const st = stereo(pcm);
  const L = loudness(pcm, sr);

  // Pitch.
  const f0 = pitch(mono, sr);
  let fundamental: number | null = null, confidence = f0.confidence, source: Traits['pitch_source'] = null;
  if (f0.hz !== null && f0.confidence >= 0.8) { fundamental = f0.hz; source = 'yin'; }
  const lowHeavy = share(sp.bands, 'sub') + share(sp.bands, 'bass') > 0.5;
  if (fundamental === null && lowHeavy && transient > 0.4) {
    // A kick or a tom: the body after the hit.
    const from = (pkAt + Math.round(15 / ENV_MS)) * hop;
    const lp = lowPartial(mono, from, Math.min(mono.length, (d1 + 1) * hop), sr);
    if (lp !== null) { fundamental = round(lp); source = 'low-partial'; confidence = 0.6; }
  }
  const midi = fundamental ? 69 + 12 * Math.log2(fundamental / 440) : null;
  const root = midi === null ? null : Math.round(midi);
  const cents = midi === null || root === null ? null : Math.round((midi - root) * 100);

  const tonal = round(clamp01(fundamental !== null && source === 'yin' ? confidence * (1 - noisiness * 0.8) : 0.3 * (1 - noisiness)), 0.01);
  const soundMs = Math.max(0, (s1 - s0 + 1) * ENV_MS);
  const loopish = seconds >= 1.2 && ons.length >= 4;
  const tempo = loopish ? tempoEstimate(ons, sr) : null;
  const bpm = tempo?.bpm ?? null;
  const kind: Kind = loopish && bpm !== null ? 'loop' : soundMs > 1500 && transient < 0.6 ? 'sustained' : 'one-shot';
  let key: string | null = null, keyConfidence: number | null = null;
  if ((kind === 'loop' || kind === 'sustained') && seconds >= 1.5 && noisiness < 0.5) {
    const ch = chroma(mono, sr);
    const strong = ch.filter((v) => v >= 0.5).length;
    const k = keyOf(ch);
    if (strong >= 3 && k.confidence >= 0.6 && !(kind === 'loop' && (noisiness > 0.25 || transient > 0.55))) { key = k.key; keyConfidence = k.confidence; }
  }

  const bands = sp.bands;
  const lowShare = share(bands, 'sub') + share(bands, 'bass');
  const highShare = share(bands, 'high_mid') + share(bands, 'presence') + share(bands, 'air');
  const { category, confidence: catConf } = categorise({ kind, soundMs, transient, centroid: centroid ?? 0, noisiness, tonal, lowShare, highShare, f0: fundamental, ons: ons.length, attack });

  const character: string[] = [];
  if (brightness >= 0.62) character.push('bright');
  if (brightness <= 0.3) character.push('dark');
  if (brightness <= 0.45 && highShare < 0.08 && lowShare > 0.2) character.push('warm');
  if (noiseFloor >= 0.35 && noisiness < 0.5) character.push('dusty');
  if (transient >= 0.7 && soundMs < 600) character.push('punchy');
  if (transient <= 0.3) character.push('soft');
  if (soundMs < 250) character.push('short');
  if (soundMs > 2000) character.push('long');
  if (tonal >= 0.6) character.push('tonal');
  if (noisiness >= 0.6) character.push('noisy');
  if (st.width !== null && st.width >= 0.35) character.push('wide');
  if (st.width !== null && st.width < 0.02) character.push('mono');
  if (share(bands, 'sub') >= 0.2) character.push('sub');
  if (share(bands, 'air') >= 0.15) character.push('airy');
  if (noiseFloor < 0.1 && noisiness < 0.3 && seconds > 0.4) character.push('clean');

  const vector = [
    clamp01(Math.log(Math.max(10, soundMs) / 10) / Math.log(30000 / 10)),
    brightness,
    noisiness,
    transient,
    clamp01(Math.log(Math.max(1, attack)) / Math.log(2000)),
    fundamental ? clamp01(Math.log(fundamental / 30) / Math.log(2000 / 30)) : 0,
    tonal,
    noiseFloor,
    ...BANDS.map((b) => clamp01((share(bands, b.name) ** 0.5))),
    st.width === null ? 0 : clamp01(st.width),
  ].map((x) => round(x, 0.001));

  return {
    version: TRAITS_VERSION,
    seconds: round(seconds, 0.001), sound_ms: Math.round(soundMs), lead_silence_ms: Math.round(lead), tail_silence_ms: Math.round(tail),
    peak_dbfs: absPeak > 0 ? round(20 * Math.log10(absPeak)) : null, lufs: L.integrated_lufs,
    attack_ms: Math.round(attack), peak_ms: Math.round(peakMs), decay_ms: Math.round(decay), transient,
    centroid_hz: centroid, brightness, noisiness, noise_floor: noiseFloor, bands, width: st.width,
    fundamental_hz: fundamental, root, root_note: root === null ? null : noteName(root), cents, pitch_confidence: round(fundamental === null ? f0.confidence : confidence, 0.01), pitch_source: source,
    key, key_confidence: keyConfidence, bpm, bpm_confidence: tempo?.confidence ?? null, onsets: ons.length, tonal, kind, category, category_confidence: catConf,
    character, vector,
  };
}

interface Cues { kind: Kind; soundMs: number; transient: number; centroid: number; noisiness: number; tonal: number; lowShare: number; highShare: number; f0: number | null; ons: number; attack: number }

/** A best guess with a confidence (0..1). Rules are coarse on purpose: a person can always set the category. */
function categorise(c: Cues): { category: Category; confidence: number } {
  const pick = (category: Category, confidence: number) => ({ category, confidence: round(confidence, 0.01) });
  if (c.kind === 'loop') return c.noisiness > 0.25 || c.transient > 0.55 ? pick('drum-loop', 0.6) : pick('music-loop', 0.55);
  const hit = c.transient >= 0.5 && c.soundMs < 1500;
  if (hit) {
    if (c.lowShare > 0.6 && c.centroid < 400 && (c.f0 === null || c.f0 < 120)) return pick('kick', 0.5 + 0.4 * c.lowShare);
    if (c.lowShare > 0.4 && c.centroid < 900 && c.f0 !== null && c.f0 < 250) return pick('tom', 0.45);
    if (c.highShare > 0.55 && c.centroid > 5000) return pick(c.soundMs > 600 ? 'cymbal' : 'hat', 0.5 + 0.4 * c.highShare);
    if (c.noisiness > 0.35 && c.centroid > 1200 && c.centroid <= 6500) return pick(c.ons >= 2 && c.soundMs < 400 ? 'clap' : 'snare', 0.45 + 0.3 * c.noisiness);
    if (c.tonal >= 0.6 && c.f0 !== null) return pick(c.f0 < 160 ? 'bass' : 'keys', 0.4);
    return pick('perc', 0.4);
  }
  if (c.tonal >= 0.5 && c.f0 !== null) {
    if (c.f0 < 160) return pick('bass', 0.5 + 0.3 * c.tonal);
    if (c.kind === 'sustained' && c.attack > 60) return pick('pad', 0.5);
    if (c.kind === 'sustained') return pick('lead', 0.4);
    return pick('keys', 0.4);
  }
  if (c.noisiness > 0.45) return pick(c.soundMs > 1500 ? 'texture' : 'fx', 0.4);
  if (c.kind === 'sustained') return pick('pad', 0.3);
  return pick('fx', 0.25);
}

/** Similarity distance between two trait vectors: 0 identical, larger is further. */
export function distance(a: readonly number[], b: readonly number[]): number {
  const W = [1.2, 1.5, 1.2, 1.3, 0.8, 1.0, 1.0, 0.6, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.4];
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { const d = a[i]! - b[i]!; s += (W[i] ?? 0.5) * d * d; }
  return Math.sqrt(s);
}
