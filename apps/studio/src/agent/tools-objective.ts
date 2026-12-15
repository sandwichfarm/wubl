/**
 * `objective`: structured creative experimentation. The agent states a goal, what must survive it and what to
 * listen for; each iteration it changes something, then `iterate` renders the same stretch, measures every
 * criterion against the starting point and the last try, checks what should have been preserved, and keeps a
 * snapshot. At the end the agent (or the musician) chooses one with a reason. Nothing here picks a winner or
 * steers towards a number: measurements are evidence; criteria no probe covers are judged by ear.
 */
import { contextOf, MAX_ITERATIONS, MAX_OBJECTIVES, newId, type Iteration, type Objective, type Project } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { render, summarise, type Range, type Summary } from '../ears.ts';
import { criterionProbe, driftOf, kept, measureCriteria, measureKeep, precedingBars, preserveProbe, snapshot } from '../objectives.ts';
import { intIn, obj, oneOf, opt, str, ToolError, type AgentTool } from './args.ts';
import { rangeOf } from './tools-ears.ts';

const ACTIONS = ['start', 'iterate', 'status', 'finish', 'abandon', 'list'] as const;
const enumOf = (xs: readonly string[]) => ({ type: 'string', enum: xs });

const open = (p: Project): Objective | undefined => (contextOf(p).objectives ?? []).find((o) => o.status === 'open');

function strList(v: unknown, name: string, max = 12): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ToolError(`${name} is a list of short phrases`);
  return v.map((x) => str(x, name, 200).trim()).filter(Boolean).slice(0, max);
}

function rangeFor(store: Store, o: Pick<Objective, 'range'>): Range {
  if (o.range?.section) return { kind: 'section', name: o.range.section };
  if (o.range?.bars) return { kind: 'bars', from: o.range.bars[0], to: o.range.bars[1] };
  return rangeOf(store, undefined);
}

/** Render the objective's stretch (with stems) and the stretch before it when a criterion needs contrast. */
async function listen(store: Store, o: Pick<Objective, 'range' | 'criteria'>, label: string): Promise<{ now: Summary; before: Summary | null }> {
  const now = summarise(await render(store, rangeFor(store, o), { label, stems: true }));
  let before: Summary | null = null;
  if (o.criteria.some((c) => c.probe === 'contrast_lu') && o.range) {
    const prev = precedingBars(store.project, o.range);
    if (prev) before = summarise(await render(store, { kind: 'bars', from: prev[0], to: prev[1] }, { label: `${label} · before`, stems: false }));
  }
  return { now, before };
}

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
      };
    }),
    preserve: o.keep.map((k) => {
      const d = last ? last.drift[k.text] ?? null : 0;
      return { item: k.text, watched_by: k.probe === 'judged' ? 'your ears (judged)' : k.probe, drift: d, kept: k.probe === 'judged' ? null : kept(k.probe.split(':')[0]!, d) };
    }),
    notes: o.iterations.map((it) => ({ n: it.n, note: it.note })),
    ...(o.chosen !== undefined ? { chosen: o.chosen === 0 ? 'baseline' : o.chosen, outcome: o.outcome ?? null } : {}),
  };
}

function save(store: Store, o: Objective, label: string): void {
  store.editContext((c) => {
    const list = (c.objectives ?? []).filter((x) => x.id !== o.id);
    // Finished objectives keep only the snapshot that was chosen.
    return { ...c, objectives: [...list, o].slice(-MAX_OBJECTIVES) };
  }, label);
}

export const OBJECTIVE_TOOLS: readonly AgentTool[] = [
  {
    name: 'objective',
    description: 'Structured creative experimentation towards a musical goal, with progress you can show. start: goal (e.g. "improve the impact of the drop"), preserve (["main melody", "bass character", "overall darkness"]), evaluate (["contrast with preceding section", "transient clarity", "low-frequency separation", "stereo expansion"]), max_iterations (default 4), range ({ section } or { bars: [from, to] }); it renders that stretch now as the baseline and says how each criterion will be measured (contrast_lu, crest_db, low_masking, width, lufs, centroid_hz…) or that it is yours to judge by ear, and how each preserve item is watched (the lead track\'s notes, the bass track\'s sound, the tone…). Then change the music with the other tools and call iterate (note: what you changed; judged: { criterion: "better/same/worse: why" } for the criteria you judge) after each attempt: it renders the same stretch, measures every criterion against the baseline and the last try, reports preserve drift, and keeps a snapshot. status: the table so far. finish (choose: "baseline", an iteration number or "current"; reason): the project becomes the chosen one (one undo step) and the reason is kept as a decision. abandon. list. The numbers are evidence, not targets: choose by what serves the goal, and stop early when it is there.',
    inputSchema: obj({
      action: enumOf(ACTIONS), goal: { type: 'string', maxLength: 400 },
      preserve: { type: 'array', items: { type: 'string' }, maxItems: 12 }, evaluate: { type: 'array', items: { type: 'string' }, maxItems: 12 },
      max_iterations: { type: 'integer', minimum: 1, maximum: MAX_ITERATIONS },
      range: { type: 'object', properties: { section: { type: 'string' }, bars: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 2, maxItems: 2 } }, additionalProperties: false },
      note: { type: 'string', maxLength: 600 }, judged: { type: 'object' }, choose: { type: ['string', 'integer'] }, reason: { type: 'string', maxLength: 600 },
    }, ['action']),
    async run(store, a) {
      const act = oneOf(a.action, ACTIONS, 'action');
      const p = store.project;
      switch (act) {
        case 'list':
          return { objectives: (contextOf(p).objectives ?? []).map((o) => ({ id: o.id, goal: o.goal, status: o.status, iterations: o.iterations.length, ...(o.chosen !== undefined ? { chosen: o.chosen === 0 ? 'baseline' : o.chosen } : {}) })) };
        case 'status': {
          const o = open(p) ?? (contextOf(p).objectives ?? []).at(-1);
          if (!o) throw new ToolError('no objective yet: objective start');
          return report(o);
        }
        case 'start': {
          if (open(p)) throw new ToolError(`objective "${open(p)!.goal}" is still open: finish or abandon it first`);
          const goal = str(a.goal, 'goal', 400).trim();
          const evaluate = strList(a.evaluate, 'evaluate');
          if (!evaluate.length) throw new ToolError('evaluate: what to listen for, e.g. ["contrast with preceding section", "transient clarity"]');
          const preserve = strList(a.preserve, 'preserve');
          const r = a.range as { section?: unknown; bars?: unknown } | undefined;
          const given = r && typeof r === 'object'
            ? (r.section !== undefined ? { section: str(r.section, 'range.section', 40) }
              : Array.isArray(r.bars) && r.bars.length === 2 ? { bars: [intIn(r.bars[0], 1, 4096, 'range.bars'), intIn(r.bars[1], 1, 4096, 'range.bars')] as const } : undefined)
            : undefined;
          // No range: pin the default (loop or song bars) so every iteration renders the same stretch.
          const dflt = given ? null : rangeOf(store, undefined);
          const range = given ?? (dflt?.kind === 'bars' ? { bars: [dflt.from, dflt.to] as const } : undefined);
          if (range?.section && !(contextOf(p).sections ?? []).some((s) => s.name.toLowerCase() === range.section!.toLowerCase())) throw new ToolError(`no section "${range.section}": sections list`);
          const criteria = evaluate.map(criterionProbe), keep = preserve.map(preserveProbe);
          const base = { range, criteria };
          const { now, before } = await listen(store, base, 'baseline');
          const o: Objective = {
            id: newId('obj'), goal, preserve, evaluate, max_iterations: opt(a.max_iterations, (v) => intIn(v, 1, MAX_ITERATIONS, 'max_iterations')) ?? 4,
            ...(range ? { range } : {}), by: 'agent', at: Date.now(), status: 'open', criteria, keep,
            baseline: { measures: { ...measureCriteria(criteria, now, before), ...prefixKeep(measureKeep(keep, now)) }, project: snapshot(p) },
            iterations: [],
          };
          save(store, o, `objective: ${goal}`);
          return { ok: true, ...report(o), next: 'change the music, then objective iterate with a note' };
        }
        case 'iterate': {
          const o = open(p);
          if (!o) throw new ToolError('no open objective: objective start');
          if (o.iterations.length >= o.max_iterations) throw new ToolError(`all ${o.max_iterations} iterations used: objective finish (choose one with a reason)`);
          const note = str(a.note, 'note', 600).trim();
          const judged: Record<string, string> = {};
          if (a.judged !== undefined) {
            if (!a.judged || typeof a.judged !== 'object' || Array.isArray(a.judged)) throw new ToolError('judged is { criterion: "better/same/worse: why" }');
            for (const [k, v] of Object.entries(a.judged as Record<string, unknown>)) {
              const c = o.criteria.find((x) => x.text.toLowerCase() === k.toLowerCase()) ?? o.keep.find((x) => x.text.toLowerCase() === k.toLowerCase());
              if (!c) throw new ToolError(`"${k}" is not one of this objective's criteria or preserve items`);
              judged[c.text] = str(v, `judged.${k}`, 400);
            }
          }
          const n = o.iterations.length + 1;
          const { now, before } = await listen(store, o, `${o.goal.slice(0, 24)} · ${n}`);
          const measures = measureCriteria(o.criteria, now, before);
          const keepNow = measureKeep(o.keep, now);
          const baseKeep = unprefixKeep(o.baseline.measures);
          const drift = driftOf(o.keep, o.baseline.project ?? p, store.project, baseKeep, keepNow);
          const it: Iteration = { n, at: Date.now(), note, measures, drift, ...(Object.keys(judged).length ? { judged } : {}), project: snapshot(store.project) };
          const next: Objective = { ...o, iterations: [...o.iterations, it] };
          save(store, next, `objective iteration ${n}`);
          const left = next.max_iterations - n;
          return { ok: true, ...report(next), iterations_left: left, next: left ? 'keep going, or objective finish when the goal is met' : 'objective finish: choose one with a reason' };
        }
        case 'finish': {
          const o = open(p);
          if (!o) throw new ToolError('no open objective');
          const reason = str(a.reason, 'reason', 600).trim();
          const c = a.choose ?? 'current';
          let chosen: number;
          let project: Project | undefined;
          if (c === 'current') chosen = o.iterations.length;
          else if (c === 'baseline' || c === 0 || c === '0') { chosen = 0; project = o.baseline.project; }
          else {
            chosen = intIn(typeof c === 'string' ? Number(c) : c, 1, o.iterations.length, 'choose');
            project = o.iterations[chosen - 1]!.project;
          }
          if (project) store.swapProject((cur) => ({ ...project!, ...(cur.context ? { context: cur.context } : {}) }), { label: `objective: keep ${chosen === 0 ? 'the baseline' : `iteration ${chosen}`}` });
          const done: Objective = {
            ...o, status: 'done', chosen, outcome: reason,
            baseline: chosen === 0 ? o.baseline : { measures: o.baseline.measures },
            iterations: o.iterations.map((it) => (it.n === chosen ? it : { ...it, project: undefined })),
          };
          save(store, done, 'objective finished');
          store.editContext((cx) => ({ ...cx, notes: [...(cx.notes ?? []), { id: newId('note'), at: Date.now(), by: 'agent', kind: 'decision', text: `${o.goal}: kept ${chosen === 0 ? 'the baseline' : `iteration ${chosen} (${o.iterations[chosen - 1]?.note ?? ''})`}`, why: reason, about: 'objective' }] }), 'decision');
          return { ok: true, ...report(done) };
        }
        case 'abandon': {
          const o = open(p);
          if (!o) throw new ToolError('no open objective');
          save(store, { ...o, status: 'abandoned', iterations: o.iterations.map((it) => ({ ...it, project: undefined })), baseline: { measures: o.baseline.measures } }, 'objective abandoned');
          return { ok: true, abandoned: o.goal };
        }
      }
    },
  },
];

// Preserve values measured from renders live beside the criteria in `baseline.measures`, under a prefix.
const KEEP = 'keep:';
const prefixKeep = (m: Record<string, number | null>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [KEEP + k, v]));
const unprefixKeep = (m: Readonly<Record<string, number | null>>) => Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith(KEEP)).map(([k, v]) => [k.slice(KEEP.length), v]));
