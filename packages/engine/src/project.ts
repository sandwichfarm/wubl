import { meterBar, meterMap, type Meter } from './meter.ts';
import type { TorusPattern } from '@wubl/device-torus/performance';
import type { Arrangement } from './arrangement.ts';
import { TICKS_PER_BAR, TICKS_PER_STEP } from './time.ts';
import type { AudioClip } from './audio.ts';
import type { ProjectContext } from './context.ts';
import type { ProjectMeta } from './meta.ts';
import type { Keymap } from './keymap.ts';
import { RING_RETURNS, RING_TRACKS } from './mix.ts';
import type { SlotMs, StripSettings } from './strip.ts';
import { compact_rows, recorded_note } from './generated/engine.js';

export { checkClip, checkProject, validFollow } from './project-validation.ts';
export { normalizeOutputs } from './project-links.ts';
export { normalizeClip, normalizeProject, stripFields } from './project-normalize.ts';

export const PROJECT_FORMAT = 'wubl.project/1';
/** Tracks in a new project. */
export const DEFAULT_TRACKS = 8;
/** The most tracks (groups included) a project holds. */
export const MAX_TRACKS = RING_TRACKS;
/** Effects a track or group may hold. */
export const TRACK_FX = 8;
export const SCENES = 16;
export const MAX_CLIP_BARS = 256;

/**
 * A per-note value. `id` is either a note-FX id declared by the track's
 * instrument (`hello.noteFx`), or `p:<paramId>`: a parameter lock on the
 * track's instrument, in that param's native units, held while the note sounds.
 */
export interface NoteFx { readonly id: string; readonly value: number }

export interface Note {
  /** Start, in ticks from the clip start. */
  readonly tick: number;
  /** Length in ticks (> 0). */
  readonly dur: number;
  /** MIDI note number. Drum devices map voice i to 36 + i. */
  readonly pitch: number;
  /** 0..1 */
  readonly vel: number;
  /** Note FX and parameter locks (`p:<paramId>`) for this note. */
  readonly fx?: readonly NoteFx[];
}

export interface Clip {
  readonly id: string;
  readonly name: string;
  readonly lengthTicks: number;
  readonly notes: readonly Note[];
  readonly meter?: Meter;
  readonly torus?: TorusPattern;
  /** An audio clip: its notes play zones of a stored sample through the track's sampler (see `audio.ts`). */
  readonly audio?: AudioClip;
}

/** The exact processor a slot uses. Signed modules also pin their manifest event. */
export interface DevicePin {
  readonly protocol: 'napplet' | 'flow';
  readonly projection: 'iframe' | 'wasm';
  readonly hash: string;
  readonly eventId?: string;
}

export interface DeviceRef {
  /** Instance id, unique in the project. */
  readonly id: string;
  /** Bundled device id, local content address or signed module address. */
  readonly kind: string;
  /** Older projects without a pin use the historical HTML binding. */
  readonly pin?: DevicePin;
  /** A rejected unpinned attachment stays stopped on clone and undo. This grants no authority or bytes. */
  readonly refusedCopy?: { readonly address: string; readonly reason: string };
  readonly params: Readonly<Record<string, number>>;
  readonly state?: unknown;
  /** Bypassed: an effect is skipped in the chain (stays mounted); an instrument silences its track. */
  readonly bypass?: boolean;
  /**
   * Sidechain source (protocol 0.3), for a device that declares one: a track
   * id (that track's chain output, pre-fader) or `'live'` (the live input).
   * Self, dangling and cyclic choices are ignored: see `resolveSidechains`.
   */
  readonly sidechain?: string;
  /** Multisampling (issue #47), for an instrument that declares `samples`: which sample each key and velocity plays. */
  readonly keymap?: Keymap;
  /**
   * An effect slot's dry/wet blend, done by the shell (parallel processing): 0 = dry only .. 1 = wet only
   * (default; absent). The dry path is delayed by the effect's declared latency, so the two line up.
   */
  readonly mix?: number;
  /** An effect slot's mid/side mode: the effect processes only the mid or only the side. Absent: stereo. */
  readonly ms?: SlotMs;
}

export type EditorKind = 'roll' | 'steps' | 'tracker';

/**
 * Strip tone and width (tracks, groups, returns), applied by the shell to the chain's output before the fader:
 * `hpf` / `lpf` in Hz (12 dB/oct; absent = off), `width` 0..2 (absent = 1). See `strip.ts`.
 */
export interface Track extends StripSettings {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly instrument: DeviceRef | null;
  readonly effects: readonly DeviceRef[];
  /** Gain in dB; -Infinity is silence. */
  readonly volume: number;
  /** -1 (left) .. 1 (right) */
  readonly pan: number;
  readonly mute: boolean;
  readonly solo: boolean;
  readonly slots: readonly (Clip | null)[];
  /** Clip editor for this track; undefined = chosen automatically from the instrument. */
  readonly editor?: EditorKind;
  /** When true, the editor choice is not changed automatically. */
  readonly editorLocked?: boolean;
  /** Sends, one per return in order (missing = off). */
  readonly sends?: readonly (Send | null)[];
  /**
   * A group track: no instrument and no clips; its input is the sum of the
   * tracks whose `output` names it, through their faders.
   */
  readonly group?: true;
  /** Where the track's strip goes: a group track's id, or the master when absent. */
  readonly output?: string;
  /** Frozen: its timeline is played from a rendered sample and its modules are unloaded (see `Frozen`). */
  readonly frozen?: Frozen;
}

/**
 * A frozen track: its chain output (instrument and effects, before the fader)
 * rendered along the song from tick 0, stored as sample `sample`. While frozen
 * the track's modules are not loaded and it plays this audio wherever the song
 * plays; mix, sends and automation of the strip still apply. Unfreezing drops
 * it and loads the modules again.
 */
export interface Frozen {
  /** Sample id in the project's sample store. */
  readonly sample: string;
  /** Length in frames at the studio rate. */
  readonly frames: number;
  /** When it was rendered (ms since epoch), for people. */
  readonly at?: number;
}

/** A send to a return bus: level in dB (≤ -70 is off), post-fader unless `pre`. */
export interface Send { readonly db: number; readonly pre?: boolean }

/** A return bus (A or B): effects only, fed by the tracks' sends, with its own strip (tone and width too). */
export interface Bus extends StripSettings {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly effects: readonly DeviceRef[];
  /** dB; ≤ -70 is silence. */
  readonly volume: number;
  readonly pan: number;
  readonly mute: boolean;
  readonly solo: boolean;
}

/** Return names by position: a return is named by where it stands. */
export const RETURN_NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
export const RETURN_COLORS = ['#19D3E6', '#FF3DA8', '#FFD21F', '#1FD18A', '#9B5CFF', '#FF6B1A', '#3D7BFF', '#F4F4F4'] as const;
/** The most returns a project holds. */
export const MAX_RETURNS = RING_RETURNS;
/** Returns in a new project. */
export const DEFAULT_RETURNS = 2;
/** Effects a return or the master chain may hold. */
export const BUS_FX = 8;

/** A new, empty return at position `i`. */
export function newReturn(i: number, id = `ret-${RETURN_NAMES[i]!.toLowerCase()}`): Bus {
  return { id, name: RETURN_NAMES[i]!, color: RETURN_COLORS[i % RETURN_COLORS.length]!, effects: [], volume: 0, pan: 0, mute: false, solo: false };
}

export function emptyReturns(n = DEFAULT_RETURNS): Bus[] {
  return Array.from({ length: n }, (_, i) => newReturn(i));
}

/** A new, empty track at position `i`. */
export function newTrack(i: number, opts: { group?: boolean; name?: string } = {}): Track {
  return {
    id: newId(opts.group ? 'grp' : 'trk'),
    name: opts.name ?? (opts.group ? 'GROUP' : `${i + 1}`),
    color: opts.group ? '#BFC3C7' : TRACK_COLORS[i % TRACK_COLORS.length]!,
    instrument: null,
    effects: [],
    volume: opts.group ? 0 : -6,
    pan: 0,
    mute: false,
    solo: false,
    slots: Array.from({ length: SCENES }, () => null),
    ...(opts.group ? { group: true as const } : {}),
  };
}

/** What a scene does after it has played `bars` bars (GROOVE follow actions). */
export type FollowAction = 'next' | 'prev' | 'first' | 'any' | 'again' | 'stop';
export const FOLLOW_ACTIONS: readonly FollowAction[] = ['next', 'prev', 'first', 'any', 'again', 'stop'];

/**
 * A follow action: `bars` (1..64) after the scene lands, with probability
 * `chance` (0..1, default 1), launch the next/previous/first/any other
 * non-empty scene, the same one again, or stop every track. When the roll
 * fails it is tried again `bars` later.
 */
export interface SceneFollow { readonly bars: number; readonly action: FollowAction; readonly chance?: number }

export interface Scene { readonly name: string; readonly follow?: SceneFollow }

export interface Project {
  readonly format: typeof PROJECT_FORMAT;
  readonly name: string;
  readonly bpm: number;
  /** 0..1 */
  readonly swing: number;
  /** Launch quantum in ticks (one bar by default). */
  readonly launchQuantum: number;
  readonly tracks: readonly Track[];
  readonly scenes: readonly Scene[];
  /** Master gain in dB (default 0; ≤ -70 is silence). */
  readonly masterVolume?: number;
  /** The timeline: regions per track, the loop brace and markers. Absent until something is placed. */
  readonly arrangement?: Arrangement;
  /** Return buses, A first (absent in older files: two empty returns). At most `MAX_RETURNS`. */
  readonly returns?: readonly Bus[];
  /** Effects on the master, before the master fader (at most `BUS_FX`). */
  readonly masterEffects?: readonly DeviceRef[];
  /** The creative context: brief, roles, notes and decisions, sections, motifs, locks, variants (`context.ts`). */
  readonly context?: ProjectContext;
  /** Who made it, tags, a few words (meta.ts). The title is `name`. */
  readonly meta?: ProjectMeta;
}

/** Clips without a local grid keep their original four-quarter bar length. */
export function clipBars(clip: Clip): number {
  return clip.lengthTicks / (clip.meter ? meterBar(clip.meter) : TICKS_PER_BAR);
}

/** Scene follows and explicit bar counts use the first clip with a meter, then the song grid. */
export function sceneMeter(p: Project, row: number, atTick = 0): Meter {
  const clip = p.tracks.find(t => t.slots[row]?.meter)?.slots[row];
  return clip?.meter ?? meterMap(p.arrangement?.meter).meter(atTick);
}

export function sceneBarTicks(p: Project, row: number, atTick = 0): number {
  return meterBar(sceneMeter(p, row, atTick));
}

/** One pass ends with the longest clip, even when the tracks have different grids. */
export function sceneLengthTicks(p: Project, row: number): number {
  return Math.max(0, ...p.tracks.map(t => t.slots[row]?.lengthTicks ?? 0));
}

export const TRACK_COLORS = ['#FF6B1A', '#3D7BFF', '#1FD18A', '#9B5CFF', '#FFD21F', '#19D3E6', '#FF3DA8', '#F4F4F4'] as const;

let idCounter = 0;
/** Short unique id; deterministic enough for a session, unique with the time prefix. */
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}${idCounter.toString(36)}`;
}

export function emptyClip(name = 'CLIP', bars = 1): Clip {
  return { id: newId('clip'), name, lengthTicks: bars * TICKS_PER_BAR, notes: [] };
}

export function emptyProject(name = 'untitled'): Project {
  return {
    format: PROJECT_FORMAT,
    name,
    bpm: 124,
    swing: 0,
    launchQuantum: TICKS_PER_BAR,
    tracks: Array.from({ length: DEFAULT_TRACKS }, (_, i) => newTrack(i)),
    scenes: Array.from({ length: SCENES }, (_, i) => ({ name: `${i + 1}` })),
    returns: emptyReturns(),
    masterEffects: [],
  };
}

function compactRows(p: Project): number {
  let last = -1;
  let meter = !!p.arrangement?.meter?.length;
  let inline = false;
  p.scenes.forEach((s, i) => {
    if (s?.name !== `${i + 1}` || Object.keys(s).length !== 1) last = i;
  });
  p.tracks.forEach(t => t.slots.forEach((c, i) => {
    if (c?.meter) meter = true;
    if (c !== null && i > last) last = i;
  }));
  p.arrangement?.lanes.forEach(lane => lane.forEach(region => {
    if (region.clip) inline = true;
    if (region.slot > last) last = region.slot;
  }));
  return compact_rows(p.scenes.length, p.tracks.length, last, meter, inline);
}

/**
 * Keep an eight-row song byte-stable when the editor only added empty rows.
 * Files, agent downloads and published bundles must agree on the project's bytes.
 * Keep the full layout if an older reader could discard any of the new material.
 */
export function projectFileJson(p: Project): string {
  const rows = compactRows(p);
  // An old reader drops snapshots it cannot load. Keep the entire song in one format.
  const ctx = p.context;
  const snapshots = [...(ctx?.variants ?? []), ...(ctx?.objectives ?? []).flatMap(o => [o.baseline, ...o.iterations])];
  if (!rows || snapshots.some(s => s.project && !compactRows(s.project))) return JSON.stringify(p, null, 1);
  const trim = (q: Project) => ({
    ...q, scenes: q.scenes.slice(0, rows),
    tracks: q.tracks.map(t => ({ ...t, slots: t.slots.slice(0, rows) })),
  });
  const snapshot = <T extends { project?: Project }>(s: T): T => s.project ? { ...s, project: trim(s.project) } : s;
  const compact = trim(p);
  if (ctx) compact.context = {
    ...ctx,
    variants: ctx.variants?.map(snapshot),
    objectives: ctx.objectives?.map(o => ({ ...o, baseline: snapshot(o.baseline), iterations: o.iterations.map(snapshot) })),
  };
  return JSON.stringify(compact, null, 1);
}

/** Step-sequencer helper: a note at step s (1/16) for drum voice v. */
export function stepNote(step: number, voice: number, vel = 0.8): Note {
  return { tick: step * TICKS_PER_STEP, dur: TICKS_PER_STEP, pitch: 36 + voice, vel };
}

/**
 * Quantise and insert a recorded note into a clip (pure). `startTick`/`endTick`
 * are clip-local ticks that may exceed the clip length or be negative (a take
 * that wraps across the loop end): the start wraps into [0, L) and snaps to the
 * nearest grid line (a start that rounds to L wraps to 0). The duration is
 * rounded to the grid, at least one grid step and at most L. A note with the
 * same pitch at the same tick is replaced.
 */
export function recordNote(clip: Clip, n: { startTick: number; endTick: number; pitch: number; vel: number }, gridTicks: number): Clip {
  const take = recorded_note(clip.lengthTicks, n.startTick, n.endTick, n.vel, gridTicks);
  const note: Note = { tick: take[0]!, dur: take[1]!, pitch: n.pitch, vel: take[2]! };
  const notes = clip.notes.filter(x => !(x.pitch === n.pitch && x.tick === note.tick));
  notes.push(note);
  notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
  return { ...clip, notes };
}
