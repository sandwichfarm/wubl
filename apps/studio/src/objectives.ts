/**
 * Production objectives, the measuring half: which probe stands for each criterion ("transient clarity" → crest
 * factor) and each thing to preserve ("main melody" → the lead track's notes), and taking those measurements
 * from a render and a project. Criteria resolve through the metric registry (analysis/metrics.ts) with an explicit
 * direction; criteria no metric covers are left to the agent's ears (`judged`). Numbers are evidence for a musical
 * judgement: the report advises (met, trade-offs, stalled) but never picks a winner.
 */
import { contextOf, directionOf, TICKS_PER_BAR, withoutContext, type Objective, type Probe, type Project, type Track } from '@wubl/engine';
import { criterionFor, metricById, readCriterion, readJudgement, resolveMetric, type CriterionSpec, type Reading } from './analysis/metrics.ts';
import type { Summary } from './ears.ts';

interface Rule { readonly re: RegExp; readonly probe: string }

/** Things to preserve that live in the project rather than the render. `track:<role words>` probes find the track by role, motif or name. */
const PRESERVE: readonly Rule[] = [
  { re: /melod|lead|hook|motif|theme|topline/i, probe: 'notes:lead melody hook motif topline' },
  { re: /bass.*(character|sound|tone|timbre|patch)|(character|sound|tone|timbre).*bass/i, probe: 'sound:bass sub 808' },
  { re: /bass ?line|bass notes/i, probe: 'notes:bass sub 808' },
  { re: /drum|groove|rhythm|beat/i, probe: 'notes:drums drum perc beat' },
  { re: /chord|harmon|progression/i, probe: 'notes:chords keys pad harmony' },
  { re: /tempo|bpm|speed/i, probe: 'tempo' },
];
/** Words that mean the tone (centroid) when nothing more specific matches. */
const TONE = /dark|bright|tone|colou?r|timbre|mood|warm/i;

/** The probe a criterion is measured by (a metric from the registry, with its direction), or `judged` (the agent listens). */
export function criterionProbe(spec: string | CriterionSpec): Probe {
  const { unknown: _u, ...p } = criterionFor(spec);
  if (p.probe === 'centroid' && p.from === 'default' && typeof spec === 'string') {
    if (/dark|warm|mellow/i.test(spec)) return { ...p, direction: 'decrease', from: 'wording' };
    if (/bright|air|sparkle|presence/i.test(spec)) return { ...p, direction: 'increase', from: 'wording' };
  }
  return p;
}

/**
 * The probe a preserve item is watched by: notes, sound or tempo from the project; else a metric from the registry
 * (held within its tolerance); else `judged`. "Darkness" may get darker and "brightness" brighter: only the other
 * way breaks it (`better` says which way is free).
 */
export function preserveProbe(spec: string | CriterionSpec): Probe {
  const text = typeof spec === 'string' ? spec : (spec.text ?? spec.metric ?? '');
  const tol = typeof spec === 'string' ? undefined : spec.tolerance;
  const r = typeof spec === 'string' || !spec.metric ? PRESERVE.find((c) => c.re.test(text)) : undefined;
  if (r) return { text, probe: r.probe };
  const m = typeof spec !== 'string' && spec.metric ? metricById(spec.metric) : resolveMetric(text)?.metric ?? (TONE.test(text) ? metricById('centroid') : undefined);
  if (!m) return { text, probe: 'judged' };
  const free = m.id === 'centroid' ? (/dark|warm|mellow/i.test(text) ? { better: 'down' as const } : /bright/i.test(text) ? { better: 'up' as const } : {}) : {};
  return { text, probe: m.id, unit: m.relative ? '%' : m.unit, direction: 'preserve', tolerance: tol ?? m.tolerance, ...free };
}

/** A track by role, motif or name words. */
export function trackFor(p: Project, words: string): Track | null {
  const ws = words.split(' ');
  const c = contextOf(p);
  const byRole = p.tracks.find((t) => ws.some((w) => (c.roles?.[t.id] ?? '').toLowerCase().includes(w)));
  if (byRole) return byRole;
  if (ws.includes('melody')) { const m = c.motifs?.[0]; const t = m && p.tracks.find((x) => x.id === m.track); if (t) return t; }
  const named = p.tracks.find((t) => ws.some((w) => t.name.toLowerCase().includes(w)) || ws.some((w) => (t.instrument?.kind ?? '').includes(w)));
  if (named) return named;
  // A melody with no role, motif or name: the monophonic-leaning pitched track that sits highest.
  if (ws.includes('melody')) {
    let best: Track | null = null, top = -1;
    for (const t of p.tracks) {
      if (!t.instrument || t.instrument.kind === 'drums' || /drum|kit|perc|beat/i.test(t.name)) continue;
      const ns = t.slots.flatMap((c) => (c && !c.audio ? c.notes : []));
      if (ns.length < 4) continue;
      const mean = ns.reduce((a, n) => a + n.pitch, 0) / ns.length;
      if (mean > top) { top = mean; best = t; }
    }
    return best;
  }
  return null;
}

const notesKey = (t: Track) => t.slots.map((c) => (c ? c.notes.map((n) => `${n.tick}:${n.pitch}:${n.dur}`).join(',') : '')).join('|');
const notesOf = (t: Track) => new Set(t.slots.flatMap((c, s) => (c ? c.notes.map((n) => `${s}:${n.tick}:${n.pitch}:${n.dur}`) : [])));

/** 0 when unchanged; else the share of notes added or removed (0..1). */
function notesDrift(a: Track, b: Track): number {
  if (notesKey(a) === notesKey(b)) return 0;
  const x = notesOf(a), y = notesOf(b);
  let diff = 0;
  for (const n of x) if (!y.has(n)) diff++;
  for (const n of y) if (!x.has(n)) diff++;
  return Math.round((diff / Math.max(1, x.size + y.size)) * 100) / 100;
}

/** Number of instrument params changed (plus 100 if the instrument itself changed). */
function soundDrift(a: Track, b: Track): number {
  if (!a.instrument || !b.instrument) return a.instrument === b.instrument ? 0 : 100;
  if (a.instrument.kind !== b.instrument.kind) return 100;
  const keys = new Set([...Object.keys(a.instrument.params), ...Object.keys(b.instrument.params)]);
  let n = 0;
  for (const k of keys) if (a.instrument.params[k] !== b.instrument.params[k]) n++;
  const fx = JSON.stringify(a.effects.map((e) => [e.kind, e.params])) === JSON.stringify(b.effects.map((e) => [e.kind, e.params])) ? 0 : 1;
  return n + fx;
}

const r2 = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);

/** Measure every criterion on a render (and the stretch before it, for contrast). */
export function measureCriteria(criteria: readonly Probe[], now: Summary, before: Summary | null): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const c of criteria) {
    const m = c.probe === 'judged' ? undefined : metricById(c.probe);
    out[c.text] = m ? r2(m.measure(now, before)) : null;
  }
  return out;
}

const isMetric = (probe: string) => !!metricById(probe) && !probe.includes(':') && probe !== 'tempo';

/** The value each render-measured preserve item has now (notes, sound and tempo come from the project instead). */
export function measureKeep(keep: readonly Probe[], now: Summary): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const k of keep) out[k.text] = isMetric(k.probe) ? r2(metricById(k.probe)!.measure(now, null)) : null;
  return out;
}

/**
 * How far each preserve item moved from the baseline: notes (share changed) and sound (params changed), 0 when
 * untouched; metrics in their units (% for relative ones such as the centroid); tempo in BPM. Null when it cannot
 * be told (no such track, or judged).
 */
export function driftOf(keep: readonly Probe[], base: Project, now: Project, baseVals: Record<string, number | null>, nowVals: Record<string, number | null>): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const k of keep) {
    const [kind, words = ''] = k.probe.split(':') as [string, string?];
    if (kind === 'notes' || kind === 'sound') {
      const a = trackFor(base, words), b = a ? now.tracks.find((t) => t.id === a.id) ?? null : null;
      out[k.text] = a && b ? (kind === 'notes' ? notesDrift(a, b) : soundDrift(a, b)) : null;
    } else if (kind === 'tempo') out[k.text] = now.bpm - base.bpm;
    else if (isMetric(k.probe)) {
      const m = metricById(k.probe)!, a = baseVals[k.text], b = nowVals[k.text];
      out[k.text] = a === null || a === undefined || b === null || b === undefined ? null
        : m.relative ? (a === 0 ? null : Math.round(((b - a) / Math.abs(a)) * 1000) / 10) : r2(b - a);
    } else out[k.text] = null;
  }
  return out;
}

/** Whether a drift still keeps the thing: notes, sound and tempo untouched; a metric within its tolerance (either way, or only the way that breaks it when one way is free). */
export function kept(probe: string | Probe, drift: number | null): boolean | null {
  if (drift === null) return null;
  const p: Probe = typeof probe === 'string' ? { text: '', probe } : probe;
  const kind = p.probe.split(':')[0]!;
  if (kind === 'notes' || kind === 'sound' || kind === 'tempo') return drift === 0;
  const m = metricById(p.probe);
  if (!m) return null;
  const tol = p.tolerance ?? m.tolerance;
  // Legacy probes (saved before the registry): darker keeps darkness.
  if (p.probe === 'centroid' && typeof probe === 'string') return drift <= tol;
  if (p.better === 'down') return drift <= tol;
  if (p.better === 'up') return drift >= -tol;
  return Math.abs(drift) <= tol;
}

/** The bars before a range of the same length (for contrast), or null at the start of the song. */
export function precedingBars(p: Project, range: { section?: string; bars?: readonly [number, number] }): [number, number] | null {
  let from: number, to: number;
  if (range.section) {
    const ss = [...(contextOf(p).sections ?? [])].sort((a, b) => a.startTick - b.startTick);
    const i = ss.findIndex((s) => s.name.toLowerCase() === range.section!.toLowerCase());
    if (i <= 0) return null;
    const prev = ss[i - 1]!;
    return [Math.floor(prev.startTick / TICKS_PER_BAR) + 1, Math.floor((prev.startTick + prev.lengthTicks - 1) / TICKS_PER_BAR) + 1];
  }
  if (!range.bars) return null;
  [from, to] = range.bars;
  const len = to - from + 1;
  return from - len >= 1 ? [from - len, from - 1] : from > 1 ? [1, from - 1] : null;
}

/** A project snapshot without its context (what an iteration keeps). */
export const snapshot = (p: Project): Project => withoutContext(p);

const delta = (a: number | null | undefined, b: number | null | undefined) => (a === null || a === undefined || b === null || b === undefined ? null : Math.round((b - a) * 100) / 100);

/** What a criterion asks, in words: "increase crest (from the wording)", "true_peak ≤ -1 dBTP". */
export function asks(c: Probe): string {
  if (c.probe === 'judged') return 'your ears (judged)';
  const m = metricById(c.probe);
  const d = directionOf(c) ?? m?.defaultDirection ?? 'preserve';
  const u = c.unit ?? m?.unit ?? '';
  const tol = c.tolerance ?? m?.tolerance;
  const pct = m?.relative ? '%' : u;
  const what = d === 'target' ? `target ${c.target} ${u} ±${tol} ${pct}` : d === 'min' ? `at least ${c.min} ${u}` : d === 'max' ? `at most ${c.max} ${u}` : d === 'range' ? `between ${c.min} and ${c.max} ${u}` : d === 'preserve' ? `preserve (±${tol} ${pct})` : `${d}${c.threshold ? ` by more than ${c.threshold} ${pct}` : ''}`;
  return `${m?.id ?? c.probe} (${m?.label ?? ''}${u ? `, ${u}` : ''}): ${what.replace(/\s+/g, ' ').trim()}${c.from ? ` [direction ${c.from === 'default' ? "is the metric's default" : c.from === 'wording' ? 'read from the wording' : 'given'}]` : ''}`;
}

/** Each iteration's reading of every criterion, measured and judged. */
function readings(o: Objective, it: Objective['iterations'][number]): Record<string, Reading> {
  const out: Record<string, Reading> = {};
  for (const c of o.criteria) {
    const r = c.probe === 'judged' ? readJudgement(it.judged?.[c.text]) : readCriterion(c, o.baseline.measures[c.text] ?? null, it.measures[c.text] ?? null);
    // A measured criterion can also be judged by ear: the ear is kept beside the number, never instead of it.
    if (r) out[c.text] = r;
  }
  return out;
}

/** Weighted score −1..1 of one iteration over every criterion that has a reading (judged ones included). */
function scoreOf(o: Objective, rs: Record<string, Reading>): number | null {
  let s = 0, w = 0;
  for (const c of o.criteria) {
    const r = rs[c.text];
    if (!r || r.verdict === 'unmeasured') continue;
    const wt = c.weight ?? 1;
    s += wt * r.score; w += wt;
  }
  return w > 0 ? Math.round((s / w) * 100) / 100 : null;
}

/** Whether nothing measurable moved beyond its noise floor from the previous iteration (or the baseline). */
function stalled(o: Objective, i: number): boolean {
  const it = o.iterations[i]!, prev = i > 0 ? o.iterations[i - 1]!.measures : o.baseline.measures;
  const measured = o.criteria.filter((c) => c.probe !== 'judged');
  if (!measured.length) return false;
  return measured.every((c) => {
    const m = metricById(c.probe);
    const a = prev[c.text], b = it.measures[c.text];
    if (!m || a === null || a === undefined || b === null || b === undefined) return true;
    const d = m.relative ? (a === 0 ? 0 : ((b - a) / Math.abs(a)) * 100) : b - a;
    return Math.abs(d) <= Math.max(m.noise, c.threshold ?? 0);
  }) && !Object.keys(it.judged ?? {}).some((k) => (readJudgement(it.judged![k])?.score ?? 0) !== 0);
}

/**
 * Advice from the evidence, never a choice: what was met, what traded off against what, which preserve items
 * broke, and whether it is time to stop (everything asked is met and kept, or nothing has moved for `patience`
 * iterations).
 */
export function advise(o: Objective): { scores: (number | null)[]; trade_offs: string[]; advice: string[] } {
  const scores = o.iterations.map((it) => scoreOf(o, readings(o, it)));
  const trade: string[] = [], advice: string[] = [];
  const last = o.iterations.at(-1);
  if (!last) return { scores, trade_offs: trade, advice: ['change something, then objective iterate'] };
  const rs = readings(o, last);
  const up = o.criteria.filter((c) => (rs[c.text]?.score ?? 0) > 0).map((c) => c.text);
  const down = o.criteria.filter((c) => (rs[c.text]?.score ?? 0) < 0).map((c) => c.text);
  if (up.length && down.length) trade.push(`iteration ${last.n}: ${up.join(', ')} went the asked way, but ${down.join(', ')} went against it: weigh them (weight: n per criterion) or judge by ear`);
  const broken = o.keep.filter((k) => k.probe !== 'judged' && kept(k, last.drift[k.text] ?? null) === false).map((k) => k.text);
  if (broken.length) advice.push(`iteration ${last.n} did not preserve ${broken.join(', ')}: undo that part, or finish with an earlier iteration or the baseline`);
  const measured = o.criteria.filter((c) => c.probe !== 'judged');
  const judgedOpen = o.criteria.filter((c) => c.probe === 'judged' && !rs[c.text]).map((c) => c.text);
  if (!broken.length && measured.length && measured.every((c) => (rs[c.text]?.score ?? 0) >= 1) && !down.length) {
    advice.push(`everything measurable is where it was asked to be and everything preserved held${judgedOpen.length ? `; still to judge by ear: ${judgedOpen.join(', ')}` : ''}: listen, and consider stopping here (objective finish)`);
  }
  const patience = o.patience ?? 2;
  if (patience > 0 && o.iterations.length >= patience && o.iterations.slice(-patience).every((_, j) => stalled(o, o.iterations.length - patience + j))) {
    advice.push(`the last ${patience} iteration${patience > 1 ? 's' : ''} changed nothing beyond measurement noise: try something different, or stop`);
  }
  return { scores, trade_offs: trade, advice };
}

/** The table the agent and the BRIEF pane read. */
export function report(o: Objective) {
  const last = o.iterations.at(-1);
  const prev = o.iterations.at(-2);
  const rsLast = last ? readings(o, last) : {};
  const ev = advise(o);
  return {
    id: o.id, goal: o.goal, status: o.status, range: o.range ?? 'default (loop, song or scene)',
    iterations_used: o.iterations.length, max_iterations: o.max_iterations,
    criteria: o.criteria.map((c) => {
      const judgements = o.iterations.some((it) => it.judged?.[c.text]) ? { judgements: o.iterations.map((it) => it.judged?.[c.text] ?? null) } : {};
      if (c.probe === 'judged') return { criterion: c.text, measured_by: 'your ears (judged)', ...(c.weight !== undefined ? { weight: c.weight } : {}), judgements: o.iterations.map((it) => it.judged?.[c.text] ?? null), ...(rsLast[c.text] ? { verdict: rsLast[c.text]!.verdict } : {}) };
      const base = o.baseline.measures[c.text] ?? null;
      const now = last ? last.measures[c.text] ?? null : base;
      const vsPrev = last ? delta(prev ? prev.measures[c.text] : base, now) : null;
      const r = last ? rsLast[c.text] : readCriterion(c, base, base);
      return {
        criterion: c.text, measured_by: asks(c), ...(c.weight !== undefined ? { weight: c.weight } : {}), baseline: base,
        per_iteration: o.iterations.map((it) => it.measures[c.text] ?? null),
        verdicts: o.iterations.map((it) => readCriterion(c, base, it.measures[c.text] ?? null).verdict),
        vs_baseline: delta(base, now), vs_previous: vsPrev, ...(r ? { verdict: r.verdict, reading: r.says } : {}),
        ...judgements,
      };
    }),
    preserve: o.keep.map((k) => {
      const d = last ? last.drift[k.text] ?? null : 0;
      const judgements = o.iterations.some((it) => it.judged?.[k.text]) ? { judgements: o.iterations.map((it) => it.judged?.[k.text] ?? null) } : {};
      const m = metricById(k.probe);
      return { item: k.text, watched_by: k.probe === 'judged' ? 'your ears (judged)' : m ? `${m.id} within ±${k.tolerance ?? m.tolerance}${m.relative ? ' %' : ` ${m.unit}`}${k.better ? ` (${k.better === 'down' ? 'lower' : 'higher'} is fine)` : ''}` : k.probe, drift: d, kept: k.probe === 'judged' ? null : kept(k, d), ...judgements };
    }),
    ...(o.iterations.length ? { weighted_scores: ev.scores } : {}),
    ...(ev.trade_offs.length ? { trade_offs: ev.trade_offs } : {}),
    advice: ev.advice,
    notes: o.iterations.map((it) => ({ n: it.n, note: it.note })),
    ...(o.chosen !== undefined ? { chosen: o.chosen === 0 ? 'baseline' : o.chosen, outcome: o.outcome ?? null } : {}),
  };
}
