/**
 * `objective`: structured creative experimentation. The agent states a goal, what must survive it and what to
 * listen for; each iteration it changes something, then `iterate` renders the same stretch, measures every
 * criterion against the starting point and the last try, checks what should have been preserved, and keeps a
 * snapshot. At the end the agent (or the musician) chooses one with a reason. Nothing here picks a winner or
 * steers towards a number: measurements are evidence; criteria no probe covers are judged by ear.
 */
import { contextOf, MAX_ITERATIONS, MAX_OBJECTIVES, newId, type Iteration, type Objective, type Project } from '@wubl/engine';
export { report } from '../objectives.ts';
import type { Store } from '../state.svelte.ts';
import { render, summarise, type Range, type Summary } from '../ears.ts';
import { criterionProbe, driftOf, measureCriteria, report, measureKeep, precedingBars, preserveProbe, snapshot } from '../objectives.ts';
import { criterionFor, criterionProblem, metricById, metricsTable, type CriterionSpec } from '../analysis/metrics.ts';
import { DIRECTIONS, type Direction } from '@wubl/engine';
import { intIn, obj, oneOf, opt, str, ToolError, type AgentTool } from './args.ts';
import { rangeOf } from './tools-ears.ts';

const ACTIONS = ['start', 'iterate', 'status', 'finish', 'abandon', 'list', 'metrics'] as const;
const enumOf = (xs: readonly string[]) => ({ type: 'string', enum: xs });

const CRITERION = { oneOf: [{ type: 'string' }, { type: 'object', properties: { metric: { type: 'string' }, text: { type: 'string' }, direction: { type: 'string', enum: DIRECTIONS }, target: { type: 'number' }, min: { type: 'number' }, max: { type: 'number' }, tolerance: { type: 'number', minimum: 0 }, threshold: { type: 'number', minimum: 0 }, weight: { type: 'number', minimum: 0 } }, additionalProperties: false }] };

const open = (p: Project): Objective | undefined => (contextOf(p).objectives ?? []).find((o) => o.status === 'open');

/** A list of phrases or structured criteria ({ metric, direction, target, min, max, tolerance, threshold, weight, text }). */
function specList(v: unknown, name: string, max = 12): (string | CriterionSpec)[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ToolError(`${name} is a list of short phrases or { metric, direction, … } objects`);
  return v.slice(0, max).flatMap((x, i): (string | CriterionSpec)[] => {
    if (typeof x === 'string') return x.trim() ? [str(x, name, 200).trim()] : [];
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw new ToolError(`${name}[${i}] is a phrase or an object`);
    const o = x as Record<string, unknown>;
    const num = (k: string) => (o[k] === undefined ? {} : typeof o[k] === 'number' && Number.isFinite(o[k]) ? { [k]: o[k] as number } : (() => { throw new ToolError(`${name}[${i}].${k} is a number`); })());
    if (o.direction !== undefined && !DIRECTIONS.includes(o.direction as Direction)) throw new ToolError(`${name}[${i}].direction is one of ${DIRECTIONS.join(', ')}`);
    if (o.metric === undefined && o.text === undefined) throw new ToolError(`${name}[${i}] needs metric (see objective metrics) or text`);
    return [{ ...(o.text !== undefined ? { text: str(o.text, `${name}[${i}].text`, 200) } : {}), ...(o.metric !== undefined ? { metric: str(o.metric, `${name}[${i}].metric`, 40) } : {}), ...(o.direction !== undefined ? { direction: o.direction as Direction } : {}), ...num('target'), ...num('min'), ...num('max'), ...num('tolerance'), ...num('threshold'), ...num('weight') }];
  });
}
const specText = (s: string | CriterionSpec) => (typeof s === 'string' ? s : s.text ?? s.metric ?? '');

function rangeFor(store: Store, o: Pick<Objective, 'range'>): Range {
  if (o.range?.section) return { kind: 'section', name: o.range.section };
  if (o.range?.bars) return { kind: 'bars', from: o.range.bars[0], to: o.range.bars[1] };
  return rangeOf(store, undefined);
}

/** Render the objective's stretch (with stems) and the stretch before it when a criterion needs contrast. */
async function listen(store: Store, o: Pick<Objective, 'range' | 'criteria'>, label: string, signal?: AbortSignal): Promise<{ now: Summary; before: Summary | null }> {
  // Both passages and the saved iteration must describe the same song while the musician keeps editing.
  const project = store.project;
  const epoch = store.projectEpoch;
  async function measure(range: Range, label: string, stems: boolean) {
    const audio = await render(store, range, { label, stems, project, signal });
    const summary = await summarise(audio, signal);
    if (store.projectEpoch !== epoch) throw new ToolError('The song changed while measuring this objective. Start again in the new song.');
    return summary;
  }
  const now = await measure(rangeFor(store, o), label, true);
  const prev = o.range && o.criteria.some(c => metricById(c.probe)?.needsBefore) ? precedingBars(project, o.range) : null;
  const before = prev ? await measure({ kind: 'bars', from: prev[0], to: prev[1] }, `${label} · before`, false) : null;
  return { now, before };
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
    description: 'Structured creative experimentation towards a musical goal, with progress you can show. metrics: the measurable criteria (id, aliases, unit, valid directions, noise floor, default tolerance). start: goal (e.g. "improve the impact of the drop"), preserve (["main melody", "bass character", "overall darkness", { metric: "lufs", tolerance: 0.5 }]), evaluate: phrases (["contrast with preceding section", "transient clarity", "keep loudness consistent", "true peak below -1"]) or structured criteria ({ metric: "crest", direction: "increase", threshold: 1, weight: 2 }, { metric: "lufs", direction: "target", target: -14, tolerance: 1 }, { metric: "width_high", direction: "range", min: 0.3, max: 0.6 }); directions are increase, decrease, preserve, target, min, max, range. Nothing is "higher is better" by default: a phrase\'s wording sets the direction ("keep", "below", "more"), else a hint word ("punch" → increase crest), else the metric\'s default (loudness: preserve). Each criterion says how it was read; check them and restart if one is wrong. weight (default 1) sets how much a criterion counts; threshold, the smallest change that counts as real (default the metric\'s noise floor). patience (default 2): advise stopping when that many iterations in a row move nothing beyond noise. max_iterations (default 4), range ({ section } or { bars: [from, to] }); it renders that stretch now as the baseline. Preserve items are watched by the lead track\'s notes, the bass track\'s sound, tempo, or a metric within its tolerance. Then change the music with the other tools and call iterate (note: what you changed; judged: { criterion: "better/same/worse: why" } for the criteria you judge) after each attempt: it renders the same stretch, measures every criterion against the baseline and the last try, reports preserve drift, and keeps a snapshot. Each criterion gets a verdict per iteration (improved / regressed / within noise; held / drifted; met / not met / closer / further), and the report adds weighted scores, trade-offs (one criterion improved while another regressed) and advice (everything met: consider stopping; stalled; a preserve item broke). Judgements ("better: …", "same: …", "worse: …") count beside the numbers. status: the table so far. finish (choose: "baseline", an iteration number or "current"; reason): the project becomes the chosen one (one undo step) and the reason is kept as a decision. abandon. list. The numbers are evidence, not targets: choose by what serves the goal, and stop early when it is there.',
    inputSchema: obj({
      action: enumOf(ACTIONS), goal: { type: 'string', maxLength: 400 },
      preserve: { type: 'array', items: CRITERION, maxItems: 12 }, evaluate: { type: 'array', items: CRITERION, maxItems: 12 },
      max_iterations: { type: 'integer', minimum: 1, maximum: MAX_ITERATIONS }, patience: { type: 'integer', minimum: 0, maximum: MAX_ITERATIONS },
      range: { type: 'object', properties: { section: { type: 'string' }, bars: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 2, maxItems: 2 } }, additionalProperties: false },
      note: { type: 'string', maxLength: 600 }, judged: { type: 'object' }, choose: { type: ['string', 'integer'] }, reason: { type: 'string', maxLength: 600 },
    }, ['action']),
    async run(store, a, signal) {
      const act = oneOf(a.action, ACTIONS, 'action');
      const p = store.project;
      switch (act) {
        case 'metrics':
          return { metrics: metricsTable(), note: 'Anything else you name in evaluate is yours to judge by ear: pass judged: { criterion: "better/same/worse: why" } on each iterate.' };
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
          const evalSpecs = specList(a.evaluate, 'evaluate');
          if (!evalSpecs.length) throw new ToolError('evaluate: what to listen for, e.g. ["contrast with preceding section", "transient clarity"]');
          const keepSpecs = specList(a.preserve, 'preserve');
          for (const sp of [...evalSpecs, ...keepSpecs]) {
            const u = typeof sp !== 'string' ? criterionFor(sp).unknown : undefined;
            if (u) throw new ToolError(`unknown metric "${u}": objective metrics lists them`);
          }
          const evaluate = evalSpecs.map(specText), preserve = keepSpecs.map(specText);
          const r = a.range as { section?: unknown; bars?: unknown } | undefined;
          const given = r && typeof r === 'object'
            ? (r.section !== undefined ? { section: str(r.section, 'range.section', 40) }
              : Array.isArray(r.bars) && r.bars.length === 2 ? { bars: [intIn(r.bars[0], 1, 4096, 'range.bars'), intIn(r.bars[1], 1, 4096, 'range.bars')] as const } : undefined)
            : undefined;
          // No range: pin the default (loop or song bars) so every iteration renders the same stretch.
          const dflt = given ? null : rangeOf(store, undefined);
          const range = given ?? (dflt?.kind === 'bars' ? { bars: [dflt.from, dflt.to] as const } : undefined);
          if (range?.section && !(contextOf(p).sections ?? []).some((s) => s.name.toLowerCase() === range.section!.toLowerCase())) throw new ToolError(`no section "${range.section}": sections list`);
          const criteria = evalSpecs.map(criterionProbe), keep = keepSpecs.map(preserveProbe);
          const bad = criteria.map(criterionProblem).filter((x): x is string => !!x);
          if (bad.length) throw new ToolError(bad.join('; '));
          const base = { range, criteria };
          const { now, before } = await listen(store, base, 'baseline', signal);
          const o: Objective = {
            id: newId('obj'), goal, preserve, evaluate, max_iterations: opt(a.max_iterations, (v) => intIn(v, 1, MAX_ITERATIONS, 'max_iterations')) ?? 4,
            ...(a.patience !== undefined ? { patience: intIn(a.patience, 0, MAX_ITERATIONS, 'patience') } : {}),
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
          const { now, before } = await listen(store, o, `${o.goal.slice(0, 24)} · ${n}`, signal);
          const measures = measureCriteria(o.criteria, now, before);
          const keepNow = measureKeep(o.keep, now);
          const baseKeep = unprefixKeep(o.baseline.measures);
          const drift = driftOf(o.keep, o.baseline.project ?? p, p, baseKeep, keepNow);
          const it: Iteration = { n, at: Date.now(), note, measures, drift, ...(Object.keys(judged).length ? { judged } : {}), project: snapshot(p) };
          const next: Objective = { ...o, iterations: [...o.iterations, it] };
          save(store, next, `objective iteration ${n}`);
          const left = next.max_iterations - n;
          const rep = report(next);
          return { ok: true, ...rep, iterations_left: left, ...(now.notRunning.length ? { warning: `not running while this rendered: ${now.notRunning.join(', ')} (their stems are silence): module_health recover, then iterate again` } : {}), next: left ? (rep.advice.length ? rep.advice[0] : 'keep going, or objective finish when the goal is met') : 'objective finish: choose one with a reason' };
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
