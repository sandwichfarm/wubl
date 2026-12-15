/**
 * The EXPORT dialog's work: what to render (song, selected scene, or the timeline loop), as one mix
 * and/or one stem per track, with a tail. Stems come from one render (studio.exportStems), so every
 * file has the same length and starts at the same moment.
 */
import { RETURN_A, busesLive, returnsOf } from '@wubl/engine';
import { SCENES, songEnd, TICKS_PER_BAR } from '@wubl/engine';
import { downloadBlob } from './persist.ts';
import { fileName } from './library.ts';
import type { Store } from './state.svelte.ts';

export type ExportWhat = 'song' | 'scene' | 'loop';
export type ExportAs = 'mix' | 'stems' | 'mix+stems';
export const TAILS = [0, 2, 4] as const;
export interface ExportOptions { readonly what: ExportWhat; readonly as: ExportAs; readonly tail: number; /** 0-based tracks for stems; default every track with an instrument. */ readonly tracks?: readonly number[] }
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

export async function render(store: Store, o: ExportOptions): Promise<ExportFile[]> {
  const job = plan(store, o.what);
  if (typeof job === 'string') throw new Error(job);
  const tail = Math.max(0, Math.min(10, o.tail));
  const p = store.project;
  const base = `${fileName(p.name)}${o.what === 'scene' ? `-${fileName(p.scenes[store.scene]?.name ?? String(store.scene + 1))}` : o.what === 'loop' ? '-loop' : ''}`;
  const allowed = new Set(stemTracks(store));
  const tracks = o.as === 'mix' ? [] : [...new Set(o.tracks ?? [...allowed])].filter((t) => allowed.has(t)).sort((a, b) => a - b);
  if (o.as !== 'mix' && tracks.length === 0) throw new Error('pick at least one track with an instrument');
  store.exportProgress = 0;
  try {
    const progress = (x: number) => { store.exportProgress = x; };
    const files: ExportFile[] = [];
    if (o.as === 'mix') {
      files.push({ name: `${base}.wav`, blob: await store.studio.exportWav(job, tail, progress) });
    } else {
      // Stems (and the mix) come from one render.
      const outs = await store.studio.exportStems(job, tail, tracks, progress, o.as === 'mix+stems');
      if (o.as === 'mix+stems') files.push({ name: `${base}.wav`, blob: outs.shift()! });
      tracks.forEach((t, i) => files.push({ name: t >= RETURN_A ? `${base}-return-${returnsOf(p)[t - RETURN_A]!.name}.wav` : `${base}-${String(t + 1).padStart(2, '0')}-${fileName(p.tracks[t]!.name)}.wav`, blob: outs[i]!, track: t }));
    }
    return files;
  } finally {
    store.exportProgress = null;
  }
}

/** Render and download every file. */
export async function exportAndDownload(store: Store, o: ExportOptions): Promise<ExportFile[]> {
  const files = await render(store, o);
  for (const f of files) { downloadBlob(f.blob, f.name); await new Promise((r) => setTimeout(r, 150)); }
  store.flash(files.length === 1 ? `exported ${files[0]!.name}` : `exported ${files.length} files`);
  return files;
}
