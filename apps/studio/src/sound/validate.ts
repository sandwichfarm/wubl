/**
 * Sound commissioning (issue #69): what a candidate measures and how that compares with its brief.
 *
 * The sample measurements (`characterise`, analysis/sample.ts) are reused as they are; this adds what a delivered
 * sound needs on top (true peak, DC offset, clipping, noise floor in dB, pitch stability over time, a truncated
 * tail, loop points) without changing the stored traits.
 *
 * Like the mix assessment (analysis/judge.ts), measurements and interpretation are kept apart:
 *   - each check is pass, fail, uncertain (measured but not reliable enough to call) or not_applicable;
 *   - hard requirements (the brief asked for a pitch or a length) are told apart from preferences (attack, decay);
 *   - pitch criteria apply only to briefs that ask for a pitch, and an unpitched sound is never failed for it;
 *   - noise is reported, not failed, unless the brief asked for no background noise;
 *   - artistic character always "requires_judgement": nothing here claims to hear taste.
 */
import { loudness, pitch, stereo, onsets } from '../analysis/audio.ts';
import { toMono } from '../analysis/dsp.ts';
import type { Traits } from '../analysis/sample.ts';
import { durationOf, PITCHED_TYPES, type SoundBrief } from './brief.ts';

const SR = 48000;
const r1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -120);

/** Measurements a delivered sound gets beside its traits. Computed from the PCM, never stored in the project. */
export interface Extra {
  readonly true_peak_dbtp: number | null;
  readonly rms_dbfs: number | null;
  readonly dc_offset_db: number;
  /** Samples at or above full scale (±0.999). */
  readonly clipped_samples: number;
  /** RMS of the quietest 10 % of 20 ms frames, in dBFS: hiss or room under the sound. */
  readonly noise_floor_db: number;
  /** Spread of the pitch over the sound, in cents (null when no clear pitch in at least two windows). */
  readonly pitch_stability_cents: number | null;
  readonly transient_count: number;
  readonly correlation: number | null;
  /** The last 10 ms are still within 30 dB of the peak: the sound was cut off rather than ending. */
  readonly truncated_tail: boolean;
  /** For loops and sustained sounds: zero crossings near the end that join smoothly to the start (seconds), best first. */
  readonly loop_points: readonly number[];
}

export function measureExtra(pcm: Float32Array): Extra {
  const frames = pcm.length >> 1;
  const mono = toMono(pcm);
  const L = loudness(pcm, SR);
  let dc = 0, clipped = 0, peak = 0;
  for (let i = 0; i < mono.length; i++) { dc += mono[i]!; const a = Math.abs(mono[i]!); if (a > peak) peak = a; }
  for (let i = 0; i < pcm.length; i++) if (Math.abs(pcm[i]!) >= 0.999) clipped++;
  dc /= Math.max(1, mono.length);
  const hop = Math.round(SR * 0.02);
  const rms: number[] = [];
  for (let s = 0; s + hop <= mono.length; s += hop) { let e = 0; for (let i = s; i < s + hop; i++) e += mono[i]! * mono[i]!; rms.push(Math.sqrt(e / hop)); }
  const sorted = [...rms].sort((a, b) => a - b);
  const q = sorted.slice(0, Math.max(1, Math.floor(sorted.length * 0.1)));
  const floor = q.length ? q.reduce((a, b) => a + b, 0) / q.length : 0;
  // Pitch over three windows of the sounding part: how much it wanders.
  const win = Math.min(mono.length, Math.max(4096, Math.floor(mono.length / 3)));
  const cents: number[] = [];
  for (let k = 0; k < 3; k++) {
    const s = Math.floor(((mono.length - win) * k) / 2);
    if (s < 0) break;
    const p = pitch(mono.subarray(s, s + win), SR);
    if (p.midi !== null && p.confidence >= 0.8) cents.push(p.midi * 100);
  }
  const stab = cents.length >= 2 ? Math.max(...cents) - Math.min(...cents) : null;
  const tail = mono.subarray(Math.max(0, mono.length - Math.round(SR * 0.01)));
  let te = 0; for (let i = 0; i < tail.length; i++) te = Math.max(te, Math.abs(tail[i]!));
  const st = stereo(pcm);
  return {
    true_peak_dbtp: r1(L.true_peak_dbtp), rms_dbfs: r1(L.rms_dbfs), dc_offset_db: Math.round(db(Math.abs(dc))), clipped_samples: clipped,
    noise_floor_db: Math.round(db(floor)), pitch_stability_cents: stab === null ? null : Math.round(stab),
    transient_count: onsets(pcm, SR).length, correlation: st.correlation === null ? null : Math.round(st.correlation * 100) / 100,
    truncated_tail: peak > 0 && db(te) > db(peak) - 30 && frames > SR * 0.05,
    loop_points: loopPoints(mono),
  };
}

/** Up to three end points in the last third where a zero crossing rises like the start does. */
function loopPoints(mono: Float32Array): number[] {
  if (mono.length < SR * 0.5) return [];
  const startSlope = (mono[1] ?? 0) - (mono[0] ?? 0);
  const out: { at: number; err: number }[] = [];
  for (let i = Math.floor(mono.length * 0.66); i < mono.length - 1; i++) {
    if (mono[i]! <= 0 && mono[i + 1]! > 0) {
      const slope = mono[i + 1]! - mono[i]!;
      out.push({ at: i + 1, err: Math.abs(slope - startSlope) + Math.abs(mono[i + 1]! - (mono[0] ?? 0)) });
    }
  }
  return out.sort((a, b) => a.err - b.err).slice(0, 3).map((x) => Math.round((x.at / SR) * 1000) / 1000);
}

export type Verdict = 'pass' | 'fail' | 'uncertain' | 'not_applicable';
export interface Check { readonly verdict: Verdict; readonly hard: boolean; readonly why?: string }
export interface Validation {
  readonly checks: Readonly<Record<string, Check>>;
  /** Short codes of what failed, for compact listings. */
  readonly issues: readonly string[];
  readonly artistic_character: 'requires_judgement';
  /** Nondestructive fixes wubl can make (sound correct): each makes a derived copy. */
  readonly suggested: readonly Suggestion[];
}
export interface Suggestion { readonly fix: string; readonly why: string; readonly ops: Readonly<Record<string, number | boolean>> }

/** Tolerances: cents for pitch, a share of the asked length. */
export const PITCH_TOLERANCE_CENTS = 25;
export const DURATION_TOLERANCE = 0.2;
export const MIN_PITCH_CONFIDENCE = 0.7;

/** Compare a candidate with its brief. */
export function validate(b: SoundBrief, t: Traits, x: Extra): Validation {
  const checks: Record<string, Check> = {};
  const issues: string[] = [];
  const suggested: Suggestion[] = [];
  const fail = (k: string, c: Check, code: string) => { checks[k] = c; if (c.verdict === 'fail') issues.push(code); };

  // Pitch: only when asked for, and never failed on a reading that is not sure.
  const asked = b.musical.root;
  if (asked === undefined) {
    checks.pitch = { verdict: 'not_applicable', hard: false, why: PITCHED_TYPES.has(b.type) ? 'no root asked for' : `${b.type}: judged without a pitch` };
  } else if (t.fundamental_hz === null || t.pitch_confidence < MIN_PITCH_CONFIDENCE || t.tonal < 0.4) {
    checks.pitch = { verdict: 'uncertain', hard: true, why: `no clear pitch (confidence ${t.pitch_confidence}, tonal ${t.tonal}): listen before relying on it` };
    issues.push('pitch_unclear');
  } else {
    const measured = 69 + 12 * Math.log2(t.fundamental_hz / b.musical.tuning_hz);
    const err = Math.round((measured - asked) * 100);
    const octave = Math.abs(Math.round(err / 1200)) >= 1 && Math.abs(err - Math.round(err / 1200) * 1200) <= PITCH_TOLERANCE_CENTS;
    if (Math.abs(err) <= PITCH_TOLERANCE_CENTS) {
      fail('pitch', { verdict: 'pass', hard: true, why: `${err >= 0 ? '+' : ''}${err} cents` }, '');
      if (Math.abs(err) >= 5) suggested.push({ fix: `retune ${-err > 0 ? '+' : ''}${-err} cents`, why: `measured ${err >= 0 ? '+' : ''}${err} cents from ${b.musical.root_note}`, ops: { pitch_semis: -err / 100 } });
    } else {
      fail('pitch', { verdict: 'fail', hard: true, why: octave ? `an octave off (${err} cents): may be the detector, listen` : `${err >= 0 ? '+' : ''}${err} cents from ${b.musical.root_note}` }, octave ? 'pitch_octave' : 'pitch_outside_tolerance');
      if (!octave && Math.abs(err) <= 700) suggested.push({ fix: `retune ${-err > 0 ? '+' : ''}${-err} cents`, why: 'pitch shift keeping the length; large shifts change the timbre', ops: { pitch_semis: -err / 100 } });
    }
  }
  if (x.pitch_stability_cents !== null && asked !== undefined && x.pitch_stability_cents > 30) issues.push('pitch_unstable');

  // Length: the sounding part against what was asked; hard when the brief set a duration.
  const want = durationOf(b);
  const sounding = t.sound_ms / 1000;
  const hardLen = b.musical.duration_seconds !== undefined;
  if (t.seconds < want * (1 - DURATION_TOLERANCE)) fail('duration', { verdict: 'fail', hard: hardLen, why: `${t.seconds.toFixed(2)} s, asked ${want.toFixed(2)} s: too short (cannot be lengthened without stretching)` }, 'too_short');
  else if (t.seconds > want * (1 + DURATION_TOLERANCE) && sounding < t.seconds - 0.05) {
    fail('duration', { verdict: 'fail', hard: hardLen, why: `${t.seconds.toFixed(2)} s with ${(t.tail_silence_ms / 1000).toFixed(2)} s of silence at the end` }, 'too_long');
    suggested.push({ fix: 'trim silence', why: 'removes leading and trailing silence', ops: { trim_silence: true } });
  } else if (t.seconds > want * (1 + DURATION_TOLERANCE)) {
    fail('duration', { verdict: 'fail', hard: hardLen, why: `${t.seconds.toFixed(2)} s, asked ${want.toFixed(2)} s` }, 'too_long');
    suggested.push({ fix: `shorten to ${want.toFixed(2)} s with a fade`, why: 'cuts the tail with a smooth fade', ops: { length_seconds: want, fade_out_ms: Math.min(200, want * 250) } });
  } else checks.duration = { verdict: 'pass', hard: hardLen, why: `${t.seconds.toFixed(2)} s` };

  // Technical: clipping and DC are always worth fixing; a quiet sound is not wrong.
  fail('clipping', x.clipped_samples > 2 ? { verdict: 'fail', hard: true, why: `${x.clipped_samples} samples at full scale` } : { verdict: 'pass', hard: true }, 'clipping');
  if (x.clipped_samples > 2) suggested.push({ fix: 'normalise to −1 dB', why: 'lowers the level; the clipped peaks stay flattened', ops: { normalize_db: -1 } });
  fail('dc_offset', x.dc_offset_db > -40 ? { verdict: 'fail', hard: false, why: `${x.dc_offset_db} dB` } : { verdict: 'pass', hard: false }, 'dc_offset');
  fail('tail', x.truncated_tail ? { verdict: 'fail', hard: !!b.constraints.natural_decay, why: 'still sounding in the last 10 ms: cut off' } : { verdict: 'pass', hard: !!b.constraints.natural_decay }, 'truncated_tail');
  if (x.truncated_tail) suggested.push({ fix: 'fade the end', why: 'a short fade-out hides the cut', ops: { fade_out_ms: 30 } });
  if (t.lead_silence_ms > 20) { issues.push('leading_silence'); suggested.push({ fix: 'trim silence', why: `${Math.round(t.lead_silence_ms)} ms before the sound starts (late when triggered)`, ops: { trim_silence: true } }); }

  // Noise: a fact, failed only when the brief asked for none.
  checks.noise = b.constraints.no_background_noise
    ? (t.noise_floor >= 0.35 || x.noise_floor_db > -50 ? { verdict: 'fail', hard: false, why: `noise floor ${x.noise_floor_db} dBFS (noise_floor ${t.noise_floor})` } : { verdict: 'pass', hard: false, why: `${x.noise_floor_db} dBFS` })
    : { verdict: 'not_applicable', hard: false, why: `${x.noise_floor_db} dBFS (noise was not ruled out by the brief)` };
  if (checks.noise.verdict === 'fail') issues.push('noise');

  // Envelope preferences: measured against ranges, never hard.
  const env = (k: 'attack_ms' | 'decay_ms', measured: number) => {
    const r = b.musical[k];
    if (!r) return;
    const slack = k === 'attack_ms' ? 5 : 0.15 * r[1];
    checks[k.replace('_ms', '')] = measured >= r[0] - slack && measured <= r[1] + slack
      ? { verdict: 'pass', hard: false, why: `${Math.round(measured)} ms` }
      : { verdict: 'fail', hard: false, why: `${Math.round(measured)} ms, asked ${r[0]}–${r[1]} ms` };
    if (checks[k.replace('_ms', '')]!.verdict === 'fail') issues.push(k === 'attack_ms' ? 'attack_outside_range' : 'decay_outside_range');
  };
  env('attack_ms', t.attack_ms);
  env('decay_ms', t.decay_ms);

  if (b.constraints.isolated && x.transient_count > 2 && (b.type === 'percussion' || b.type === 'pitched-one-shot' || b.type === 'one-shot')) {
    checks.isolated = { verdict: 'uncertain', hard: false, why: `${x.transient_count} onsets: more than one strike?` };
    issues.push('multiple_onsets');
  }
  const seen = new Set<string>();
  return { checks, issues: issues.filter((i) => i && !seen.has(i) && seen.add(i)), artistic_character: 'requires_judgement', suggested: dedupe(suggested) };
}

function dedupe(xs: Suggestion[]): Suggestion[] {
  const seen = new Set<string>();
  return xs.filter((x) => !seen.has(x.fix) && !!seen.add(x.fix));
}

/** The few measurements a compact listing shows. */
export function headline(b: SoundBrief, t: Traits, x: Extra) {
  const cents = b.musical.root !== undefined && t.fundamental_hz !== null ? Math.round((69 + 12 * Math.log2(t.fundamental_hz / b.musical.tuning_hz) - b.musical.root) * 100) : null;
  return {
    duration_seconds: Math.round(t.seconds * 100) / 100, detected_note: t.root_note, ...(cents !== null ? { tuning_error_cents: cents } : {}),
    pitch_confidence: t.pitch_confidence, peak_dbfs: t.peak_dbfs, attack_ms: Math.round(t.attack_ms), decay_ms: Math.round(t.decay_ms),
    true_peak_dbtp: x.true_peak_dbtp, noise_floor_db: x.noise_floor_db, brightness: t.brightness,
  };
}
