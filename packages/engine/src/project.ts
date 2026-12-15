import { validTorusPattern, type TorusPattern } from '@wubl/protocol';
import { checkArrangement, normalizeArrangement, type Arrangement } from './arrangement.ts';
import { TICKS_PER_BAR, TICKS_PER_STEP } from './time.ts';
import { checkAudio, normalizeAudio, type AudioClip } from './audio.ts';
import { normalizeContext, type ProjectContext } from './context.ts';
import { checkKeymap, normalizeKeymap, type Keymap } from './keymap.ts';

export const PROJECT_FORMAT = 'wubl.project/1';
export const TRACKS = 8;
export const SCENES = 8;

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
  readonly torus?: TorusPattern;
  /** An audio clip: its notes play zones of a stored sample through the track's sampler (see `audio.ts`). */
  readonly audio?: AudioClip;
}

export interface DeviceRef {
  /** Instance id, unique in the project. */
  readonly id: string;
  /** Bundled device id (`drums`, `poly`, …) or a napplet address. */
  readonly kind: string;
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
}

export type EditorKind = 'roll' | 'steps' | 'tracker';

export interface Track {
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
  /** Sends to return A and return B (missing = off). */
  readonly sends?: readonly (Send | null)[];
}

/** A send to a return bus: level in dB (≤ -70 is off), post-fader unless `pre`. */
export interface Send { readonly db: number; readonly pre?: boolean }

/** A return bus (A or B): effects only, fed by the tracks' sends, with its own strip. */
export interface Bus {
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

export const RETURN_NAMES = ['A', 'B'] as const;
export const RETURN_COLORS = ['#19D3E6', '#FF3DA8'] as const;
/** Effects a return or the master chain may hold. */
export const BUS_FX = 2;

export function emptyReturns(): Bus[] {
  return RETURN_NAMES.map((name, i) => ({ id: `ret-${name.toLowerCase()}`, name, color: RETURN_COLORS[i]!, effects: [], volume: 0, pan: 0, mute: false, solo: false }));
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
  /** Return buses A and B (absent in older files: two empty returns). */
  readonly returns?: readonly Bus[];
  /** Effects on the master, before the master fader (at most `BUS_FX`). */
  readonly masterEffects?: readonly DeviceRef[];
  /** The creative context: brief, roles, notes and decisions, sections, motifs, locks, variants (`context.ts`). */
  readonly context?: ProjectContext;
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
    tracks: Array.from({ length: TRACKS }, (_, i) => ({
      id: newId('trk'),
      name: `${i + 1}`,
      color: TRACK_COLORS[i % TRACK_COLORS.length]!,
      instrument: null,
      effects: [],
      volume: -6,
      pan: 0,
      mute: false,
      solo: false,
      slots: Array.from({ length: SCENES }, () => null),
    })),
    scenes: Array.from({ length: SCENES }, (_, i) => ({ name: `${i + 1}` })),
    returns: emptyReturns(),
    masterEffects: [],
  };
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
  const L = clip.lengthTicks;
  const g = gridTicks > 0 ? gridTicks : 1;
  const local = ((n.startTick % L) + L) % L;
  let tick = Math.round(local / g) * g;
  if (tick >= L) tick = 0;
  const dur = Math.min(L, Math.max(g, Math.round((n.endTick - n.startTick) / g) * g));
  const vel = Math.min(1, Math.max(0, n.vel));
  const note: Note = { tick, dur, pitch: n.pitch, vel };
  const notes = clip.notes.filter((x) => !(x.pitch === n.pitch && x.tick === tick));
  notes.push(note);
  notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
  return { ...clip, notes };
}

const EDITORS: readonly string[] = ['roll', 'steps', 'tracker'];

/** A follow action is well-formed (see `SceneFollow`). */
export function validFollow(f: unknown): f is SceneFollow {
  if (typeof f !== 'object' || f === null) return false;
  const o = f as Record<string, unknown>;
  return typeof o.bars === 'number' && Number.isInteger(o.bars) && o.bars >= 1 && o.bars <= 64
    && FOLLOW_ACTIONS.includes(o.action as FollowAction)
    && (o.chance === undefined || (typeof o.chance === 'number' && o.chance >= 0 && o.chance <= 1));
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function normalizeRef(r: DeviceRef): DeviceRef {
  const params: Record<string, number> = {};
  if (r.params && typeof r.params === 'object') for (const [k, v] of Object.entries(r.params)) if (finite(v)) params[k] = v;
  const { sidechain, keymap, ...rest } = r;
  return {
    ...rest,
    params,
    ...(keymap && checkKeymap(keymap) === null && keymap.zones.length ? { keymap: normalizeKeymap(keymap) } : {}),
    ...(r.bypass !== undefined ? { bypass: r.bypass === true } : {}),
    ...(typeof sidechain === 'string' && sidechain.length > 0 && sidechain.length <= 64 ? { sidechain } : {}),
  };
}

function normalizeNote(n: Note): Note {
  if (n.fx === undefined) return n;
  const fx = Array.isArray(n.fx) ? n.fx.filter((f) => f && typeof f.id === 'string' && f.id.length > 0 && finite(f.value)) : [];
  const { fx: _drop, ...rest } = n;
  return fx.length > 0 ? { ...rest, fx } : rest;
}

/**
 * Fill defaults and drop malformed optional fields, so files from older
 * versions (and hand edits) load. Run after `checkProject`.
 */
export function normalizeProject(p: Project): Project {
  return {
    ...p,
    name: typeof p.name === 'string' ? p.name : 'untitled',
    swing: finite(p.swing) ? Math.min(1, Math.max(0, p.swing)) : 0,
    launchQuantum: finite(p.launchQuantum) && p.launchQuantum > 0 ? p.launchQuantum : TICKS_PER_BAR,
    masterVolume: finite(p.masterVolume) ? p.masterVolume : 0,
    returns: emptyReturns().map((d, i) => {
      const b = Array.isArray(p.returns) ? p.returns[i] : undefined;
      if (!b || typeof b !== 'object') return d;
      return {
        id: typeof b.id === 'string' && b.id ? b.id : d.id,
        name: typeof b.name === 'string' && b.name ? b.name.slice(0, 12) : d.name,
        color: typeof b.color === 'string' ? b.color : d.color,
        effects: Array.isArray(b.effects) ? b.effects.slice(0, BUS_FX).map(normalizeRef) : [],
        volume: typeof b.volume === 'number' && !Number.isNaN(b.volume) ? Math.min(6, Math.max(-70, b.volume)) : (b.volume as unknown) === null ? -70 : 0,
        pan: finite(b.pan) ? Math.min(1, Math.max(-1, b.pan)) : 0,
        mute: b.mute === true,
        solo: b.solo === true,
      };
    }),
    masterEffects: Array.isArray(p.masterEffects) ? p.masterEffects.slice(0, BUS_FX).map(normalizeRef) : [],
    ...(p.arrangement ? { arrangement: dropOrphanAutomation(normalizeArrangement(p.arrangement)!, p.tracks, p) } : {}),
    ...contextField(p.context),
    scenes: p.scenes.map((s, i) => {
      const { follow, ...rest } = s ?? {};
      return {
        ...rest,
        name: typeof s?.name === 'string' ? s.name : `${i + 1}`,
        ...(validFollow(follow) ? { follow: { bars: follow.bars, action: follow.action, ...(follow.chance !== undefined ? { chance: follow.chance } : {}) } } : {}),
      };
    }),
    tracks: p.tracks.map((t, i) => {
      const { editor, editorLocked, sends, ...rest } = t;
      const sendList = Array.isArray(sends) ? normalizeSends(sends) : [];
      return {
        ...rest,
        name: typeof t.name === 'string' ? t.name : `${i + 1}`,
        color: typeof t.color === 'string' ? t.color : TRACK_COLORS[i % TRACK_COLORS.length]!,
        instrument: t.instrument ? normalizeRef(t.instrument) : null,
        effects: Array.isArray(t.effects) ? t.effects.map(normalizeRef) : [],
        // JSON turns -Infinity (silence) into null.
        volume: typeof t.volume === 'number' && !Number.isNaN(t.volume) ? t.volume : (t.volume as unknown) === null ? -70 : -6,
        pan: finite(t.pan) ? Math.min(1, Math.max(-1, t.pan)) : 0,
        mute: t.mute === true,
        solo: t.solo === true,
        slots: t.slots.map((c) => (c ? { ...c, notes: c.notes.map(normalizeNote), ...(c.audio ? { audio: normalizeAudio(c.audio) } : {}) } : null)),
        ...(editor !== undefined && EDITORS.includes(editor) ? { editor } : {}),
        ...(editorLocked !== undefined ? { editorLocked: editorLocked === true } : {}),
        ...(sendList.some((x) => x) ? { sends: sendList } : {}),
      };
    }),
  };
}

/** The context, cleaned; saved variants must themselves be projects. Undefined (no context) when nothing is left. */
function contextField(c: unknown): { context: ProjectContext | undefined } {
  return {
    context: normalizeContext(c, (v) => {
      const r = checkProject(v);
      return typeof r === 'string' ? null : normalizeProject({ ...r, context: undefined });
    }),
  };
}

/** Two sends (A, B): a malformed or silent one becomes null. JSON turns -Infinity into null. */
function normalizeSends(sends: readonly unknown[]): (Send | null)[] {
  return RETURN_NAMES.map((_, r) => {
    const x = sends[r] as Record<string, unknown> | null | undefined;
    if (!x || typeof x !== 'object' || typeof x.db !== 'number' || !Number.isFinite(x.db) || x.db <= -70) return null;
    return { db: Math.min(6, x.db), ...(x.pre === true ? { pre: true } : {}) };
  });
}

/** Automation lanes whose device is in no chain go. */
function dropOrphanAutomation(a: Arrangement, tracks: readonly Track[], p?: Project): Arrangement {
  if (!a.automation) return a;
  const ids = new Set<string>();
  for (const t of tracks ?? []) {
    if (t?.instrument?.id) ids.add(t.instrument.id);
    for (const fx of Array.isArray(t?.effects) ? t.effects : []) if (fx?.id) ids.add(fx.id);
  }
  for (const b of Array.isArray(p?.returns) ? p.returns : []) for (const fx of Array.isArray(b?.effects) ? b.effects : []) if (fx?.id) ids.add(fx.id);
  for (const fx of Array.isArray(p?.masterEffects) ? p.masterEffects : []) if (fx?.id) ids.add(fx.id);
  const automation = a.automation.filter((l) => ids.has(l.device));
  const { automation: _drop, ...rest } = a;
  return automation.length ? { ...rest, automation } : rest;
}

/** Validate an untrusted project (from a file or storage). Returns a reason on failure. */
export function checkProject(p: unknown): Project | string {
  if (typeof p !== 'object' || p === null) return 'not an object';
  const o = p as Record<string, unknown>;
  if (o.format !== PROJECT_FORMAT) return `unknown format ${String(o.format)}`;
  if (typeof o.bpm !== 'number' || o.bpm < 20 || o.bpm > 300) return 'bad bpm';
  if (!Array.isArray(o.tracks) || o.tracks.length !== TRACKS) return 'bad tracks';
  if (!Array.isArray(o.scenes) || o.scenes.length !== SCENES) return 'bad scenes';
  if (o.masterVolume !== undefined && typeof o.masterVolume !== 'number') return 'bad master volume';
  const arr = checkArrangement(o.arrangement);
  if (arr) return arr;
  if (o.returns !== undefined && (!Array.isArray(o.returns) || o.returns.length > RETURN_NAMES.length)) return 'bad returns';
  if (o.masterEffects !== undefined && (!Array.isArray(o.masterEffects) || o.masterEffects.length > BUS_FX)) return 'bad master chain';
  const busFx = [...(Array.isArray(o.returns) ? o.returns : []).flatMap((b: Record<string, unknown> | null) => {
    if (b !== null && typeof b !== 'object') return [1 as unknown];
    const fx = b?.effects;
    return fx === undefined ? [] : Array.isArray(fx) && fx.length <= BUS_FX ? fx : [1 as unknown];
  }), ...((o.masterEffects as unknown[] | undefined) ?? [])];
  for (const r of busFx as (Record<string, unknown> | null)[]) {
    if (typeof r !== 'object' || r === null || typeof r.id !== 'string' || typeof r.kind !== 'string') return 'bad bus device';
    if (r.bypass !== undefined && typeof r.bypass !== 'boolean') return 'bad bypass';
  }
  for (const s of o.scenes as Record<string, unknown>[]) {
    if (s && typeof s === 'object' && s.follow !== undefined && !validFollow(s.follow)) return 'bad scene follow';
  }
  for (const t of o.tracks as Record<string, unknown>[]) {
    if (typeof t !== 'object' || t === null) return 'bad track';
    if (!Array.isArray(t.slots) || t.slots.length !== SCENES) return 'bad slots';
    if (t.editor !== undefined && !EDITORS.includes(t.editor as string)) return 'bad editor';
    if (t.editorLocked !== undefined && typeof t.editorLocked !== 'boolean') return 'bad editor lock';
    if (t.sends !== undefined && !Array.isArray(t.sends)) return 'bad sends';
    for (const r of [t.instrument, ...(Array.isArray(t.effects) ? t.effects : [])] as (Record<string, unknown> | null | undefined)[]) {
      if (r == null) continue;
      if (typeof r !== 'object' || typeof r.id !== 'string' || typeof r.kind !== 'string') return 'bad device';
      if (r.bypass !== undefined && typeof r.bypass !== 'boolean') return 'bad bypass';
      if (r.sidechain !== undefined && typeof r.sidechain !== 'string') return 'bad sidechain';
      if (r.keymap !== undefined) { const why = checkKeymap(r.keymap); if (why) return why; }
    }
    for (const c of t.slots as (Record<string, unknown> | null)[]) {
      if (c === null) continue;
      if (typeof c.lengthTicks !== 'number' || c.lengthTicks <= 0 || !Array.isArray(c.notes)) return 'bad clip';
      if (c.torus !== undefined && !validTorusPattern(c.torus, c.lengthTicks)) return 'bad Torus performance';
      if (c.audio !== undefined) { const why = checkAudio(c.audio); if (why) return why; }
      for (const n of c.notes as Record<string, unknown>[]) {
        if (typeof n !== 'object' || n === null) return 'bad note';
        if (n.fx !== undefined && !Array.isArray(n.fx)) return 'bad note fx';
      }
    }
  }
  return p as Project;
}
