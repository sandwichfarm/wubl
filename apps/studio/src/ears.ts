/**
 * Ears: render a stretch of the song offline (the export renderer: the same modules, the same mix, faster than
 * real time where the modules allow) with the master and each track's stem in one pass, keep the last few renders
 * in memory, and analyse them (analysis/audio.ts). The agent tools (tools-ears.ts) and the EARS pane read these.
 *
 * Rendering stops live playback, as exporting does.
 */
import { isTrackChain, compileTempo, contextOf, MASTER_CHAIN, RETURN_A, returnsOf, songFrame, TICKS_PER_BAR, type Project } from '@wubl/engine';
import { SAMPLE_RATE, type RenderOut, type RenderWhat } from './audio/studio.ts';
import type { Store } from './state.svelte.ts';
import { BANDS, loudness, masking, maskingInTime, segments, spectrum, stereo, stereoBands, stereoByStem, type BandStereo, type Loudness, type Masking, type MaskingInTime, type Spectrum, type StemImage, type Stereo } from './analysis/audio.ts';
import { assess, type AssessInput, type Assessment } from './analysis/judge.ts';
import type { Brief } from '@wubl/engine';

/** What to render, as the agent or the pane names it. */
export type Range =
  | { readonly kind: 'bars'; readonly from: number; readonly to: number }
  | { readonly kind: 'section'; readonly name: string }
  | { readonly kind: 'scene'; readonly row: number; readonly bars?: number }
  | { readonly kind: 'clip'; readonly track: number; readonly slot: number }
  | { readonly kind: 'loop' };

export interface Stem { readonly chain: number; readonly name: string; readonly pcm: Float32Array }

export interface Render {
  readonly id: string;
  readonly label: string;
  readonly at: number;
  readonly sampleRate: number;
  readonly bpm: number;
  /** Interleaved stereo. */
  readonly master: Float32Array;
  readonly stems: readonly Stem[];
  /** Frame of each bar line from the start, and the end (bars + 1 entries). */
  readonly bars: readonly number[];
  /** The song bar the render starts on (1 for scenes and clips). */
  readonly firstBar: number;
  readonly ms: number;
  /** The project that was rendered (for compare: which variant). */
  readonly project: Project;
  /** A loop, scene or clip: material that repeats by construction. */
  readonly loop: boolean;
  /** Tracks whose module was stopped or still loading when this rendered: their stems are silence, not music. */
  readonly notRunning: readonly string[];
}

/** The numbers the pane shows and the tools start from. */
export interface Summary {
  readonly id: string;
  readonly label: string;
  readonly seconds: number;
  readonly loudness: Loudness;
  readonly stereo: Stereo;
  readonly spectrum: Spectrum;
  readonly perBar: readonly { bar: number; lufs: number | null; peak_dbfs: number | null }[];
  readonly stems: readonly { chain: number; name: string; lufs: number | null; peak_dbfs: number | null; spectrum: Spectrum }[];
  readonly masking: readonly Masking[];
  /** Width, correlation and mono loss per band of the master, and how much each band weighs. */
  readonly stereoBands: readonly BandStereo[];
  /** Which tracks make the stereo image: each one's width and share of the side and mid energy. */
  readonly image: readonly StemImage[];
  /** Clashes read over time: simultaneous activity, level gap, attacks together, how much is at stake. */
  readonly maskingInTime: readonly MaskingInTime[];
  /** Tracks that should sound here but whose module was not running when this rendered (their stems are silence). */
  readonly notRunning: readonly string[];
  /** Measurements with their reliability, and readings of them in context (the brief, a profile, your targets). */
  readonly assessment: Assessment;
  /** What the assessment was made from, less the brief: re-read it when the brief or targets change. */
  readonly assessInput: Omit<AssessInput, 'brief'>;
  readonly renderMs: number;
}

const KEEP = 6;
const MAX_SECONDS = 180;
const renders: Render[] = [];
let seq = 0;

export const allRenders = (): readonly Render[] => renders;
export function getRender(id?: string): Render | undefined {
  return id ? renders.find((r) => r.id === id || r.label.toLowerCase() === id.toLowerCase()) : renders.at(-1);
}

/** Wait until every module in the project is running (a render skips a track whose instrument isn't ready). */
export async function settled(store: Store, ms = 10000): Promise<string[]> {
  const end = performance.now() + ms;
  for (;;) {
    const waiting = store.devices.filter((d) => d.status === 'loading');
    if (!waiting.length) return [];
    if (performance.now() > end) return waiting.map((d) => d.instanceId);
    await new Promise((r) => setTimeout(r, 60));
  }
}

/** Turn a range into what the renderer takes, with a label and the frame of each bar line. */
export function plan(store: Store, range: Range, sampleRate: number): { what: RenderWhat; label: string; ticks: number[]; firstBar: number; tempo: boolean } {
  const p = store.project;
  const asTimeline = (startTick: number, endTick: number, label: string) => {
    const ticks: number[] = [];
    for (let t = startTick; t < endTick; t += TICKS_PER_BAR) ticks.push(t);
    ticks.push(endTick);
    return { what: { startTick, endTick }, label, ticks, firstBar: Math.floor(startTick / TICKS_PER_BAR) + 1, tempo: true };
  };
  const asRows = (row: number, bars: number, label: string) => ({
    what: [{ row, bars }], label, ticks: Array.from({ length: bars + 1 }, (_, i) => i * TICKS_PER_BAR), firstBar: 1, tempo: false,
  });
  void sampleRate;
  switch (range.kind) {
    case 'bars': return asTimeline((range.from - 1) * TICKS_PER_BAR, range.to * TICKS_PER_BAR, `bars ${range.from}–${range.to}`);
    case 'section': {
      const s = (contextOf(p).sections ?? []).find((x) => x.name.toLowerCase() === range.name.toLowerCase());
      if (!s) throw new Error(`no section "${range.name}"`);
      return asTimeline(s.startTick, s.startTick + s.lengthTicks, s.name);
    }
    case 'loop': {
      const l = store.arrangement.loop;
      return asTimeline(l.startTick, l.endTick, 'loop');
    }
    case 'scene': return asRows(range.row, range.bars ?? store.sceneBars(range.row), `scene ${p.scenes[range.row]?.name ?? range.row + 1}`);
    case 'clip': {
      const c = p.tracks[range.track]?.slots[range.slot];
      if (!c) throw new Error(`track ${range.track + 1} slot ${range.slot + 1} is empty`);
      return asRows(range.slot, Math.max(1, Math.ceil(c.lengthTicks / TICKS_PER_BAR)), `${p.tracks[range.track]!.name} ${c.name}`);
    }
  }
}

/** Render a range: the master mix and every track (and live return) as a post-fader stem. */
export async function render(store: Store, range: Range, opts: { tail?: number; stems?: boolean; label?: string } = {}): Promise<Render> {
  const studio = store.studio;
  if (studio.exporting) throw new Error('busy rendering');
  await settled(store);
  // A stopped module renders as silence, which reads as music. Try to bring it back first (one at a time, verified).
  if (studio.health().some((h) => h.state === 'stopped')) { await studio.recover(); await settled(store); }
  const p = store.project;
  const sr = SAMPLE_RATE;
  const pl = plan(store, range, sr);
  const steps = compileTempo(p.arrangement?.tempo ?? [], p.bpm);
  const frameOf = (tick: number) => (pl.tempo ? songFrame(steps, p.bpm, tick, sr, 0) : Math.round((tick / TICKS_PER_BAR) * ((sr * 60 * 4) / p.bpm)));
  const seconds = (frameOf(pl.ticks.at(-1)!) - frameOf(pl.ticks[0]!)) / sr;
  if (seconds > MAX_SECONDS) throw new Error(`that is ${Math.round(seconds)} s: render at most ${MAX_SECONDS} s at a time`);
  const chains: { chain: number; name: string }[] = [];
  if (opts.stems !== false) {
    p.tracks.forEach((t, i) => { if (t.instrument) chains.push({ chain: i, name: t.name }); });
    returnsOf(p).forEach((b, r) => { if (b.effects.length) chains.push({ chain: RETURN_A + r, name: `return ${b.name}` }); });
  }
  const outs: RenderOut[] = [{ only: null }, ...chains.map((c) => ({ only: new Set([c.chain]), tap: 'post-fader' as const }))];
  const t0 = performance.now();
  const r = await studio.renderBuffers(pl.what, opts.tail ?? 0, outs);
  const ms = Math.round(performance.now() - t0);
  const base = frameOf(pl.ticks[0]!);
  const bars = pl.ticks.map((t) => Math.min(r.frames, Math.round(((frameOf(t) - base) * r.sampleRate) / sr)));
  const notRunning = p.tracks.flatMap((t, i) => {
    const ids = [t.instrument?.id, ...t.effects.map((e) => e.id)].filter((x): x is string => !!x);
    return ids.some((id) => { const st = store.devices.find((d) => d.instanceId === id)?.status; return st === 'stopped' || st === 'loading'; }) ? [`${i + 1} ${t.name}`] : [];
  });
  const out: Render = {
    notRunning,
    id: `r${++seq}`, label: opts.label ?? pl.label, at: Date.now(), sampleRate: r.sampleRate, bpm: p.bpm,
    master: r.pcm[0]!, stems: chains.map((c, i) => ({ ...c, pcm: r.pcm[i + 1]! })), bars, firstBar: pl.firstBar, ms, project: p,
    loop: range.kind === 'loop' || range.kind === 'scene' || range.kind === 'clip',
  };
  renders.push(out);
  while (renders.length > KEEP) renders.shift();
  return out;
}

const r2 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);

/** The analysis every render gets: loudness, stereo, spectrum, per bar, per stem, masking, and an assessment in the context of the brief. */
export function summarise(r: Render): Summary {
  const sr = r.sampleRate;
  const L = loudness(r.master, sr);
  const st = stereo(r.master);
  const sp = spectrum(r.master, sr);
  const perBar = segments(r.master, sr, r.bars).map((s, i) => ({ bar: r.firstBar + i, lufs: r2(s.lufs), peak_dbfs: r2(s.peak_dbfs) }));
  const stems = r.stems.map((s) => {
    const l = loudness(s.pcm, sr);
    return { chain: s.chain, name: s.name, lufs: l.integrated_lufs, peak_dbfs: l.sample_peak_dbfs, spectrum: spectrum(s.pcm, sr) };
  });
  const audible = r.stems.filter((s, i) => stems[i]!.lufs !== null && s.chain !== MASTER_CHAIN);
  const mask = masking(audible.map((s) => ({ name: isTrackChain(s.chain) ? `${s.chain + 1} ${s.name}` : s.name, pcm: s.pcm, bus: !isTrackChain(s.chain) || !!r.project.tracks[s.chain]?.group })), sr, r.bars);
  const seconds = r.master.length / 2 / sr;
  const named = audible.map((s) => ({ name: isTrackChain(s.chain) ? `${s.chain + 1} ${s.name}` : s.name, pcm: s.pcm, bus: !isTrackChain(s.chain) || !!r.project.tracks[s.chain]?.group }));
  const input: Omit<AssessInput, 'brief'> = { loudness: L, stereo: st, spectrum: sp, masking: mask, seconds, bars: r.bars.length - 1, perBarLufs: perBar.map((b) => b.lufs), loop: r.loop };
  return {
    id: r.id, label: r.label, seconds: Math.round(seconds * 100) / 100, loudness: L, stereo: st, spectrum: sp, perBar, stems,
    masking: mask,
    stereoBands: stereoBands(r.master, sr),
    image: stereoByStem(named.filter((s) => !s.bus)),
    maskingInTime: maskingInTime(named, sr, r.bars, seconds),
    notRunning: r.notRunning,
    assessment: assess({ ...input, brief: contextOf(r.project).brief }), assessInput: input,
    renderMs: r.ms,
  };
}

export { BANDS };

/** A summary's assessment against another brief (the musician changed the brief or the targets since it rendered). */
export const reassess = (s: Summary, brief: Brief | undefined): Assessment => assess({ ...s.assessInput, brief });
