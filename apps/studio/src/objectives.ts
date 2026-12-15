/**
 * Production objectives, the measuring half: which probe stands for each criterion ("transient clarity" → crest
 * factor) and each thing to preserve ("main melody" → the lead track's notes), and taking those measurements
 * from a render and a project. Criteria no probe covers are left to the agent's ears (`judged`). Numbers are
 * evidence for a musical judgement, not targets.
 */
import { contextOf, TICKS_PER_BAR, withoutContext, type Objective, type Probe, type Project, type Track } from '@wubl/engine';
import type { Summary } from './ears.ts';

interface Rule { readonly re: RegExp; readonly probe: string; readonly better?: 'up' | 'down'; readonly unit?: string }

/** Criteria, most specific first. */
const CRITERIA: readonly Rule[] = [
  { re: /contrast|than the (build|verse|intro|previous|preceding)|preceding|lift|drop.*(hit|land)/i, probe: 'contrast_lu', better: 'up', unit: 'LU' },
  { re: /low.?(end|freq).*(separ|clar|defin)|separation.*(low|bass|kick)|kick.*bass|bass.*kick/i, probe: 'low_masking', better: 'down' },
  { re: /mud|boxy|low.?mid/i, probe: 'low_mid_db', better: 'down', unit: 'dB' },
  { re: /transient|punch|attack|snap|clarity of (the )?(drums|hits)/i, probe: 'crest_db', better: 'up', unit: 'dB' },
  { re: /stereo|width|wide|expan/i, probe: 'width', better: 'up' },
  { re: /dynamic|breath|range/i, probe: 'lra_lu', better: 'up', unit: 'LU' },
  { re: /bright|air|sparkle|presence/i, probe: 'centroid_hz', better: 'up', unit: 'Hz' },
  { re: /dark|warm|mellow/i, probe: 'centroid_hz', better: 'down', unit: 'Hz' },
  { re: /harsh|sibil|edgy/i, probe: 'high_mid_db', better: 'down', unit: 'dB' },
  { re: /sub|weight|low end|bass (level|power)/i, probe: 'sub_db', better: 'up', unit: 'dB' },
  { re: /loud|energy|impact|power|intens/i, probe: 'lufs', better: 'up', unit: 'LUFS' },
  { re: /headroom|clip|peak/i, probe: 'true_peak', better: 'down', unit: 'dBTP' },
];

/** Things to preserve. `track:<role words>` probes find the track by role, motif or name. */
const PRESERVE: readonly Rule[] = [
  { re: /melod|lead|hook|motif|theme|topline/i, probe: 'notes:lead melody hook motif topline' },
  { re: /bass.*(character|sound|tone|timbre|patch)|(character|sound|tone|timbre).*bass/i, probe: 'sound:bass sub 808' },
  { re: /bass ?line|bass notes/i, probe: 'notes:bass sub 808' },
  { re: /drum|groove|rhythm|beat/i, probe: 'notes:drums drum perc beat' },
  { re: /chord|harmon|progression/i, probe: 'notes:chords keys pad harmony' },
  { re: /dark|bright|tone|colou?r|timbre|mood/i, probe: 'centroid' },
  { re: /loud|level/i, probe: 'loudness' },
  { re: /tempo|bpm|speed/i, probe: 'tempo' },
];

/** The probe a criterion is measured by, or `judged` (the agent listens). */
export function criterionProbe(text: string): Probe {
  const r = CRITERIA.find((c) => c.re.test(text));
  return r ? { text, probe: r.probe, ...(r.better ? { better: r.better } : {}), ...(r.unit ? { unit: r.unit } : {}) } : { text, probe: 'judged' };
}

/** The probe a preserve item is watched by, or `judged`. */
export function preserveProbe(text: string): Probe {
  const r = PRESERVE.find((c) => c.re.test(text));
  return { text, probe: r ? r.probe : 'judged' };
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

const r1 = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x * 10) / 10);

/** Measure every criterion on a render (and the stretch before it, for contrast). */
export function measureCriteria(criteria: readonly Probe[], now: Summary, before: Summary | null): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  const band = (k: string) => now.spectrum.bands[k] ?? null;
  for (const c of criteria) {
    let v: number | null = null;
    switch (c.probe) {
      case 'contrast_lu': v = before && now.loudness.integrated_lufs !== null && before.loudness.integrated_lufs !== null ? now.loudness.integrated_lufs - before.loudness.integrated_lufs : null; break;
      case 'low_masking': v = now.masking.filter((m) => m.band === 'sub' || m.band === 'bass').reduce((s, m) => Math.max(s, m.severity), 0); break;
      case 'low_mid_db': v = band('low_mid'); break;
      case 'crest_db': v = now.loudness.crest_db; break;
      case 'width': v = now.stereo.width; break;
      case 'lra_lu': v = now.loudness.range_lu; break;
      case 'centroid_hz': v = now.spectrum.centroid_hz; break;
      case 'high_mid_db': v = band('high_mid'); break;
      case 'sub_db': v = band('sub'); break;
      case 'lufs': v = now.loudness.integrated_lufs; break;
      case 'true_peak': v = now.loudness.true_peak_dbtp; break;
    }
    out[c.text] = c.probe === 'width' || c.probe === 'low_masking' ? (v === null ? null : Math.round(v * 100) / 100) : r1(v);
  }
  return out;
}

/** The value a preserve probe watches, for drift: centroid and loudness from the render; notes and sound from the project. */
export function measureKeep(keep: readonly Probe[], now: Summary): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const k of keep) out[k.text] = k.probe === 'centroid' ? now.spectrum.centroid_hz : k.probe === 'loudness' ? r1(now.loudness.integrated_lufs) : null;
  return out;
}

/**
 * How far each preserve item moved from the baseline: notes and sound as above (0 = untouched), centroid as a
 * percentage change, loudness in LU, tempo in BPM. Null when it cannot be told (no such track: judged).
 */
export function driftOf(keep: readonly Probe[], base: Project, now: Project, baseVals: Record<string, number | null>, nowVals: Record<string, number | null>): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const k of keep) {
    const [kind, words = ''] = k.probe.split(':') as [string, string?];
    if (kind === 'notes' || kind === 'sound') {
      const a = trackFor(base, words), b = a ? now.tracks.find((t) => t.id === a.id) ?? null : null;
      out[k.text] = a && b ? (kind === 'notes' ? notesDrift(a, b) : soundDrift(a, b)) : null;
    } else if (kind === 'centroid') {
      const a = baseVals[k.text], b = nowVals[k.text];
      out[k.text] = a && b ? Math.round(((b - a) / a) * 1000) / 10 : null;
    } else if (kind === 'loudness') {
      const a = baseVals[k.text], b = nowVals[k.text];
      out[k.text] = a !== null && a !== undefined && b !== null && b !== undefined ? r1(b - a) : null;
    } else if (kind === 'tempo') out[k.text] = now.bpm - base.bpm;
    else out[k.text] = null;
  }
  return out;
}

/** Whether a drift still keeps the thing: notes and sound untouched, tone no more than 10% brighter (darker keeps darkness), loudness within 1 LU, tempo the same. */
export function kept(probe: string, drift: number | null): boolean | null {
  if (drift === null) return null;
  if (probe.startsWith('notes') || probe.startsWith('sound') || probe === 'tempo') return drift === 0;
  if (probe === 'centroid') return drift <= 10;
  if (probe === 'loudness') return Math.abs(drift) <= 1;
  return null;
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

/** A criterion's movement in words: which way it moved and whether that is the way the goal wanted. */
function movement(better: 'up' | 'down' | undefined, d: number | null): string | null {
  if (d === null || !better) return null;
  if (Math.abs(d) < 0.05) return 'unchanged';
  return (d > 0) === (better === 'up') ? 'moved the intended way' : 'moved against it';
}

/** The table the agent and the BRIEF pane read. */
export function report(o: Objective) {
  const last = o.iterations.at(-1);
  const prev = o.iterations.at(-2);
  return {
    id: o.id, goal: o.goal, status: o.status, range: o.range ?? 'default (loop, song or scene)',
    iterations_used: o.iterations.length, max_iterations: o.max_iterations,
    criteria: o.criteria.map((c) => {
      if (c.probe === 'judged') return { criterion: c.text, measured_by: 'your ears (judged)', judgements: o.iterations.map((it) => it.judged?.[c.text] ?? null) };
      const base = o.baseline.measures[c.text] ?? null;
      const now = last ? last.measures[c.text] ?? null : base;
      const vsBase = delta(base, now), vsPrev = last ? delta(prev ? prev.measures[c.text] : base, now) : null;
      return {
        criterion: c.text, measured_by: `${c.probe}${c.unit ? ` (${c.unit})` : ''}, better ${c.better}`, baseline: base,
        per_iteration: o.iterations.map((it) => it.measures[c.text] ?? null),
        vs_baseline: vsBase, vs_previous: vsPrev, reading: movement(c.better, vsBase),
        ...(o.iterations.some((it) => it.judged?.[c.text]) ? { judgements: o.iterations.map((it) => it.judged?.[c.text] ?? null) } : {}),
      };
    }),
    preserve: o.keep.map((k) => {
      const d = last ? last.drift[k.text] ?? null : 0;
      const judgements = o.iterations.some((it) => it.judged?.[k.text]) ? { judgements: o.iterations.map((it) => it.judged?.[k.text] ?? null) } : {};
      return { item: k.text, watched_by: k.probe === 'judged' ? 'your ears (judged)' : k.probe, drift: d, kept: k.probe === 'judged' ? null : kept(k.probe.split(':')[0]!, d), ...judgements };
    }),
    notes: o.iterations.map((it) => ({ n: it.n, note: it.note })),
    ...(o.chosen !== undefined ? { chosen: o.chosen === 0 ? 'baseline' : o.chosen, outcome: o.outcome ?? null } : {}),
  };
}

