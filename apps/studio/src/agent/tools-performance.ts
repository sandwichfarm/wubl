/**
 * The agent interface of LI-001 §13 (protocol 0.6): what an instrument can play (`describe_module`'s performance
 * section, from `hello.performance`) and what it reports about a written part (`check_performance`).
 *
 * check_performance runs a clip through a fresh copy of the track's instrument in quarantine (out of the mix, as
 * the module workbench does), with the track's current params and the events playback would send (the scheduler
 * plans them), and returns the module's report without any audio. Without a slot it reads the latest report the
 * instrument made while playing, rendering or being checked, kept per module by the studio.
 */
import { mergeEvents, PPQ, Scheduler, type DeviceRef, type Project } from '@wubl/engine';
import type { DeviceEvent, Hello, PerformanceShape, ReportSummary } from '@wubl/protocol';
import type { Store } from '../state.svelte.ts';
import { instancePin } from './module-authoring.ts';
import { BIG, play, SR, type Driver } from '../bench/driver.ts';
import { barBeat, summariseInferred, type KeptEntry, type ModuleReport } from '../audio/reports.ts';
import { noteName } from '../music/theory.ts';
import { bool, intIn, obj, opt, slot0, ToolError, track0, type AgentTool } from './args.ts';
import { MAX_TRACKS, SCENES } from '@wubl/engine';

/** A compact performance description (§13.1): the base description with the current model's laid over it, and current values. */
export function performanceOut(h: Hello, value: (id: string) => number | undefined) {
  const p = h.performance;
  if (!p) return h.reports ? { reports: true } : undefined;
  const label = (id: string | undefined) => {
    if (!id) return undefined;
    const spec = h.params.find((x) => x.id === id);
    const v = value(id);
    return spec?.options && v !== undefined ? spec.options[Math.round(v)] : undefined;
  };
  const model = label(p.model);
  const shape: PerformanceShape = { ...p, ...(model ? p.models?.[model] ?? {} : {}) };
  const mode = label(p.performer?.param);
  const r = shape.range;
  return {
    ...(model ? { model } : {}),
    ...(p.identity && value(p.identity) !== undefined ? { identity: value(p.identity) } : {}),
    ...(r ? { range: { lowest: r.lowest, highest: r.highest, ...(r.comfortable ? { comfortable: r.comfortable } : {}), names: `${noteName(r.lowest)}–${noteName(r.highest)}${r.comfortable ? ` (comfortable ${noteName(r.comfortable[0])}–${noteName(r.comfortable[1])})` : ''}` } } : {}),
    ...(shape.articulations ? { articulations: shape.articulations } : {}),
    ...(p.articulationFx ? { articulation_fx: p.articulationFx } : {}),
    ...(shape.expression ? { expression: shape.expression } : {}),
    ...(p.performer ? { performer: { modes: p.performer.modes, ...(mode ? { mode } : {}), ...(p.performer.param ? { param: p.performer.param } : {}), ...(p.performer.constraints ? { constraints: p.performer.constraints } : {}) } } : {}),
    ...(shape.polyphony ? { polyphony: shape.polyphony } : {}),
    ...(p.models ? { models: Object.keys(p.models) } : {}),
    reports: h.reports === true,
  };
}

/**
 * The events playback would send the track's instrument for one pass of a clip launched on its own from frame 0
 * (groove-only, as a clip launched while stopped plays): note-ons, note FX, parameter locks, swing. Notes still
 * sounding at the clip's end are released there. `end` is the clip's last frame.
 */
export function clipEvents(project: Project, track: number, slot: number, hello: Hello): { events: DeviceEvent[]; end: number; sched: Scheduler } {
  const t = project.tracks[track];
  const clip = t?.slots[slot];
  const ref = t?.instrument;
  if (!t || !clip || !ref) throw new Error('no clip or no instrument');
  const sched = new Scheduler(project, SR, 512);
  sched.baseParam = (dev, pid) => (dev === ref.id ? ref.params[pid] ?? hello.params.find((p) => p.id === pid)?.default : undefined);
  sched.launch(track, slot);
  const end = Math.round((clip.lengthTicks * SR * 60) / (project.bpm * PPQ));
  const fx = new Set((hello.noteFx ?? []).map((f) => f.id));
  const out: DeviceEvent[] = [];
  const take = (e: readonly DeviceEvent[]) => {
    for (const x of e) {
      if (x.kind === 'fx' && !fx.has(x.id)) continue;
      // The clip would loop here: nothing new starts at or after its end.
      if (x.t >= end && (x.kind === 'on' || x.kind === 'fx' || x.kind === 'zone')) continue;
      out.push(x);
    }
  };
  let guard = 0;
  while (sched.frontier < end && guard++ < 200_000) { const plan = sched.next(); take(mergeEvents(plan.notes[track] ?? [], plan.params.get(ref.id))); }
  sched.stop();
  const last = sched.next();
  take(mergeEvents(last.notes[track] ?? [], last.params.get(ref.id)));
  return { events: out, end, sched };
}

export interface Checked {
  readonly entries: KeptEntry[];
  readonly summary: ReportSummary;
  readonly dropped: number;
  readonly seconds: number;
  readonly events: number;
}

/**
 * Play one pass of a clip through a module (a Driver: a quarantine frame in the studio, the device core in tests)
 * with the track's current params, and gather its reports. Bars and beats count from the clip's start.
 */
export async function checkClip(d: Driver, project: Project, track: number, slot: number, tailSeconds = 1): Promise<Checked> {
  const t = project.tracks[track]!;
  const ref = t.instrument!;
  const clip = t.slots[slot]!;
  const { events, end, sched } = clipEvents(project, track, slot, d.hello);
  const frames = end + Math.round(tailSeconds * SR);
  d.reports?.();
  await play(d, { frames, events, params: ref.params, block: BIG });
  const msgs = d.reports?.() ?? [];
  const entries: KeptEntry[] = [];
  const summary = { inferred: 0, adjusted: 0, infeasible: 0, limited: 0 };
  let dropped = 0;
  for (const m of msgs) {
    for (const k of ['inferred', 'adjusted', 'infeasible', 'limited'] as const) summary[k] += m.summary[k];
    dropped += m.dropped;
    for (const e of m.entries) {
      const pos = sched.positionAt(e.frame ?? m.t0);
      const tick = pos ? pos.transport % Math.max(1, clip.lengthTicks) : undefined;
      entries.push({ ...e, ...(tick !== undefined && e.bar === undefined ? barBeat(tick) : {}), clip: clip.name });
    }
  }
  return { entries, summary, dropped, seconds: Math.round((frames / SR) * 100) / 100, events: events.length };
}

type Shown = { kind: string; bar?: number; beat?: number; note?: string; detail: string; suggestion?: string; mode?: string };
const show = (e: KeptEntry): Shown => ({
  kind: e.kind, ...(e.bar !== undefined ? { bar: e.bar, beat: e.beat } : {}), ...(e.note !== undefined ? { note: noteName(e.note) } : {}),
  detail: e.detail, ...(e.suggestion ? { suggestion: e.suggestion } : {}), ...(e.mode ? { mode: e.mode } : {}),
});

/** A report as the agent reads it: counts, the entries that matter listed, inferred ones summarised unless asked for. */
export function reportOut(entries: readonly KeptEntry[], summary: ReportSummary, dropped: number, opts: { inferred?: boolean; limit?: number } = {}) {
  const limit = opts.limit ?? 40;
  const listed = entries.filter((e) => opts.inferred || e.kind !== 'inferred');
  const inf = summariseInferred(entries);
  return {
    summary,
    entries: listed.slice(0, limit).map(show),
    ...(listed.length > limit ? { more: listed.length - limit } : {}),
    ...(!opts.inferred && summary.inferred ? { inferred: { count: summary.inferred, most: inf.most, note: 'inferred: true lists them' } } : {}),
    ...(dropped ? { not_kept: dropped, note: 'counts include entries the module did not keep' } : {}),
  };
}

function keptOut(kept: ModuleReport, opts: { inferred?: boolean; limit?: number }) {
  return { from: kept.source, seconds_ago: Math.round((Date.now() - kept.at) / 1000), ...reportOut(kept.entries, kept.summary, kept.dropped, opts) };
}

function instrumentOf(store: Store, track: number): { ref: DeviceRef; hello: Hello } {
  const ref = store.project.tracks[track]?.instrument;
  if (!ref) throw new ToolError(`track ${track + 1} has no instrument`);
  const hello = store.hello(ref) ?? store.studio.helloOfKind(ref.kind) ?? null;
  if (!hello) throw new ToolError('the module has not started yet: try again in a moment');
  return { ref, hello };
}

export const PERFORMANCE_TOOLS: readonly AgentTool[] = [
  {
    name: 'check_performance',
    description: 'Check a written part before listening to it (no audio): runs one pass of a clip (track, slot) through a fresh copy of the track\'s instrument, offline and out of the mix, with its current params and the notes, note FX and locks playback would send, and returns what the instrument reports. Entries: infeasible (beyond the configured player, played as written anyway; with a suggestion), adjusted (changed by an enabled performer mode), limited (a technical limit such as polyphony or QUALITY changed the result); each with bar and beat from the clip\'s start, note and detail. inferred entries (interpretations it chose with no instruction) are summarised by what was inferred; inferred: true lists them. limit (default 40) caps the list. Without slot: the latest report the instrument made while playing, rendering or being checked (from says which). Only instruments that report (describe_module: performance.reports) can be checked; others answer reports: false.',
    inputSchema: obj({ track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS }, slot: { type: 'integer', minimum: 1, maximum: SCENES }, inferred: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 200 } }, ['track']),
    readOnly: true,
    async run(store, a) {
      const track = track0(a.track);
      const { ref, hello } = instrumentOf(store, track);
      const opts = { inferred: opt(a.inferred, (v) => bool(v, 'inferred')) ?? false, limit: opt(a.limit, (v) => intIn(v, 1, 200, 'limit')) ?? 40 };
      const head = { track: track + 1, module: ref.kind, title: hello.name };
      if (hello.reports !== true) return { ...head, reports: false, note: `${hello.name} does not report on performances: listen to it with render_preview instead` };
      if (a.slot === undefined) {
        const kept = store.studio.reports.get(ref.id);
        return kept ? { ...head, ...keptOut(kept, opts) } : { ...head, summary: { inferred: 0, adjusted: 0, infeasible: 0, limited: 0 }, entries: [], note: 'nothing reported yet: play or render the track, or check a clip (slot)' };
      }
      const slot = slot0(a.slot);
      const clip = store.project.tracks[track]!.slots[slot];
      if (!clip) throw new ToolError(`track ${track + 1} slot ${slot + 1} is empty`);
      if (clip.audio) throw new ToolError(`track ${track + 1} slot ${slot + 1} is an audio clip: it has no written performance to check`);
      if (!clip.notes.length) return { ...head, slot: slot + 1, clip: clip.name, summary: { inferred: 0, adjusted: 0, infeasible: 0, limited: 0 }, entries: [], note: 'the clip has no notes' };
      const src = await store.moduleBytes(ref.kind, instancePin(store, ref));
      if (!src) throw new ToolError(`the bytes of ${ref.kind} are not here`);
      let d: Driver;
      try { d = await store.studio.benchDriver(src); } catch (e) { throw new ToolError(`could not start a copy of ${hello.name}: ${e instanceof Error ? e.message : String(e)}`); }
      let r: Checked;
      try { r = await checkClip(d, store.project, track, slot); } catch (e) { throw new ToolError(`the check failed: ${e instanceof Error ? e.message : String(e)}`); } finally { d.close(); }
      store.studio.reports.add(ref.id, track, 'check', r.entries, r.summary, r.dropped, { fresh: true });
      return { ...head, slot: slot + 1, clip: clip.name, checked_seconds: r.seconds, ...reportOut(r.entries, r.summary, r.dropped, opts) };
    },
  },
];
