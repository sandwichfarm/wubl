/**
 * The canonical metric registry: every number an objective (or a person) can ask about, under one id, with the
 * names people use for it, its unit, the directions that make sense for it, the smallest change that is more than
 * measurement noise, and the tolerance that "keep it the same" means by default.
 *
 * Directions are explicit. Nothing is "higher is better" by nature: loudness defaults to *preserve* (a louder
 * version only sounds better because it is louder), and a phrase such as "keep the loudness consistent" or
 * "true peak below -1" is read as preserve or max. Metrics no measure covers are judged by ear.
 */
import type { Direction, Probe } from '@wubl/engine';
import type { Summary } from '../ears.ts';

export interface Metric {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  /** Names and abbreviations people use (lower case, matched as whole words). */
  readonly aliases: readonly string[];
  /** Words in a goal that suggest this metric when no alias is used. */
  readonly hints?: RegExp;
  /** The direction a hint implies when the wording gives none (e.g. "punch" → increase crest). */
  readonly hintDirection?: Direction;
  readonly directions: readonly Direction[];
  /** What "no direction given" means. */
  readonly defaultDirection: Direction;
  /** Smallest change that is more than measurement noise (metric units; % when `relative`). */
  readonly noise: number;
  /** What preserve / target tolerate by default (metric units; % when `relative`). */
  readonly tolerance: number;
  /** Changes are judged in percent of the baseline (frequencies). */
  readonly relative?: boolean;
  /** Needs the stretch before the range (contrast). */
  readonly needsBefore?: boolean;
  readonly about: string;
  measure(now: Summary, before: Summary | null): number | null;
}

const ALL: readonly Direction[] = ['increase', 'decrease', 'preserve', 'target', 'min', 'max', 'range'];
const band = (k: string) => (s: Summary) => s.spectrum.bands[k] ?? null;
const bandWidth = (names: readonly string[]) => (s: Summary) => {
  const bs = s.stereoBands.filter((b) => names.includes(b.band) && b.width !== null);
  if (!bs.length) return null;
  // Energy-weighted across the named bands.
  const w = bs.map((b) => 10 ** ((b.share_db ?? -120) / 10));
  const W = w.reduce((a, x) => a + x, 0);
  return W > 0 ? bs.reduce((a, b, i) => a + b.width! * w[i]!, 0) / W : null;
};

export const METRICS: readonly Metric[] = [
  { id: 'lufs', label: 'integrated loudness', unit: 'LUFS', aliases: ['lufs', 'loudness', 'integrated loudness', 'integrated lufs', 'overall level'], hints: /loud|energy|intens/i,
    directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'BS.1770 integrated loudness of the master. Louder always sounds "better" at first: compare at matched loudness, and prefer preserve or a target over increase.',
    measure: (s) => s.loudness.integrated_lufs },
  { id: 'short_term_max', label: 'short-term max loudness', unit: 'LUFS', aliases: ['short-term max', 'short term', 'short-term loudness', 'max short-term'], directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Loudest 3 s window.',
    measure: (s) => s.loudness.short_term_max_lufs },
  { id: 'true_peak', label: 'true peak', unit: 'dBTP', aliases: ['true peak', 'truepeak', 'tp', 'dbtp', 'peak', 'peaks', 'headroom', 'ceiling', 'clipping'], hints: /headroom|clip/i, hintDirection: 'max',
    directions: ['decrease', 'preserve', 'target', 'max', 'range'], defaultDirection: 'max', noise: 0.1, tolerance: 0.5, about: 'Oversampled peak. Default asks for at most −1 dBTP.',
    measure: (s) => s.loudness.true_peak_dbtp },
  { id: 'crest', label: 'crest factor', unit: 'dB', aliases: ['crest', 'crest factor', 'crest_db', 'peak to rms', 'peak-to-rms', 'par', 'papr'], hints: /transient|punch|attack|snap|clarity of (the )?(drums|hits)/i, hintDirection: 'increase',
    directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Peak over RMS. Higher: peaks stand out (punch, transients); lower: dense or limited.',
    measure: (s) => s.loudness.crest_db },
  { id: 'lra', label: 'loudness range', unit: 'LU', aliases: ['lra', 'loudness range', 'dynamic range', 'dynamics', 'range'], hints: /dynamic|breath/i, hintDirection: 'increase',
    directions: ALL, defaultDirection: 'preserve', noise: 0.5, tolerance: 1.5, about: 'EBU Tech 3342 macro-dynamics: needs 30 s or more of changing material to mean anything.',
    measure: (s) => s.loudness.range_lu },
  { id: 'contrast', label: 'contrast with the preceding stretch', unit: 'LU', aliases: ['contrast', 'section contrast', 'lift', 'contrast_lu'], hints: /contrast|than the (build|verse|intro|previous|preceding)|preceding|lift|drop.*(hit|land)/i, hintDirection: 'increase',
    directions: ALL, defaultDirection: 'increase', noise: 0.3, tolerance: 1, needsBefore: true, about: 'Integrated loudness of the range minus the same length before it.',
    measure: (s, b) => (b && s.loudness.integrated_lufs !== null && b.loudness.integrated_lufs !== null ? s.loudness.integrated_lufs - b.loudness.integrated_lufs : null) },
  { id: 'width', label: 'stereo width (full band)', unit: '× mid', aliases: ['width', 'stereo width', 'stereo', 'side/mid', 'side to mid'], hints: /stereo|width|wide|expan|spacious/i, hintDirection: 'increase',
    directions: ALL, defaultDirection: 'preserve', noise: 0.02, tolerance: 0.05, about: 'Side over mid energy over the whole spectrum: dominated by the loudest bands (usually mono low end). Use width_high / width_mid to see what panning did.',
    measure: (s) => s.stereo.width },
  { id: 'width_low', label: 'stereo width below 250 Hz', unit: '× mid', aliases: ['low width', 'bass width', 'width_low', 'low-end width', 'mono bass'], hints: /mono (low|bass)|low.?end.*(mono|width)/i, hintDirection: 'max',
    directions: ALL, defaultDirection: 'max', noise: 0.02, tolerance: 0.05, about: 'Side over mid in sub + bass. Default asks for at most 0.1: low end should stay near mono for clubs and phones.',
    measure: bandWidth(['sub', 'bass']) },
  { id: 'width_mid', label: 'stereo width 250 Hz–4 kHz', unit: '× mid', aliases: ['mid width', 'width_mid', 'midrange width'], directions: ALL, defaultDirection: 'preserve', noise: 0.02, tolerance: 0.05, about: 'Side over mid in low_mid, mid and high_mid: where panned instruments and vocals live.',
    measure: bandWidth(['low_mid', 'mid', 'high_mid']) },
  { id: 'width_high', label: 'stereo width above 4 kHz', unit: '× mid', aliases: ['high width', 'width_high', 'top width', 'air width'], directions: ALL, defaultDirection: 'preserve', noise: 0.02, tolerance: 0.05, about: 'Side over mid in presence and air.',
    measure: bandWidth(['presence', 'air']) },
  { id: 'correlation', label: 'stereo correlation', unit: '', aliases: ['correlation', 'phase', 'phase correlation', 'stereo correlation'], directions: ALL, defaultDirection: 'min', noise: 0.02, tolerance: 0.05, about: 'L/R correlation, −1..1. Default asks for at least 0 (no net cancellation).',
    measure: (s) => s.stereo.correlation },
  { id: 'mono_loss', label: 'mono fold-down loss', unit: 'dB', aliases: ['mono loss', 'mono compatibility', 'mono_loss', 'mono fold-down', 'mono'], hints: /mono.?compat|in mono|phone speaker/i, hintDirection: 'min',
    directions: ALL, defaultDirection: 'min', noise: 0.2, tolerance: 0.5, about: 'Level of (L+R)/2 against the channels: 0 mono, about −3 uncorrelated, lower cancels. Default asks for at least −3 dB.',
    measure: (s) => s.stereo.mono_loss_db },
  { id: 'centroid', label: 'spectral centroid', unit: 'Hz', aliases: ['centroid', 'spectral centroid', 'brightness', 'tone', 'darkness'], hints: /bright|air|sparkle|presence|dark|warm|mellow/i,
    directions: ALL, defaultDirection: 'preserve', noise: 2, tolerance: 10, relative: true, about: 'Centre of mass of the spectrum: up is brighter, down darker. Changes judged in % of the baseline.',
    measure: (s) => s.spectrum.centroid_hz },
  { id: 'tilt', label: 'spectral tilt', unit: 'dB/oct', aliases: ['tilt', 'spectral tilt', 'slope'], directions: ALL, defaultDirection: 'preserve', noise: 0.1, tolerance: 0.5, about: 'Slope of the spectrum (pink −3; mixes usually −4 to −6).',
    measure: (s) => s.spectrum.tilt_db_per_oct },
  { id: 'sub', label: 'sub share (20–60 Hz)', unit: 'dB', aliases: ['sub', 'sub level', 'sub_db', 'sub share'], hints: /\bsub\b|weight|low end|bass (level|power)/i, hintDirection: 'increase', directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Band share of the total energy.', measure: band('sub') },
  { id: 'bass', label: 'bass share (60–250 Hz)', unit: 'dB', aliases: ['bass', 'bass share', 'bass_db', 'bass level'], directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Band share of the total energy.', measure: band('bass') },
  { id: 'low_mid', label: 'low-mid share (250–500 Hz)', unit: 'dB', aliases: ['low mid', 'low-mid', 'low_mid', 'low_mid_db', 'mud', 'boxiness'], hints: /mud|boxy|low.?mid/i, hintDirection: 'decrease', directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Band share of the total energy.', measure: band('low_mid') },
  { id: 'mid', label: 'mid share (500 Hz–2 kHz)', unit: 'dB', aliases: ['mid', 'mids', 'mid share', 'mid_db'], directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Band share of the total energy.', measure: band('mid') },
  { id: 'high_mid', label: 'high-mid share (2–4 kHz)', unit: 'dB', aliases: ['high mid', 'high-mid', 'high_mid', 'high_mid_db', 'harshness'], hints: /harsh|sibil|edgy/i, hintDirection: 'decrease', directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Band share of the total energy.', measure: band('high_mid') },
  { id: 'presence', label: 'presence share (4–6 kHz)', unit: 'dB', aliases: ['presence', 'presence_db'], directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Band share of the total energy.', measure: band('presence') },
  { id: 'air', label: 'air share (6–20 kHz)', unit: 'dB', aliases: ['air', 'air_db', 'top end'], directions: ALL, defaultDirection: 'preserve', noise: 0.3, tolerance: 1, about: 'Band share of the total energy.', measure: band('air') },
  { id: 'low_masking', label: 'low-end masking', unit: '0..1', aliases: ['low masking', 'low_masking', 'low-end masking', 'kick bass masking'], hints: /low.?(end|freq).*(separ|clar|defin)|separation.*(low|bass|kick)|kick.*bass|bass.*kick/i, hintDirection: 'decrease',
    directions: ['decrease', 'preserve', 'max', 'target', 'range'], defaultDirection: 'decrease', noise: 0.05, tolerance: 0.05,
    about: 'Worst perceptual clash in sub or bass (time-resolved: simultaneous activity, level gap, attacks together). Uncalibrated: compare versions.',
    measure: (s) => s.maskingInTime.filter((m) => m.band === 'sub' || m.band === 'bass').reduce((a, m) => Math.max(a, m.perceptual), 0) },
  { id: 'masking', label: 'masking (any band)', unit: '0..1', aliases: ['masking', 'clash', 'clashes'], directions: ['decrease', 'preserve', 'max', 'target', 'range'], defaultDirection: 'decrease', noise: 0.05, tolerance: 0.05,
    about: 'Worst perceptual clash in any band (time-resolved). Uncalibrated: compare versions.',
    measure: (s) => s.maskingInTime.reduce((a, m) => Math.max(a, m.perceptual), 0) },
];

/** Legacy probe ids (objectives saved before the registry) → metric ids. */
const LEGACY: Readonly<Record<string, string>> = { contrast_lu: 'contrast', crest_db: 'crest', lra_lu: 'lra', centroid_hz: 'centroid', high_mid_db: 'high_mid', low_mid_db: 'low_mid', sub_db: 'sub', centroid: 'centroid', loudness: 'lufs' };

export const metricById = (id: string): Metric | undefined => METRICS.find((m) => m.id === id) ?? METRICS.find((m) => m.id === LEGACY[id]);

const norm = (s: string) => s.toLowerCase().replace(/[_-]/g, ' ').replace(/\s+/g, ' ').trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The metric a name or phrase stands for: an exact id or alias, an alias as whole words (longest first), then a hint. */
export function resolveMetric(text: string): { metric: Metric; how: 'id' | 'alias' | 'hint' } | null {
  const t = norm(text);
  const exact = METRICS.find((m) => m.id === t.replace(/ /g, '_') || m.aliases.some((a) => norm(a) === t));
  if (exact) return { metric: exact, how: exact.id === t.replace(/ /g, '_') ? 'id' : 'alias' };
  const legacy = LEGACY[t.replace(/ /g, '_')];
  if (legacy) return { metric: metricById(legacy)!, how: 'id' };
  let best: { metric: Metric; len: number } | null = null;
  for (const m of METRICS) for (const a of m.aliases) {
    const na = norm(a);
    if (na.length > (best?.len ?? 0) && new RegExp(`(^|\\W)${escape(na)}(\\W|$)`).test(t)) best = { metric: m, len: na.length };
  }
  if (best) return { metric: best.metric, how: 'alias' };
  const hinted = METRICS.find((m) => m.hints?.test(text));
  return hinted ? { metric: hinted, how: 'hint' } : null;
}

const NUM = '(-?\\d+(?:\\.\\d+)?)';
/** A direction (and numbers) read from the wording, if it states one. */
export function directionFromWords(text: string): Pick<Probe, 'direction' | 'target' | 'min' | 'max' | 'tolerance'> | null {
  const t = text.toLowerCase();
  let m: RegExpMatchArray | null;
  if ((m = t.match(new RegExp(`between ${NUM}\\s*\\S*\\s*and ${NUM}`)))) { const a = Number(m[1]), b = Number(m[2]); return { direction: 'range', min: Math.min(a, b), max: Math.max(a, b) }; }
  if ((m = t.match(new RegExp(`${NUM}\\s*(?:to|–|\\.\\.)\\s*${NUM}`))) && /range|between|from/.test(t)) { const a = Number(m[1]), b = Number(m[2]); return { direction: 'range', min: Math.min(a, b), max: Math.max(a, b) }; }
  if ((m = t.match(new RegExp(`(?:at most|no more than|below|under|max(?:imum)?|ceiling(?: of)?|<=?|not above|not over)\\s*${NUM}`)))) return { direction: 'max', max: Number(m[1]) };
  if ((m = t.match(new RegExp(`(?:at least|no less than|above|over|min(?:imum)?|>=?|not below)\\s*${NUM}`)))) return { direction: 'min', min: Number(m[1]) };
  if ((m = t.match(new RegExp(`(?:around|about|target(?: of)?|aim(?: for)?|at|=|≈|~)\\s*${NUM}(?:\\s*(?:±|\\+/-|\\+-)\\s*(\\d+(?:\\.\\d+)?))?`)))) return { direction: 'target', target: Number(m[1]), ...(m[2] ? { tolerance: Number(m[2]) } : {}) };
  if (/\b(keep|maintain|preserv|consistent|steady|same|unchanged|stable|match(ing)? the|don'?t change|do not change|hold)/.test(t)) return { direction: 'preserve' };
  if (/\b(more|increase|raise|boost|louder|wider|widen|expan|brighter|higher|add|stronger|bigger|improve)/.test(t)) return { direction: 'increase' };
  if (/\b(less|reduce|decrease|lower|cut|quieter|narrower|darker|tame|remove|fewer|smaller|avoid)/.test(t)) return { direction: 'decrease' };
  return null;
}

/** A criterion as an agent may give it: a phrase, or structured. */
export interface CriterionSpec {
  readonly text?: string;
  readonly metric?: string;
  readonly direction?: Direction;
  readonly target?: number;
  readonly min?: number;
  readonly max?: number;
  readonly tolerance?: number;
  readonly threshold?: number;
  readonly weight?: number;
}

/** Defaults that make a bare min / max meaningful. */
const DEFAULT_BOUND: Readonly<Record<string, Pick<Probe, 'min' | 'max'>>> = { true_peak: { max: -1 }, width_low: { max: 0.1 }, correlation: { min: 0 }, mono_loss: { min: -3 } };

/** Resolve a criterion to a probe: which metric, which direction (given, from the wording, or the metric's default), bounds and tolerances. */
export function criterionFor(spec: string | CriterionSpec): Probe & { unknown?: string } {
  const s: CriterionSpec = typeof spec === 'string' ? { text: spec } : spec;
  const text = (s.text ?? s.metric ?? '').trim();
  const r = s.metric ? (metricById(s.metric) ? { metric: metricById(s.metric)!, how: 'id' as const } : resolveMetric(s.metric)) : resolveMetric(text);
  if (!r) return { text, probe: 'judged', ...(s.weight !== undefined ? { weight: s.weight } : {}), ...(s.metric ? { unknown: s.metric } : {}) };
  const m = r.metric;
  const words = s.direction ? null : directionFromWords(text);
  // The wording first ("keep", "below -1", "more"), then what a hint word implies ("punch" → more crest), then the metric's default.
  const hinted = !!m.hintDirection && !!m.hints?.test(text);
  const direction: Direction = s.direction ?? words?.direction ?? (hinted ? m.hintDirection! : m.defaultDirection);
  const from: Probe['from'] = s.direction ? 'given' : words?.direction || hinted ? 'wording' : 'default';
  const bound = DEFAULT_BOUND[m.id] ?? {};
  const out: Probe = {
    text: text || m.id, probe: m.id, unit: m.unit, direction, from,
    ...(direction === 'max' ? { max: s.max ?? words?.max ?? bound.max } : {}),
    ...(direction === 'min' ? { min: s.min ?? words?.min ?? bound.min } : {}),
    ...(direction === 'range' ? { min: s.min ?? words?.min, max: s.max ?? words?.max } : {}),
    ...(direction === 'target' ? { target: s.target ?? words?.target } : {}),
    ...(s.tolerance ?? words?.tolerance) !== undefined ? { tolerance: s.tolerance ?? words?.tolerance } : {},
    ...(s.threshold !== undefined ? { threshold: s.threshold } : {}),
    ...(s.weight !== undefined ? { weight: s.weight } : {}),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as Probe;
}

/** Problems with a resolved criterion: a direction the metric does not support, or a bound that is missing. */
export function criterionProblem(p: Probe): string | null {
  if (p.probe === 'judged') return null;
  const m = metricById(p.probe);
  if (!m) return `unknown metric ${p.probe}`;
  const d = p.direction;
  if (d && !m.directions.includes(d)) return `${m.id} cannot be asked to ${d} (valid: ${m.directions.join(', ')})`;
  if (d === 'target' && p.target === undefined) return `${p.text}: a target needs a value (target: n)`;
  if (d === 'min' && p.min === undefined) return `${p.text}: min needs a value`;
  if (d === 'max' && p.max === undefined) return `${p.text}: max needs a value`;
  if (d === 'range' && (p.min === undefined || p.max === undefined)) return `${p.text}: a range needs min and max`;
  return null;
}

/** The registry as the agent and the docs read it. */
export const metricsTable = () => METRICS.map((m) => ({
  id: m.id, label: m.label, unit: m.unit, aliases: m.aliases, directions: m.directions, default_direction: m.defaultDirection,
  noise: m.relative ? `${m.noise} %` : m.noise, default_tolerance: m.relative ? `${m.tolerance} %` : m.tolerance, about: m.about,
}));

// ---------------------------------------------------------------- reading a result

export type Verdict = 'improved' | 'regressed' | 'within noise' | 'held' | 'drifted' | 'met' | 'not met' | 'closer' | 'further' | 'unmeasured';

export interface Reading {
  readonly verdict: Verdict;
  /** −1..1: how this iteration stands on this criterion (1 = what was asked; 0 = no meaningful change). */
  readonly score: number;
  /** The change from the baseline in the metric's units (or %, relative metrics). */
  readonly change: number | null;
  readonly says: string;
}

const fmt = (x: number, unit: string) => `${Math.round(x * 100) / 100}${unit ? ` ${unit}` : ''}`;

/** How a value stands against what the criterion asked, given the baseline. */
export function readCriterion(p: Probe, base: number | null, now: number | null): Reading {
  const m = metricById(p.probe);
  if (!m || now === null || now === undefined) return { verdict: 'unmeasured', score: 0, change: null, says: 'not measurable on this render' };
  const d = p.direction ?? (p.better === 'up' ? 'increase' : p.better === 'down' ? 'decrease' : m.defaultDirection);
  const change = base === null || base === undefined ? null : m.relative ? (base === 0 ? null : ((now - base) / Math.abs(base)) * 100) : now - base;
  const unit = m.relative ? '%' : m.unit;
  const noise = Math.max(m.noise, p.threshold ?? 0);
  const tol = p.tolerance ?? m.tolerance;
  const ch = change === null ? null : Math.round(change * 100) / 100;
  switch (d) {
    case 'increase': case 'decrease': {
      if (change === null) return { verdict: 'unmeasured', score: 0, change: null, says: 'no baseline to compare with' };
      const sign = d === 'increase' ? 1 : -1;
      if (Math.abs(change) <= noise) return { verdict: 'within noise', score: 0, change: ch, says: `moved ${fmt(change, unit)}: within ${fmt(noise, unit)}, not a real change` };
      const good = Math.sign(change) === sign;
      return { verdict: good ? 'improved' : 'regressed', score: good ? 1 : -1, change: ch, says: `${good ? 'moved the asked way' : 'moved against what was asked'}: ${change > 0 ? '+' : ''}${fmt(change, unit)}` };
    }
    case 'preserve': {
      if (change === null) return { verdict: 'unmeasured', score: 0, change: null, says: 'no baseline to compare with' };
      const ok = Math.abs(change) <= tol;
      return { verdict: ok ? 'held' : 'drifted', score: ok ? 1 : -1, change: ch, says: `${ok ? 'held' : 'drifted'}: ${change > 0 ? '+' : ''}${fmt(change, unit)} (tolerance ±${fmt(tol, unit)})` };
    }
    case 'target': {
      const t = p.target!;
      const off = Math.abs(now - t), before = base === null ? null : Math.abs(base - t);
      if (off <= tol) return { verdict: 'met', score: 1, change: ch, says: `${fmt(now, m.unit)}: within ±${fmt(tol, m.unit)} of ${fmt(t, m.unit)}` };
      if (before !== null && before - off > m.noise) return { verdict: 'closer', score: 0.5, change: ch, says: `${fmt(off, m.unit)} from ${fmt(t, m.unit)} (was ${fmt(before, m.unit)})` };
      if (before !== null && off - before > m.noise) return { verdict: 'further', score: -1, change: ch, says: `${fmt(off, m.unit)} from ${fmt(t, m.unit)} (was ${fmt(before, m.unit)})` };
      return { verdict: 'not met', score: -0.5, change: ch, says: `${fmt(off, m.unit)} from ${fmt(t, m.unit)}` };
    }
    case 'min': case 'max': case 'range': {
      const lo = d === 'max' ? -Infinity : p.min!, hi = d === 'min' ? Infinity : p.max!;
      const ok = now >= lo && now <= hi;
      const bound = d === 'min' ? `≥ ${fmt(lo, m.unit)}` : d === 'max' ? `≤ ${fmt(hi, m.unit)}` : `${fmt(lo, '')}…${fmt(hi, m.unit)}`;
      return { verdict: ok ? 'met' : 'not met', score: ok ? 1 : -1, change: ch, says: `${fmt(now, m.unit)} (${bound})` };
    }
  }
}

/** A judged criterion: "better / same / worse: why" → a score, so ears count beside numbers. */
export function readJudgement(s: string | undefined): Reading | null {
  if (!s) return null;
  const t = s.trim().toLowerCase();
  const v = /^(much )?better|^improved|^yes|^met/.test(t) ? 1 : /^(much )?worse|^regress|^no\b|^lost/.test(t) ? -1 : /^same|^no change|^unchanged|^held|^kept/.test(t) ? 0 : null;
  if (v === null) return { verdict: 'unmeasured', score: 0, change: null, says: `by ear: ${s}` };
  return { verdict: v > 0 ? 'improved' : v < 0 ? 'regressed' : 'within noise', score: v, change: null, says: `by ear: ${s}` };
}
