/**
 * The EXPORT dialog's work: what to render (song, selected scene, or the timeline loop), as one mix
 * and/or one stem per track, with a tail. Stems come from one render (studio.exportStems), so every
 * file has the same length and starts at the same moment.
 */
import { RETURN_A, busesLive, compileTempo, returnsOf, songFrame } from '@wubl/engine';
import { SCENES, songEnd, TICKS_PER_BAR } from '@wubl/engine';
import { downloadBlob } from './persist.ts';
import { fileName } from './library.ts';
import type { Store } from './state.svelte.ts';
import { chainLabel, RenderError, SAMPLE_RATE, type RenderWait, type SkippedModule } from './audio/studio.ts';

/** `scenes`: every scene in order even when the song has a timeline (FILE › Export › Scene sequence). */
export type ExportWhat = 'song' | 'scene' | 'loop' | 'scenes';
export type ExportAs = 'mix' | 'stems' | 'mix+stems';
export const TAILS = [0, 2, 4] as const;
export interface ExportOptions { readonly what: ExportWhat; readonly as: ExportAs; readonly tail: number; /** 0-based tracks for stems; default every track with an instrument. */ readonly tracks?: readonly number[]; /** Export without the modules that cannot run, instead of failing. */ readonly allowMissing?: boolean }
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

/** Tracks that can have a stem: the ones with an instrument. */
/** Rings that can be a stem: tracks with an instrument, then returns A and B while they run (sends or an effect). */
export const stemTracks = (store: Store): number[] => {
  const live = busesLive(store.project);
  return [...store.project.tracks.flatMap((t, i) => (t.instrument ? [i] : [])), ...live.returns.flatMap((on, r) => (on ? [RETURN_A + r] : []))];
};

export const loopRange = (store: Store): { startTick: number; endTick: number } | null => {
  const l = store.arrangement.loop;
  return l.on && l.endTick > l.startTick ? { startTick: l.startTick, endTick: l.endTick } : null;
};

/** The render plan, or why there is nothing to render. */
export function plan(store: Store, what: ExportWhat): readonly { row: number; bars: number }[] | { startTick?: number; endTick: number } | string {
  const p = store.project;
  if (what === 'loop') return loopRange(store) ?? 'there is no loop: draw the loop brace on the timeline';
  if (what === 'song' && store.hasTimeline) {
    const end = songEnd(p.arrangement);
    return end > 0 ? { endTick: end } : 'nothing to export: the song has no clips';
  }
  // As the old EXPORT did: every scene with clips twice through, or the selected scene four times.
  const barsOf = (row: number) => Math.max(1, ...p.tracks.map((t) => Math.round((t.slots[row]?.lengthTicks ?? 0) / TICKS_PER_BAR)));
  const rows = what === 'scene' ? [store.scene] : [...Array(SCENES).keys()].filter((r) => p.tracks.some((t) => t.slots[r]));
  if (rows.length === 0 || (what === 'scene' && !p.tracks.some((t) => t.slots[store.scene]))) return 'nothing to export: the song has no clips';
  return rows.map((row) => ({ row, bars: what === 'scene' ? barsOf(row) * 4 : barsOf(row) * 2 }));
}

type Plan = Exclude<ReturnType<typeof plan>, string>;

/** How long the files are, in seconds, the tail included. */
export function seconds(store: Store, job: Plan, tail: number): number {
  const p = store.project;
  if (Array.isArray(job)) return (job.reduce((n, r) => n + r.bars, 0) * 240) / p.bpm + tail;
  const { startTick = 0, endTick } = job as { startTick?: number; endTick: number };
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

export async function render(store: Store, o: ExportOptions, hooks: ExportHooks = {}): Promise<ExportFile[]> {
  const job = plan(store, o.what);
  if (typeof job === 'string') throw new Error(job);
  if (store.studio.exporting || store.exportProgress !== null) throw new Error('busy rendering');
  const tail = Math.max(0, Math.min(10, o.tail));
  // Named now: the song may be edited while it renders.
  const list = fileList(store, o);
  const tracks = list.flatMap((f) => (f.track === undefined ? [] : [f.track]));
  if (o.as !== 'mix' && tracks.length === 0) throw new Error('pick at least one track with an instrument');
  const { signal } = hooks;
  const stop = () => { store.cancelRender(); };
  signal?.addEventListener('abort', stop);
  store.exportProgress = 0;
  try {
    const progress = (x: number) => {
      store.exportProgress = x;
      hooks.onProgress?.(x);
      // Cancelled before the render had begun (a stopped module was restarting): stop it now.
      if (signal?.aborted) stop();
    };
    // Stems (and the mix) come from one render.
    const opts = { ...(o.allowMissing ? { allowMissing: true } : {}), ...(hooks.onWait ? { onWait: hooks.onWait } : {}), onMissing: (m: readonly SkippedModule[]) => hooks.onMissing?.(m.map(missingName)) };
    const blobs = o.as === 'mix' ? [await store.studio.exportWav(job, tail, progress, opts)] : await store.studio.exportStems(job, tail, tracks, progress, o.as === 'mix+stems', opts);
    if (signal?.aborted) throw new ExportCancelled();
    return list.map((f, i) => ({ ...f, blob: blobs[i]! }));
  } catch (e) {
    throw signal?.aborted || (e instanceof RenderError && e.diagnostic.error === 'cancelled') ? new ExportCancelled() : e;
  } finally {
    signal?.removeEventListener('abort', stop);
    store.exportProgress = null;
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
