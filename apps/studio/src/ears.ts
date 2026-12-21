/**
 * Ears: render a stretch of the song offline (the export renderer: the same modules, the same mix, faster than
 * real time where the modules allow) with the master and each track's stem in one pass, keep the last few renders
 * in memory, and analyse them (analysis/audio.ts). The agent tools (tools-ears.ts) and the EARS pane read these.
 *
 * Rendering stops live playback, as exporting does.
 */
import { emptyArrangement, isTrackChain, frameAt, meterBar, meterMap, compileTempo, resolveSidechains, contextOf, MAX_BPM, PPQ, RETURN_A, returnsOf, sceneBarTicks, sceneLengthTicks, songFrame, TICKS_PER_BAR, type Brief, type Project } from '@wubl/engine';
import { SAMPLE_RATE, chainLabel, type RenderOut, type RenderWhat } from './audio/studio.ts';
import { placeByBars, type KeptEntry } from './audio/reports.ts';
import type { ReportSummary } from '@wubl/protocol';
import { RENDER_REASON } from './live-render.ts';
import type { Store } from './state.svelte.ts';
import { analyseRender } from './audio/render-worker.ts';
import { assess, type Assessment } from './analysis/judge.ts';
import type { Summary, SummaryInput } from './analysis/render-summary.ts';

export type { Summary };
export { BANDS } from './analysis/audio.ts';

/** What to render, as the agent or the pane names it. */
export type Range =
  | { readonly kind: 'bars'; readonly from: number; readonly to: number }
  | { readonly kind: 'section'; readonly name: string }
  | { readonly kind: 'scene'; readonly row: number; readonly bars?: number }
  | { readonly kind: 'clip'; readonly track: number; readonly slot: number }
  | { readonly kind: 'loop' };

export interface Stem { readonly chain: number; readonly name: string; readonly pcm: Float32Array }

export interface Render extends Omit<SummaryInput, 'stems' | 'brief'> {
  readonly at: number;
  readonly bpm: number;
  readonly stems: readonly Stem[];
  /** The project that was rendered (for compare: which variant). */
  readonly project: Project;
  /** Reused from an identical earlier render (same music, range, modules): no audio was rendered again. */
  readonly cached?: boolean;
  /**
   * Protocol 0.6: what modules that declared reports reported while this rendered, per module, entries placed by
   * this render's bars (LI-001 §13.2). Empty when none did.
   */
  readonly performance: readonly RenderPerformance[];
}

/** One module's report over a render. `chain` is the track (or bus chain) it sits on, `slot` 0 the instrument. */
export interface RenderPerformance {
  readonly chain: number;
  readonly slot: number;
  readonly name: string;
  readonly module: string;
  readonly summary: ReportSummary;
  readonly dropped: number;
  readonly entries: readonly KeptEntry[];
}

const KEEP = 6;
const MAX_SECONDS = 180;
// Bound bar enumeration even for imported material. The renderer checks
// the actual duration against the tempo map once the range is known.
function checkSpan(ticks: number) {
  if (ticks > MAX_SECONDS * MAX_BPM * PPQ / 60) throw new Error(`render at most ${MAX_SECONDS} s at a time`);
}
const renders: Render[] = [];
let seq = 0;

export const allRenders = (): readonly Render[] => renders;
export function getRender(id?: string): Render | undefined {
  return id ? renders.find((r) => r.id === id || r.label.toLowerCase() === id.toLowerCase()) : renders.at(-1);
}

/** Wait until every module in the project is running (a render skips a track whose instrument isn't ready). */
export async function settled(store: Store, ms = 10000, signal?: AbortSignal): Promise<string[]> {
  const end = performance.now() + ms;
  for (;;) {
    signal?.throwIfAborted();
    const waiting = store.devices.filter((d) => d.status === 'loading');
    if (!waiting.length) return [];
    if (performance.now() > end) return waiting.map((d) => d.instanceId);
    await new Promise((r) => setTimeout(r, 60));
  }
}

/** Turn a range into what the renderer takes, with a label and the tick of each bar line. */
export function plan(store: Pick<Store, 'project'>, range: Range): { what: RenderWhat; label: string; ticks: number[]; firstBar: number; tempo: boolean } {
  const p = store.project;
  const meter = meterMap(p.arrangement?.meter);
  const asTimeline = (startTick: number, endTick: number, label: string) => {
    checkSpan(endTick - startTick);
    const firstBar = Math.floor(meter.bar(startTick));
    const ticks = [startTick];
    for (let b = firstBar + 1; meter.tick(b) < endTick; b++) ticks.push(meter.tick(b));
    ticks.push(endTick);
    return { what: { startTick, endTick }, label, ticks, firstBar, tempo: true };
  };
  const asRows = (row: number, lengthTicks: number, barTicks: number, label: string) => {
    checkSpan(lengthTicks);
    const ticks = [0];
    for (let tick = barTicks; tick < lengthTicks; tick += barTicks) ticks.push(tick);
    ticks.push(lengthTicks);
    return { what: [{ row, lengthTicks }], label, ticks, firstBar: 1, tempo: false };
  };
  switch (range.kind) {
    case 'bars': return asTimeline(meter.tick(range.from), meter.tick(range.to + 1), `bars ${range.from}–${range.to}`);
    case 'section': {
      const s = (contextOf(p).sections ?? []).find((x) => x.name.toLowerCase() === range.name.toLowerCase());
      if (!s) throw new Error(`no section "${range.name}"`);
      return asTimeline(s.startTick, s.startTick + s.lengthTicks, s.name);
    }
    case 'loop': {
      const l = (p.arrangement ?? emptyArrangement()).loop;
      return asTimeline(l.startTick, l.endTick, 'loop');
    }
    case 'scene': {
      const barTicks = sceneBarTicks(p, range.row);
      const lengthTicks = range.bars === undefined ? (sceneLengthTicks(p, range.row) || barTicks) : range.bars * barTicks;
      return asRows(range.row, lengthTicks, barTicks, `scene ${p.scenes[range.row]?.name ?? range.row + 1}`);
    }
    case 'clip': {
      const c = p.tracks[range.track]?.slots[range.slot];
      if (!c) throw new Error(`track ${range.track + 1} slot ${range.slot + 1} is empty`);
      return asRows(range.slot, c.lengthTicks, c.meter ? meterBar(c.meter) : TICKS_PER_BAR, `${p.tracks[range.track]!.name} ${c.name}`);
    }
  }
}

/**
 * Renders kept by what produced them: the project without its context (brief, notes and objectives do not change
 * the audio), the range as frames and ticks, the tail, whether stems were taken, and every module's kind (a patched
 * module is a new kind). Never reused when anything live feeds the render (a live sidechain) or a module was not
 * running. A stale reuse is worse than a render, so the key is the whole project, not a guess at what changed.
 */
const reuse = new Map<string, Render>();
const REUSE_MAX = 8;
let reused = 0;
export const cacheStats = () => ({ entries: reuse.size, reused });
export function clearRenderCache(): void { reuse.clear(); }

function keyOf(p: Project, what: unknown, tail: number, stems: boolean, sr: number): string {
  const { context: _c, ...music } = p;
  return JSON.stringify([music, what, tail, stems, sr]);
}

/** Render a range: the master mix and every track (and live return) as a post-fader stem. */
export async function render(store: Store, range: Range, opts: { tail?: number; stems?: boolean; label?: string; fresh?: boolean; project?: Project; signal?: AbortSignal } = {}): Promise<Render> {
  const studio = store.studio;
  if (store.liveRender) throw new Error(RENDER_REASON);
  await settled(store, undefined, opts.signal);
  // A stopped module renders as silence, which reads as music. Try to bring it back first (one at a time, verified).
  if (studio.health().some((h) => h.state === 'stopped')) { await studio.recover(); await settled(store, undefined, opts.signal); }
  const p = opts.project ?? store.project;
  const sr = SAMPLE_RATE;
  const pl = plan({ project: p }, range);
  const steps = compileTempo(p.arrangement?.tempo ?? [], p.bpm);
  const frameOf = (tick: number) => pl.tempo ? songFrame(steps, p.bpm, tick, sr, 0) : frameAt({ tick0: 0, frame0: 0, bpm: p.bpm }, tick, sr);
  const seconds = (frameOf(pl.ticks.at(-1)!) - frameOf(pl.ticks[0]!)) / sr;
  if (seconds > MAX_SECONDS) throw new Error(`that is ${Math.round(seconds)} s: render at most ${MAX_SECONDS} s at a time`);
  const chains: { chain: number; name: string }[] = [];
  if (opts.stems !== false) {
    p.tracks.forEach((t, i) => { if (t.instrument) chains.push({ chain: i, name: t.name }); });
    returnsOf(p).forEach((b, r) => { if (b.effects.length) chains.push({ chain: RETURN_A + r, name: `return ${b.name}` }); });
  }
  const live = resolveSidechains(p).some((x) => x?.kind === 'live') || store.studio.health().some((h) => h.state === 'stopped' || h.state === 'loading');
  const loop = range.kind === 'loop' || range.kind === 'scene' || range.kind === 'clip';
  const key = keyOf(p, [pl.what, pl.ticks, pl.firstBar, loop], opts.tail ?? 0, opts.stems !== false, sr);
  const hit = !opts.fresh && !live ? reuse.get(key) : undefined;
  if (hit) {
    reused++;
    // Same audio, this project (its brief and notes may be newer): a new id so the pane and tools see a new render.
    const out: Render = { ...hit, id: `r${++seq}`, label: opts.label ?? pl.label, at: Date.now(), project: p, ms: 0, cached: true };
    renders.push(out);
    while (renders.length > KEEP) renders.shift();
    return out;
  }
  const outs: RenderOut[] = [{ only: null }, ...chains.map((c) => ({ only: new Set([c.chain]), tap: 'post-fader' as const }))];
  const t0 = performance.now();
  const r = await studio.renderBuffers(pl.what, opts.tail ?? 0, outs, undefined, { signal: opts.signal, project: p === store.project ? undefined : p });
  const ms = Math.round(performance.now() - t0);
  const base = frameOf(pl.ticks[0]!);
  const bars = pl.ticks.map((t) => Math.min(r.bodyFrames, Math.round(((frameOf(t) - base) * r.sampleRate) / sr)));
  // Every chain the render went without a module on, by what the render itself saw (tracks, returns, the master
  // chain), plus any module stopped by the end.
  const down = new Set(r.skipped.map((m) => m.track));
  p.tracks.forEach((t, i) => {
    const ids = [t.instrument?.id, ...t.effects.map((e) => e.id)].filter((x): x is string => !!x);
    if (ids.some((id) => { const st = store.devices.find((d) => d.instanceId === id)?.status; return st === 'stopped' || st === 'loading'; })) down.add(i);
  });
  const notRunning = [...down].sort((a, b) => a - b).map((c) => (isTrackChain(c) ? `${c + 1} ${p.tracks[c]?.name ?? ''}`.trim() : chainLabel(c)));
  const perfs: RenderPerformance[] = r.reports.map((x) => ({
    chain: x.track, slot: x.slot, name: isTrackChain(x.track) ? p.tracks[x.track]?.name ?? '' : chainLabel(x.track), module: x.kind,
    summary: x.summary, dropped: x.dropped, entries: placeByBars(x.entries, bars, pl.firstBar),
  }));
  const out: Render = {
    notRunning, performance: perfs,
    id: `r${++seq}`, label: opts.label ?? pl.label, at: Date.now(), sampleRate: r.sampleRate, bpm: p.bpm,
    master: r.pcm[0]!, stems: chains.map((c, i) => ({ ...c, pcm: r.pcm[i + 1]! })), bars, firstBar: pl.firstBar, ms, project: p,
    loop,
  };
  renders.push(out);
  while (renders.length > KEEP) renders.shift();
  if (!live && !notRunning.length) {
    reuse.set(key, out);
    while (reuse.size > REUSE_MAX) reuse.delete(reuse.keys().next().value!);
  }
  return out;
}

/** Analyses kept by the audio they were made from (the same buffers when a render is reused); the assessment is redone, it reads the brief. */
const analysed = new WeakMap<Float32Array, Summary>();

/** The analysis every render gets: loudness, stereo, spectrum, per bar, per stem, masking, and an assessment in the context of the brief. */
export async function summarise(r: Render, signal?: AbortSignal): Promise<Summary> {
  signal?.throwIfAborted();
  const { id, label, sampleRate, master, bars, firstBar, ms, loop, notRunning } = r;
  const brief = contextOf(r.project).brief;
  const prior = analysed.get(master);
  if (prior) return { ...prior, id, label, renderMs: ms, assessment: reassess(prior, brief) };
  const stems = r.stems.map(({ chain, name, pcm }) => ({
    chain, name, pcm, bus: !isTrackChain(chain) || !!r.project.tracks[chain]?.group,
  }));
  const summary = await analyseRender({ id, label, sampleRate, master, stems, bars, firstBar, ms, loop, notRunning, brief }, signal);
  analysed.set(master, summary);
  return summary;
}

/** A summary's assessment against another brief (the musician changed the brief or the targets since it rendered). */
export const reassess = (s: Summary, brief: Brief | undefined): Assessment => assess({ ...s.assessInput, brief });
