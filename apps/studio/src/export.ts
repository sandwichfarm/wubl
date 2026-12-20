/**
 * The EXPORT dialog's work: what to render (song, selected scene, or the timeline loop), as one mix
 * and/or one stem per track, with a tail. Stems come from one render (studio.exportStems), so every
 * file has the same length and starts at the same moment.
 */
import { RETURN_A, busesLive, compileTempo, frameAt, returnsOf, sceneLengthTicks, songEnd, songFrame } from '@wubl/engine';
import { RENDER_REASON } from './live-render.ts';
import { downloadBlob } from './persist.ts';
import { fileName } from './library.ts';
import type { Store } from './state.svelte.ts';
import { chainLabel, RenderError, SAMPLE_RATE, type RenderWait, type SkippedModule } from './audio/studio.ts';

/** `scenes`: every scene in order even when the song has a timeline (FILE › Export › Scene sequence). */
export type ExportWhat = 'song' | 'scene' | 'loop' | 'scenes';
export type ExportAs = 'mix' | 'stems' | 'mix+stems';
export const TAILS = [0, 2, 4] as const;
export interface ExportOptions {
  readonly what: ExportWhat;
  readonly as: ExportAs;
  readonly tail: number;
  /** 0-based tracks for stems. Defaults to every track with an instrument. */
  readonly tracks?: readonly number[];
  /** The module instances the musician chose to omit from this export. */
  readonly allowMissing?: readonly string[];
}
export interface ExportHooks {
  readonly onProgress?: (x: number) => void;
  /** Files already handed to the browser, as they go. */
  readonly onSaved?: (f: ExportFile) => void;
  /** Aborting stops the render at once, or the saving between two files. */
  readonly signal?: AbortSignal;
  /** A module went quiet: the render holds where it is, and goes on (null) once the module answers. Without this it fails. */
  readonly onWait?: (w: RenderWait | null) => void;
  /** With `allowMissing`: the modules that could not run. The files are saved without their sound. */
  readonly onMissing?: (names: readonly string[]) => void;
}
/** "bow on track 5", as a person would look for it. */
const missingName = (m: SkippedModule): string => `${m.kind} on ${chainLabel(m.track)}`;
/** An export the person stopped: not a failure. */
export class ExportCancelled extends Error { constructor() { super('the export was cancelled'); } }
export interface ExportFile { readonly name: string; readonly blob: Blob; readonly track?: number }

/** A stem for each instrument track and each return with sends or effects. */
export const stemTracks = (store: Store): number[] => {
  const live = busesLive(store.project);
  return [...store.project.tracks.flatMap((t, i) => (t.instrument ? [i] : [])), ...live.returns.flatMap((on, r) => (on ? [RETURN_A + r] : []))];
};

export const loopRange = (store: Store): { startTick: number; endTick: number } | null => {
  const l = store.arrangement.loop;
  return l.on && l.endTick > l.startTick ? { startTick: l.startTick, endTick: l.endTick } : null;
};

type Plan = { row: number; lengthTicks: number }[] | { startTick?: number; endTick: number };

/** The render plan, or why there is nothing to render. */
export function plan(store: Store, what: ExportWhat | 'timeline'): Plan | string {
  const p = store.project;
  if (what === 'loop') return loopRange(store) ?? 'there is no loop: draw the loop brace on the timeline';
  if (what === 'timeline' || (what === 'song' && store.hasTimeline)) {
    const end = songEnd(p.arrangement);
    return end > 0 ? { endTick: end } : 'nothing to export: the song has no clips';
  }
  // Repeat the longest clip in each row exactly, even across a change of meter.
  const rows = what === 'scene' ? [store.scene] : p.scenes.map((_, row) => row);
  const repeats = what === 'scene' ? 4 : 2;
  const sequence = rows.map(row => ({ row, lengthTicks: sceneLengthTicks(p, row) * repeats }))
    .filter(s => s.lengthTicks > 0);
  return sequence.length ? sequence : 'nothing to export: the song has no clips';
}

/** How long the files are, in seconds, the tail included. */
export function seconds(store: Store, job: Plan, tail: number): number {
  const p = store.project;
  if (Array.isArray(job)) {
    const ticks = job.reduce((n, r) => n + r.lengthTicks, 0);
    return frameAt({ tick0: 0, frame0: 0, bpm: p.bpm }, ticks, SAMPLE_RATE) / SAMPLE_RATE + tail;
  }
  const { startTick = 0, endTick } = job;
  const steps = compileTempo(p.arrangement?.tempo ?? [], p.bpm);
  return (songFrame(steps, p.bpm, endTick, SAMPLE_RATE, 0) - songFrame(steps, p.bpm, startTick, SAMPLE_RATE, 0)) / SAMPLE_RATE + tail;
}
/** A stereo 16-bit WAV of that length, in bytes. */
export const wavBytes = (s: number): number => 44 + Math.round(s * SAMPLE_RATE) * 4;

/** The files an export writes, in order: the mix first, then a stem per track. */
export function fileList(store: Store, o: ExportOptions): { name: string; track?: number }[] {
  const p = store.project;
  const base = `${fileName(p.name)}${o.what === 'scene' ? `-${fileName(p.scenes[store.scene]?.name ?? String(store.scene + 1))}` : o.what === 'loop' ? '-loop' : ''}`;
  const allowed = new Set(stemTracks(store));
  const tracks = o.as === 'mix' ? [] : [...new Set(o.tracks ?? [...allowed])].filter((t) => allowed.has(t)).sort((a, b) => a - b);
  return [
    ...(o.as === 'stems' ? [] : [{ name: `${base}.wav` }]),
    ...tracks.map((t) => ({ name: t >= RETURN_A ? `${base}-return-${returnsOf(p)[t - RETURN_A]!.name}.wav` : `${base}-${String(t + 1).padStart(2, '0')}-${fileName(p.tracks[t]!.name)}.wav`, track: t })),
  ];
}

/** Own this progress display only while mixing. A freeze can start while our files encode. */
async function mix<T>(store: Store, start: (progress: (x: number) => void) => Promise<T>, report?: (x: number) => void): Promise<T> {
  let mixing = true;
  store.exportProgress = 0;
  try {
    return await start(x => {
      mixing = x < 1;
      store.exportProgress = mixing ? x : null;
      report?.(x);
    });
  } finally {
    if (mixing) store.exportProgress = null;
  }
}

export async function render(store: Store, o: ExportOptions, hooks: ExportHooks = {}): Promise<ExportFile[]> {
  const job = plan(store, o.what);
  if (typeof job === 'string') throw new Error(job);
  if (store.liveRender || store.exportProgress !== null) throw new Error(RENDER_REASON);
  const tail = Math.max(0, Math.min(10, o.tail));
  // Named now: the song may be edited while it renders.
  const list = fileList(store, o);
  const tracks = list.flatMap((f) => (f.track === undefined ? [] : [f.track]));
  if (o.as !== 'mix' && tracks.length === 0) throw new Error('pick at least one track with an instrument');
  const { signal } = hooks;
  try {
    // Stems (and the mix) come from one render.
    const opts = {
      signal,
      ...(o.allowMissing ? { allowMissing: o.allowMissing } : {}),
      ...(hooks.onWait ? { onWait: hooks.onWait } : {}),
      onMissing: (m: readonly SkippedModule[]) => hooks.onMissing?.(m.map(missingName)),
    };
    const blobs = await mix(store, async progress => o.as === 'mix'
      ? [await store.studio.exportWav(job, tail, progress, opts)]
      : store.studio.exportStems(job, tail, tracks, progress, o.as === 'mix+stems', opts),
    hooks.onProgress);
    if (signal?.aborted) throw new ExportCancelled();
    return list.map((f, i) => ({ ...f, blob: blobs[i]! }));
  } catch (e) {
    throw signal?.aborted || (e instanceof RenderError && e.diagnostic.error === 'cancelled') ? new ExportCancelled() : e;
  }
}

/** Render and download every file. */
export async function exportAndDownload(store: Store, o: ExportOptions, hooks: ExportHooks = {}): Promise<ExportFile[]> {
  let missing = 0;
  const files = await render(store, o, { ...hooks, onMissing: (names) => { missing = names.length; hooks.onMissing?.(names); } });
  for (const f of files) {
    if (hooks.signal?.aborted) throw new ExportCancelled();
    downloadBlob(f.blob, f.name);
    hooks.onSaved?.(f);
    await new Promise((r) => setTimeout(r, 150));
  }
  if (missing) store.flash(`exported without ${missing} ${missing === 1 ? 'module' : 'modules'}`);
  else store.flash(files.length === 1 ? `exported ${files[0]!.name}` : `exported ${files.length} files`);
  return files;
}

/** Direct scene export (no dialog), also used by the agent. */
export async function exportScenes(store: Store, mode: 'song' | 'scene' | 'timeline' | 'scenes', signal?: AbortSignal): Promise<Blob | null> {
  if (store.renderBlocks()) return null;
  const job = plan(store, mode);
  if (typeof job === 'string') return null;
  return mix(store, progress => store.studio.exportWav(job, 2, progress, { signal }));
}
