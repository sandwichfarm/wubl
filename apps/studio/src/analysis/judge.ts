// Reading measurements in context. analysis/audio.ts measures; this file says what the numbers might mean, for this
// music, and how far to trust that. It keeps three things apart:
//
//   measured   the numbers, each with how reliable it is for the length and kind of audio it was taken from
//              (a loudness range over 8 s of a repeating loop is a number, not evidence about dynamics);
//   readings   interpretations, each with a confidence (0..1), what it rests on (which measurements, which profile,
//              which words of the brief) and a stance: a technical fact, outside the target, or what the brief asks for;
//   context    what they were judged against: the musician's own targets, a genre profile picked from the brief (rough,
//              uncalibrated ranges), or a general one, and the intent read from the brief's words.
//
// Readings inform the musician's judgement; they are not verdicts. A mix that is darker or steadier than a profile
// is only "outside" that profile, and when the brief asks for it the reading says so.

import type { Brief, TargetKey, TargetRange, Targets } from '@wubl/engine';
import type { Loudness, Masking, Spectrum, Stereo } from './audio.ts';

// ---------------------------------------------------------------- minimum durations

/**
 * How much audio each measurement needs before it means something. Below `min` seconds the number is shown but not
 * interpreted; reliability rises to 1 at `full`. Loudness range (EBU Tech 3342) describes a programme's macro-dynamics:
 * it needs material that changes, so a loop or a single scene caps it however long it runs.
 */
export const MIN_SECONDS: Readonly<Record<string, { readonly min: number; readonly full: number; readonly why: string }>> = {
  lufs: { min: 3, full: 10, why: 'integrated loudness needs at least 3 s (several 400 ms blocks)' },
  lra: { min: 30, full: 90, why: 'loudness range needs 30 s or more of music that changes' },
  crest: { min: 1, full: 4, why: 'crest factor needs at least 1 s' },
  spectrum: { min: 2, full: 8, why: 'the spectrum needs at least 2 s to average out single notes' },
  stereo: { min: 1, full: 4, why: 'stereo image needs at least 1 s' },
  masking: { min: 4, full: 16, why: 'clashes need at least 4 s across several bars' },
};

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const round2 = (x: number): number => Math.round(x * 100) / 100;

/** 0 below the minimum, then rising linearly from 0.5 at `min` to 1 at `full`. */
export function durationReliability(what: keyof typeof MIN_SECONDS, seconds: number): number {
  const m = MIN_SECONDS[what]!;
  if (seconds < m.min) return 0;
  return clamp01(0.5 + (0.5 * (seconds - m.min)) / Math.max(1e-9, m.full - m.min));
}

// ---------------------------------------------------------------- profiles

/** Band groups the profiles and targets talk about (each one's share of the 20 Hz–20 kHz energy, in dB). */
export const GROUPS: Readonly<Record<'low' | 'low_mid' | 'mid' | 'high', readonly string[]>> = {
  low: ['sub', 'bass'], low_mid: ['low_mid'], mid: ['mid'], high: ['high_mid', 'presence', 'air'],
};

export interface Profile {
  readonly id: string;
  readonly name: string;
  /** Lower-case words in a brief's genre that pick this profile. */
  readonly aliases: readonly string[];
  readonly ranges: Readonly<Partial<Record<TargetKey, TargetRange>>>;
}

/**
 * Rough, wide ranges for finished masters by genre, from common mastering practice. They are not calibrated against
 * a measured corpus: a starting point for "is this unusual for the style?", never a rule. A musician's own targets
 * (brief.targets) replace them.
 */
export const PROFILES: readonly Profile[] = [
  { id: 'general', name: 'general', aliases: [], ranges: { lufs: { min: -18, max: -7 }, true_peak: { max: -1 }, lra: { min: 3, max: 14 }, crest: { min: 6, max: 18 }, tilt: { min: -7.5, max: -2.5 }, width: { max: 1.2 }, low: { min: -6, max: -1.2 }, low_mid: { min: -13, max: -6 }, mid: { min: -11, max: -4 }, high: { min: -16, max: -5 } } },
  { id: 'lofi', name: 'lo-fi / chillhop', aliases: ['lofi', 'lo-fi', 'lo fi', 'chillhop', 'chill hop', 'jazzhop', 'beats to', 'boom bap', 'boom-bap', 'dusty'], ranges: { lufs: { min: -18, max: -9 }, true_peak: { max: -1 }, lra: { min: 2, max: 9 }, crest: { min: 7, max: 16 }, tilt: { min: -10, max: -4 }, width: { max: 1.2 }, low: { min: -5.5, max: -1 }, low_mid: { min: -12, max: -5 }, mid: { min: -12, max: -4 }, high: { min: -22, max: -8 } } },
  { id: 'house', name: 'house / techno', aliases: ['house', 'deep house', 'tech house', 'techno', 'minimal', 'garage', 'uk garage', 'disco', 'electro', 'trance', 'edm', 'dance'], ranges: { lufs: { min: -12, max: -6 }, true_peak: { max: -0.5 }, lra: { min: 2, max: 8 }, crest: { min: 6, max: 12 }, tilt: { min: -7, max: -3 }, width: { max: 1.1 }, low: { min: -4.5, max: -0.8 }, low_mid: { min: -14, max: -6 }, mid: { min: -12, max: -4 }, high: { min: -16, max: -6 } } },
  { id: 'bass', name: 'bass music (dubstep, dnb, grime)', aliases: ['dubstep', 'riddim', 'drum and bass', 'drum & bass', 'dnb', 'd&b', 'jungle', 'grime', 'bass music', 'neurofunk', 'halftime', 'dub', 'brostep', 'future bass', 'sub-heavy', 'sub heavy'], ranges: { lufs: { min: -11, max: -4.5 }, true_peak: { max: -0.3 }, lra: { min: 2, max: 9 }, crest: { min: 5, max: 11 }, tilt: { min: -9, max: -3.5 }, width: { max: 1.2 }, low: { min: -3.5, max: -0.3 }, low_mid: { min: -15, max: -6 }, mid: { min: -14, max: -5 }, high: { min: -20, max: -6 } } },
  { id: 'hiphop', name: 'hip-hop / trap / r&b', aliases: ['hip-hop', 'hip hop', 'hiphop', 'rap', 'trap', 'drill', 'r&b', 'rnb', 'soul', 'phonk'], ranges: { lufs: { min: -13, max: -6.5 }, true_peak: { max: -0.5 }, lra: { min: 2, max: 9 }, crest: { min: 6, max: 13 }, tilt: { min: -8.5, max: -3.5 }, width: { max: 1.1 }, low: { min: -4, max: -0.5 }, low_mid: { min: -14, max: -6 }, mid: { min: -12, max: -4 }, high: { min: -18, max: -7 } } },
  { id: 'pop', name: 'pop', aliases: ['pop', 'synthpop', 'synth-pop', 'electropop', 'k-pop', 'kpop', 'indie pop', 'hyperpop'], ranges: { lufs: { min: -12, max: -6.5 }, true_peak: { max: -0.5 }, lra: { min: 3, max: 9 }, crest: { min: 7, max: 13 }, tilt: { min: -6.5, max: -2.5 }, width: { max: 1.1 }, low: { min: -5.5, max: -1.5 }, low_mid: { min: -13, max: -6 }, mid: { min: -10, max: -4 }, high: { min: -13, max: -5 } } },
  { id: 'rock', name: 'rock / metal / punk', aliases: ['rock', 'metal', 'punk', 'grunge', 'indie', 'indie rock', 'shoegaze', 'post-rock', 'hardcore', 'emo', 'alternative'], ranges: { lufs: { min: -13, max: -6 }, true_peak: { max: -0.5 }, lra: { min: 3, max: 10 }, crest: { min: 6, max: 13 }, tilt: { min: -6, max: -2 }, width: { max: 1 }, low: { min: -7, max: -2 }, low_mid: { min: -12, max: -5 }, mid: { min: -9, max: -3 }, high: { min: -12, max: -4 } } },
  { id: 'ambient', name: 'ambient / cinematic / drone', aliases: ['ambient', 'cinematic', 'soundtrack', 'score', 'film', 'drone', 'new age', 'downtempo', 'experimental', 'soundscape', 'dark ambient'], ranges: { lufs: { min: -26, max: -12 }, true_peak: { max: -1 }, lra: { min: 5, max: 22 }, crest: { min: 9, max: 24 }, tilt: { min: -9, max: -2.5 }, width: { max: 2 }, low: { min: -9, max: -1 }, low_mid: { min: -14, max: -4 }, mid: { min: -12, max: -3 }, high: { min: -20, max: -4 } } },
  { id: 'acoustic', name: 'acoustic / jazz / classical', aliases: ['acoustic', 'folk', 'jazz', 'classical', 'orchestral', 'piano', 'singer-songwriter', 'chamber', 'bossa', 'blues', 'country'], ranges: { lufs: { min: -24, max: -11 }, true_peak: { max: -1 }, lra: { min: 5, max: 20 }, crest: { min: 11, max: 24 }, tilt: { min: -8, max: -2.5 }, width: { max: 1.2 }, low: { min: -10, max: -2 }, low_mid: { min: -12, max: -5 }, mid: { min: -10, max: -3 }, high: { min: -16, max: -4 } } },
];

export const profileById = (id: string): Profile | undefined => PROFILES.find((p) => p.id === id);

/** The profile a brief's genres pick (longest alias wins), or null. */
export function profileForGenres(genres: readonly string[]): { profile: Profile; word: string } | null {
  let best: { profile: Profile; word: string } | null = null;
  for (const g of genres) {
    const s = g.toLowerCase();
    for (const p of PROFILES) for (const a of p.aliases) {
      if (!hasWord(s, a)) continue;
      if (!best || a.length > best.word.length) best = { profile: p, word: g };
    }
  }
  return best;
}

function hasWord(text: string, w: string): boolean {
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(text);
}

// ---------------------------------------------------------------- intent from the brief

/** Character traits a brief can ask for, and the words that say so. */
export const TRAITS: Readonly<Record<string, readonly string[]>> = {
  dark: ['dark', 'darker', 'warm', 'warmer', 'mellow', 'muffled', 'murky', 'dusty', 'lo-fi', 'lofi', 'lo fi', 'underwater', 'dull', 'rolled off', 'rolled-off', 'gloomy'],
  bright: ['bright', 'brighter', 'crisp', 'airy', 'sparkly', 'sparkling', 'shimmering', 'shiny', 'brilliant', 'glassy', 'crystalline', 'sizzle'],
  heavy_low: ['sub-heavy', 'sub heavy', 'bass-heavy', 'bass heavy', 'heavy bass', 'deep bass', 'big low end', 'heavy low end', 'subby', 'rumble', 'rumbling', '808', '808s', 'wobble', 'boomy', 'weighty', 'massive low end'],
  light_low: ['thin', 'lean low end', 'light low end', 'no bass', 'bassless', 'tinny'],
  dense: ['compressed', 'squashed', 'crushed', 'pumping', 'slammed', 'wall of sound', 'dense', 'saturated', 'distorted', 'brickwalled', 'brick-walled', 'sidechained', 'relentless'],
  dynamic: ['dynamic', 'breathing', 'breathe', 'cinematic', 'delicate', 'uncompressed', 'transient'],
  steady: ['hypnotic', 'repetitive', 'loop-based', 'droning', 'drone', 'steady', 'constant', 'trance-like'],
  wide: ['wide', 'wider', 'spacious', 'immersive', 'expansive', 'panoramic', 'enveloping'],
  narrow: ['mono', 'narrow', 'centred', 'centered', 'mono-compatible', 'mono compatible', 'club mono'],
};

/** Production notes are about an area: words there only count for that area's traits ("low end: warm" says nothing about the top). */
const AREAS: readonly { readonly key: RegExp; readonly traits: readonly string[] }[] = [
  { key: /low|bass|sub|kick|bottom/, traits: ['heavy_low', 'light_low'] },
  { key: /top|high|air|treble|cymbal|hat/, traits: ['dark', 'bright'] },
  { key: /dynamic|compress|loud|master|level/, traits: ['dense', 'dynamic', 'steady'] },
  { key: /space|stereo|width|wide|image|pan/, traits: ['wide', 'narrow'] },
];

const NEGATORS = ['not', 'no', 'never', 'avoid', 'avoiding', 'without', 'less', "don't", 'dont', 'nothing', 'too', 'overly', 'excessive', 'excessively'];

export interface Intent {
  /** Traits the brief asks for, each with the words that said so. */
  readonly wants: Readonly<Record<string, readonly string[]>>;
  /** Traits the brief warns against ("avoid overly bright leads", "not too dark"). */
  readonly avoids: Readonly<Record<string, readonly string[]>>;
}

/** Read traits from a brief's genre, mood, production notes, constraints and prose. A negator shortly before the word flips it to "avoid". */
export function intentOf(brief: Brief | undefined): Intent {
  const wants: Record<string, string[]> = {}, avoids: Record<string, string[]> = {};
  if (!brief) return { wants, avoids };
  const phrases: { text: string; only?: readonly string[] }[] = [
    ...[...(brief.genre ?? []), ...(brief.mood ?? []), ...(brief.constraints ?? []), ...(brief.text ? brief.text.split(/[.;\n!?]+/) : [])].map((text) => ({ text })),
    ...Object.entries(brief.production ?? {}).map(([k, v]) => ({ text: v, only: AREAS.find((a) => a.key.test(k.toLowerCase()))?.traits })),
  ];
  for (const { text: raw, only } of phrases) {
    const s = raw.toLowerCase();
    for (const [trait, words] of Object.entries(TRAITS)) {
      if (only && !only.includes(trait)) continue;
      for (const w of words) {
        const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`, 'g');
        let m: RegExpExecArray | null;
        while ((m = re.exec(s))) {
          const before = s.slice(Math.max(0, m.index - 24), m.index + m[1]!.length).split(/[^a-z']+/).filter(Boolean).slice(-3);
          const bucket = before.some((b) => NEGATORS.includes(b)) ? avoids : wants;
          (bucket[trait] ??= []).includes(w) || bucket[trait]!.push(w);
        }
      }
    }
  }
  return { wants, avoids };
}

// ---------------------------------------------------------------- the assessment

export type Stance = 'technical' | 'outside' | 'intended' | 'warned' | 'info';

export interface Measured {
  readonly id: string;
  readonly value: number | null;
  readonly unit: string;
  /** 0..1: how much this number can carry, given how much (and what kind of) audio it came from. */
  readonly reliability: number;
  /** Why it is less than fully reliable, when it isn't. */
  readonly caveat?: string;
}

export interface Reading {
  readonly text: string;
  /** 0..1: how sure this reading is, given reliability, margin, and what it was judged against. */
  readonly confidence: number;
  readonly stance: Stance;
  /** The measurements it rests on. */
  readonly about: readonly string[];
  /** What it was judged against: "technical", "your targets", "profile house / techno", "brief: dark (mood 'dark')"… */
  readonly basis: string;
}

export interface Context {
  readonly seconds: number;
  readonly bars: number;
  /** A loop, scene or clip, or bars whose loudness barely moves: the passage repeats rather than develops. */
  readonly repeating: boolean;
  readonly repeating_why?: string;
  /** What character readings were judged against. */
  readonly against: { readonly kind: 'targets' | 'profile' | 'general'; readonly name: string; readonly from: string };
  readonly intent: Intent;
  /** A master mix (profiles and targets apply) or one stem or a reference recording (they do not). */
  readonly of: 'mix' | 'stem' | 'reference';
}

export interface Assessment {
  readonly context: Context;
  readonly measured: readonly Measured[];
  readonly readings: readonly Reading[];
}

export interface AssessInput {
  readonly loudness?: Loudness;
  readonly stereo?: Stereo;
  readonly spectrum?: Spectrum;
  readonly masking?: readonly Masking[];
  readonly seconds: number;
  /** Bars in the passage (0 when unknown). */
  readonly bars?: number;
  /** Per-bar loudness (LUFS) when known: a passage whose bars barely differ counts as repeating. */
  readonly perBarLufs?: readonly (number | null)[];
  /** The render was a loop, a scene or a clip: repeating by construction. */
  readonly loop?: boolean;
  readonly brief?: Brief;
  readonly of?: 'mix' | 'stem' | 'reference';
}

/** Share in dB of a group of bands (null when every band is empty). */
export function groupShare(sp: Spectrum, group: keyof typeof GROUPS): number | null {
  let lin = 0, any = false;
  for (const b of GROUPS[group]) { const v = sp.bands[b]; if (v != null) { lin += 10 ** (v / 10); any = true; } }
  return any && lin > 0 ? Math.round(10 * Math.log10(lin) * 10) / 10 : null;
}

/** How far outside a range a value lies (negative below, positive above, 0 inside). */
function outside(v: number, r: TargetRange | undefined): number {
  if (!r) return 0;
  if (r.min !== undefined && v < r.min) return v - r.min;
  if (r.max !== undefined && v > r.max) return v - r.max;
  return 0;
}

const rangeText = (r: TargetRange, unit: string): string =>
  r.min !== undefined && r.max !== undefined ? `${r.min} to ${r.max}${unit}` : r.min !== undefined ? `≥ ${r.min}${unit}` : `≤ ${r.max}${unit}`;

/** The scale on which a miss counts as clear (a miss this big gets full margin weight). */
const TOLERANCE: Readonly<Record<TargetKey, number>> = { lufs: 3, true_peak: 1, lra: 3, crest: 3, tilt: 1.5, width: 0.4, low: 2.5, low_mid: 3, mid: 3, high: 4 };

const fmt = (x: number, unit = ''): string => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(1)}${unit}`;

/** "1–4, 6" from 0-based indices. */
function ranges(xs: readonly number[]): string {
  const out: string[] = [];
  for (let i = 0; i < xs.length; ) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j]! + 1) j++;
    out.push(i === j ? `${xs[i]! + 1}` : `${xs[i]! + 1}–${xs[j]! + 1}`);
    i = j + 1;
  }
  return out.join(', ');
}

/**
 * Measure-then-read. Every input is optional; readings appear only for what was measured, reliably enough, and
 * either is a technical fact (clipping, phase cancellation, silence) or departs from what the passage is judged
 * against. Character readings (balance, dynamics, width) are made only of a master mix: a stem or a reference
 * recording gets its measurements and technical facts.
 */
export function assess(input: AssessInput): Assessment {
  const of = input.of ?? 'mix';
  const seconds = input.seconds;
  const bars = input.bars ?? 0;
  const brief = input.brief;
  const intent = intentOf(brief);

  // ---- repetition
  const lufsBars = (input.perBarLufs ?? []).filter((x): x is number => x !== null);
  const spread = lufsBars.length >= 2 ? Math.max(...lufsBars) - Math.min(...lufsBars) : null;
  let repeating = false, repeating_why: string | undefined;
  if (input.loop) { repeating = true; repeating_why = 'a loop, scene or clip'; }
  else if (spread !== null && spread < 1.5 && lufsBars.length <= 16) { repeating = true; repeating_why = `the loudness of its ${lufsBars.length} bars varies by only ${spread.toFixed(1)} LU`; }

  // ---- what to judge against
  const t: Targets | undefined = of === 'mix' ? brief?.targets : undefined;
  const picked = t?.profile ? profileById(t.profile) : undefined;
  const fromGenre = !picked && brief?.genre?.length ? profileForGenres(brief.genre) : null;
  const profile = picked ?? fromGenre?.profile ?? PROFILES[0]!;
  const hasOwn = !!t && Object.keys(t).some((k) => k !== 'profile' && k !== 'from');
  const against: Context['against'] = hasOwn
    ? { kind: 'targets', name: t!.from ? `your targets (from ${t!.from})` : 'your targets', from: t!.from ? `measured on ${t!.from}` : 'brief.targets' }
    : picked ? { kind: 'profile', name: profile.name, from: 'brief.targets.profile' }
    : fromGenre ? { kind: 'profile', name: profile.name, from: `brief genre "${fromGenre.word}"` }
    : { kind: 'general', name: 'general', from: brief?.genre?.length ? `no profile matches genre "${brief.genre.join(', ')}"` : 'no genre in the brief' };
  /** Range and where it came from, for a key: own target first, then the profile. */
  const rangeOf = (k: TargetKey): { r: TargetRange; own: boolean } | null => {
    const own = t?.[k];
    if (own) return { r: own, own: true };
    const p = profile.ranges[k];
    return p ? { r: p, own: false } : null;
  };
  /** How much a judgement against a range can be trusted, by source. Built-in profiles are rough: capped. */
  const sourceWeight = (own: boolean): number => (own ? (t?.from ? 0.9 : 1) : against.kind === 'profile' ? 0.7 : 0.5);
  const basisOf = (own: boolean): string => (own ? against.name : `profile ${profile.name} (rough)`);

  // ---- measured
  const L = input.loudness, S = input.stereo, SP = input.spectrum;
  const measured: Measured[] = [];
  const rel: Record<string, number> = {};
  const put = (id: string, value: number | null, unit: string, what: keyof typeof MIN_SECONDS | null, extra?: { cap: number; why: string }) => {
    let r = what ? durationReliability(what, seconds) : 1;
    const why: string[] = [];
    if (extra) { r = Math.min(r, extra.cap); why.push(extra.why); }
    if (what && durationReliability(what, seconds) === 0) why.push(`${MIN_SECONDS[what]!.why}; this is ${seconds.toFixed(1)} s`);
    const caveat = why.length ? why.join('; ') : undefined;
    if (value === null) r = 0;
    rel[id] = r;
    measured.push({ id, value, unit, reliability: round2(r), ...(caveat ? { caveat } : {}) });
  };
  if (L) {
    put('lufs', L.integrated_lufs, 'LUFS', 'lufs', repeating && of === 'mix' ? { cap: 0.8, why: 'the loudness of this passage; a whole song can differ' } : undefined);
    put('true_peak', L.true_peak_dbtp, 'dBTP', null);
    put('lra', L.range_lu, 'LU', 'lra', repeating ? { cap: 0.2, why: `this passage repeats (${repeating_why}): its loudness range says nothing about compression` } : undefined);
    put('crest', L.crest_db, 'dB', 'crest');
  }
  if (S) {
    put('correlation', S.correlation, '', 'stereo');
    put('width', S.width, '× mid', 'stereo');
    put('mono_loss', S.mono_loss_db, 'dB', 'stereo');
  }
  if (SP) {
    put('tilt', SP.tilt_db_per_oct, 'dB/oct', 'spectrum');
    for (const g of Object.keys(GROUPS) as (keyof typeof GROUPS)[]) put(g, groupShare(SP, g), 'dB share', 'spectrum');
  }
  const val = (id: string): number | null => measured.find((m) => m.id === id)?.value ?? null;

  // ---- readings
  const readings: Reading[] = [];
  const say = (r: Reading) => readings.push({ ...r, confidence: round2(clamp01(r.confidence)) });

  // Technical facts: they hold for any style. The brief can't make an inter-sample over 0 dBTP not clip a lossy encode.
  if (L) {
    if (L.integrated_lufs === null && L.sample_peak_dbfs === null) say({ text: 'silent: no signal at all', confidence: 1, stance: 'technical', about: ['lufs'], basis: 'technical' });
    else if (L.integrated_lufs === null) say({ text: 'too quiet or too short to measure integrated loudness', confidence: 0.9, stance: 'technical', about: ['lufs'], basis: 'technical' });
    if (L.true_peak_dbtp !== null && L.true_peak_dbtp > 0) say({ text: `true peak ${fmt(L.true_peak_dbtp, ' dBTP')}: it clips, and will clip again after lossy encoding`, confidence: 0.95, stance: 'technical', about: ['true_peak'], basis: 'technical' });
    else if (L.true_peak_dbtp !== null) {
      const tp = rangeOf('true_peak');
      const lim = tp?.r.max ?? -1;
      if (L.true_peak_dbtp > lim) say({ text: `true peak ${fmt(L.true_peak_dbtp, ' dBTP')}: less headroom than ${fmt(lim, ' dBTP')}; lossy encoding may clip`, confidence: tp?.own ? 0.9 : 0.6, stance: 'technical', about: ['true_peak'], basis: tp?.own ? against.name : 'technical (common delivery limit)' });
    }
  }
  if (S) {
    const r = rel.mono_loss ?? 0;
    if (S.mono_loss_db !== null && S.mono_loss_db < -6 && r > 0) say({ text: `it cancels in mono (${fmt(S.mono_loss_db, ' dB')}): on a mono speaker or club system much of it disappears`, confidence: 0.9 * r, stance: 'technical', about: ['mono_loss'], basis: 'technical' });
    else if (S.correlation !== null && S.correlation < 0 && r > 0) say({ text: `correlation ${fmt(S.correlation)}: more out of phase than in; check it in mono${intent.wants.wide ? ' (the brief asks for width, but this costs mono playback)' : ''}`, confidence: 0.75 * r, stance: 'technical', about: ['correlation'], basis: 'technical' });
    if (S.balance_db !== null && Math.abs(S.balance_db) > 1.5 && r > 0) say({ text: `${S.balance_db > 0 ? 'left' : 'right'} is ${Math.abs(S.balance_db).toFixed(1)} dB louder overall`, confidence: 0.5 * r, stance: 'info', about: ['balance'], basis: 'technical' });
  }
  if (L && of === 'mix' && L.integrated_lufs !== null && L.integrated_lufs > -11 && (rel.lufs ?? 0) > 0) {
    say({ text: `at ${fmt(L.integrated_lufs, ' LUFS')}, services that normalise to −14 LUFS play it about ${(L.integrated_lufs + 14).toFixed(0)} dB quieter`, confidence: 0.9 * (rel.lufs ?? 0), stance: 'info', about: ['lufs'], basis: 'technical' });
  }

  if (of === 'mix') {
    /** Level and crest against a profile of finished masters say less about a mix that may not be mastered yet. */
    const readingsWeight = (k: 'lufs' | 'crest'): number => {
      const v = val(k), ro = rangeOf(k);
      if (v === null || !ro || ro.own) return 1;
      const d = outside(v, ro.r);
      return (k === 'lufs' && d < 0) || (k === 'crest' && d > 0) ? 0.6 : 1;
    };
    /** One reading for a measurement against its range, with trait words that would make the departure intended or warned against. */
    const judge = (k: TargetKey, id: string, describe: (v: number, d: number, r: TargetRange) => string, traits: { below?: string; above?: string } = {}, extraWeight = 1, skip?: 'below' | 'above') => {
      const v = val(id), ro = rangeOf(k);
      const reliability = rel[id] ?? 0;
      if (v === null || !ro || reliability < 0.5) return;
      const d = outside(v, ro.r);
      if (d === 0 || (skip === 'below' && d < 0) || (skip === 'above' && d > 0)) return;
      const margin = 0.4 + 0.6 * clamp01(Math.abs(d) / TOLERANCE[k]);
      const trait = d < 0 ? traits.below : traits.above;
      const base = `${describe(v, d, ro.r)} (${ro.own ? 'your target' : 'usual'}: ${rangeText(ro.r, '')})`;
      const wanted = trait ? intent.wants[trait] : undefined, warned = trait ? intent.avoids[trait] : undefined;
      if (wanted?.length && warned?.length && !ro.own) {
        say({ text: `${base}; the brief both asks for it (${wanted.map((w) => `"${w}"`).join(', ')}) and warns against too much (${warned.map((w) => `"${w}"`).join(', ')}): your call`, confidence: reliability * margin * sourceWeight(false), stance: 'outside', about: [id], basis: `brief: ${trait}, within limits` });
      } else if (wanted?.length && !ro.own) {
        // As sure as the departure itself, no surer: a keyword match is not proof of intent.
        say({ text: `${base}; consistent with the brief's ${wanted.map((w) => `"${w}"`).join(', ')}`, confidence: reliability * margin * sourceWeight(false) * extraWeight, stance: 'intended', about: [id], basis: `brief: ${trait}` });
      } else if (warned?.length) {
        say({ text: `${base}; the brief warns against this (${warned.map((w) => `"${w}"`).join(', ')})`, confidence: reliability * margin * Math.min(1, sourceWeight(ro.own) + 0.2), stance: 'warned', about: [id], basis: `brief: avoid ${trait}` });
      } else {
        say({ text: base, confidence: reliability * margin * sourceWeight(ro.own) * extraWeight, stance: 'outside', about: [id], basis: basisOf(ro.own) });
      }
    };

    // Overall level.
    // Profiles describe finished masters: a mix before mastering is usually quieter, with higher crest. Say so, and trust it less.
    const premaster = ', as a mix before mastering often is (profiles describe finished masters)';
    judge('lufs', 'lufs', (v, d) => `${d > 0 ? 'louder' : 'quieter'} than usual at ${fmt(v, ' LUFS')}${d < 0 && against.kind !== 'targets' ? premaster : ''}`, { above: 'dense', below: 'dynamic' }, readingsWeight('lufs'));

    // Dynamics. A low loudness range alone is "little change in level", never "compressed": that needs crest to agree.
    const crest = val('crest'), crestR = rangeOf('crest');
    const crestLow = crest !== null && crestR && (rel.crest ?? 0) >= 0.5 && outside(crest, crestR.r) < 0;
    judge('lra', 'lra', (v, d) => d < 0
      ? `little change in loudness across the passage (${v.toFixed(1)} LU)${crestLow ? `, and with crest also low (${crest!.toFixed(1)} dB) this is consistent with heavy compression or limiting, or with an arrangement that stays at one level` : ': the arrangement stays at one level; on its own this says nothing about compression'}`
      : `wide changes in loudness (${v.toFixed(1)} LU): quiet parts may get lost on small speakers or in noisy places`, { below: crestLow ? 'dense' : 'steady', above: 'dynamic' });
    judge('crest', 'crest', (v, d) => d < 0
      ? `peaks sit close to the average level (crest ${v.toFixed(1)} dB): heavy limiting, or dense sustained sound such as pads and distorted bass`
      : `peaks stand well above the average (crest ${v.toFixed(1)} dB): punchy and open, but quieter for its peak level${against.kind !== 'targets' ? premaster : ''}`, { below: 'dense', above: 'dynamic' }, readingsWeight('crest'));

    // Width.
    judge('width', 'width', (v) => `very wide: side is ${v.toFixed(1)}× the mid energy`, { above: 'wide', below: 'narrow' });

    // Balance. Shares are zero-sum: a big low end pushes every other band's share down. So report the cause once
    // (tilt, and the low group), and the high group only when it departs further than the tilt explains.
    judge('tilt', 'tilt', (v, d) => d < 0 ? `darker than usual: spectral tilt ${fmt(v, ' dB/oct')} (pink noise is −3)` : `brighter than usual: spectral tilt ${fmt(v, ' dB/oct')} (pink noise is −3)`, { below: 'dark', above: 'bright' });
    judge('low', 'low', (v, d) => d > 0 ? `low end (20–250 Hz) is ${fmt(v, ' dB')} of the energy, more than usual` : `low end (20–250 Hz) is only ${fmt(v, ' dB')} of the energy, less than usual`, { above: 'heavy_low', below: 'light_low' });
    // A lean explains the bands on the far side of it: a dark or sub-heavy mix is short of mids and highs because of
    // it, a bright one short of lows. Report those deficits only when there is no lean to explain them.
    const find = (id: string) => readings.find((r) => r.about.includes(id));
    const lean = (): 'dark' | 'bright' | null => {
      const tiltR = find('tilt'), lowR = find('low'), highR = find('high');
      if ((tiltR && /^darker/.test(tiltR.text)) || (lowR && /more than usual/.test(lowR.text)) || (highR && /^little top end/.test(highR.text))) return 'dark';
      if ((tiltR && /^brighter/.test(tiltR.text)) || (lowR && /less than usual/.test(lowR.text)) || (highR && /^a lot of top end/.test(highR.text))) return 'bright';
      return null;
    };
    const skipFor = (): 'below' | 'above' | undefined => { const l = lean(); return l === 'dark' ? 'below' : l === 'bright' ? 'above' : undefined; };
    if (!find('tilt')) judge('high', 'high', (v, d) => d < 0 ? `little top end: 2–20 kHz is ${fmt(v, ' dB')} of the energy` : `a lot of top end: 2–20 kHz is ${fmt(v, ' dB')} of the energy`, { below: 'dark', above: 'bright' }, 0.8, skipFor());
    judge('low_mid', 'low_mid', (v, d) => d > 0 ? `250–500 Hz is ${fmt(v, ' dB')} of the energy, more than usual: can read as muddy or boxy, or as warmth` : `250–500 Hz is thin (${fmt(v, ' dB')}): can read as hollow, or as clean`, {}, 0.8, skipFor());
    judge('mid', 'mid', (v, d) => d > 0 ? `500 Hz–2 kHz is ${fmt(v, ' dB')} of the energy, more than usual: forward, or honky` : `500 Hz–2 kHz is ${fmt(v, ' dB')}, less than usual: scooped`, {}, 0.8, skipFor());

    // Clashes: an observation about two parts, never a fault: one may be meant to sit under the other.
    const mr = durationReliability('masking', seconds);
    for (const m of (input.masking ?? []).slice(0, 3)) {
      if (m.severity < 0.25 || mr === 0) continue;
      say({ text: `${m.a} and ${m.b} both carry ${m.band} in segments ${ranges(m.segments)} (overlap ${m.severity.toFixed(2)}); fine if one is meant to sit under the other`, confidence: mr * (0.4 + 0.5 * m.severity), stance: 'info', about: ['masking'], basis: 'stems' });
    }
  }

  // Strongest first, technical facts before character.
  const order: Record<Stance, number> = { technical: 0, warned: 1, outside: 2, info: 3, intended: 4 };
  readings.sort((a, b) => order[a.stance] - order[b.stance] || b.confidence - a.confidence);
  return {
    context: { seconds: Math.round(seconds * 10) / 10, bars, repeating, ...(repeating_why ? { repeating_why } : {}), against, intent, of },
    measured,
    readings,
  };
}

/** One line per reading, for compact tool output and plain lists: "[0.82 outside] …". */
export function readingLines(a: Assessment, min = 0): string[] {
  return a.readings.filter((r) => r.confidence >= min).map((r) => `[${r.confidence.toFixed(2)} ${r.stance}] ${r.text}`);
}

/** Targets measured on a recording: the musician's reference, with tolerances around each number. */
export function targetsFrom(name: string, m: { loudness: Loudness; stereo: Stereo; spectrum: Spectrum }): Targets {
  const around = (v: number | null, tol: number): TargetRange | undefined => (v === null ? undefined : { min: Math.round((v - tol) * 10) / 10, max: Math.round((v + tol) * 10) / 10 });
  const out: Record<string, unknown> = {
    from: name,
    lufs: around(m.loudness.integrated_lufs, 1.5),
    lra: m.loudness.range_lu === null ? undefined : around(m.loudness.range_lu, 3),
    crest: around(m.loudness.crest_db, 2),
    tilt: around(m.spectrum.tilt_db_per_oct, 1),
    width: m.stereo.width === null ? undefined : { max: Math.round((m.stereo.width + 0.3) * 100) / 100 },
  };
  // A group's share of the whole can't pass 0 dB.
  for (const g of Object.keys(GROUPS) as (keyof typeof GROUPS)[]) { const r = around(groupShare(m.spectrum, g), g === 'high' ? 3 : 2); out[g] = r && { min: r.min, max: Math.min(0, r.max!) }; }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as Targets;
}
