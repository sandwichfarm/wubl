import { meterBar, meterMap, validMeter, type Meter } from './meter.ts';
import { validTorusPattern, type TorusPattern } from '@wubl/device-torus/performance';
import { checkArrangement, mixStrip, normalizeArrangement, type Arrangement } from './arrangement.ts';
import { TICKS_PER_BAR, TICKS_PER_STEP } from './time.ts';
import { checkAudio, normalizeAudio, type AudioClip } from './audio.ts';
import { normalizeContext, type ProjectContext } from './context.ts';
import { normalizeMeta, type ProjectMeta } from './meta.ts';
import { checkKeymap, normalizeKeymap, type Keymap } from './keymap.ts';
import { RING_RETURNS, RING_TRACKS } from './mix.ts';
import { normalHpf, normalLpf, normalWidth, type SlotMs, type StripSettings } from './strip.ts';

export const PROJECT_FORMAT = 'wubl.project/1';
/** Tracks in a new project. */
export const DEFAULT_TRACKS = 8;
/** The most tracks (groups included) a project holds. */
export const MAX_TRACKS = RING_TRACKS;
/** Effects a track or group may hold. */
export const TRACK_FX = 8;
const LEGACY_SCENES = 8, LEGACY_TRACKS = 32;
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

/**
 * Keep an eight-row song byte-stable when the editor only added empty rows.
 * Files, agent downloads and published bundles must agree on the project's bytes.
 * Keep the full layout if an older reader could discard any of the new material.
 */
export function projectFileJson(p: Project): string {
  const fits = (q: Project) => q.scenes.length === SCENES && q.tracks.length <= LEGACY_TRACKS
    && q.scenes.every((s, i) => i < LEGACY_SCENES || (s.name === `${i + 1}` && Object.keys(s).length === 1))
    && q.tracks.every(t => t.slots.every((c, i) => i < LEGACY_SCENES ? !c?.meter : c === null))
    && !q.arrangement?.meter?.length
    && !q.arrangement?.lanes.some(lane => lane.some(r => r.clip || r.slot >= LEGACY_SCENES));
  // An old reader drops snapshots it cannot load. Keep the entire song in one format.
  const ctx = p.context;
  const snapshots = [...(ctx?.variants ?? []), ...(ctx?.objectives ?? []).flatMap(o => [o.baseline, ...o.iterations])];
  if (!fits(p) || snapshots.some(s => s.project && !fits(s.project))) return JSON.stringify(p, null, 1);
  const trim = (q: Project) => ({
    ...q, scenes: q.scenes.slice(0, LEGACY_SCENES),
    tracks: q.tracks.map(t => ({ ...t, slots: t.slots.slice(0, LEGACY_SCENES) })),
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
  const { sidechain, keymap, mix, ms, ...rest } = r;
  return {
    ...rest,
    params,
    ...(finite(mix) && mix < 1 ? { mix: Math.max(0, mix) } : {}),
    ...(ms === 'mid' || ms === 'side' ? { ms } : {}),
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
    returns: (Array.isArray(p.returns) ? emptyReturns(Math.max(1, Math.min(MAX_RETURNS, p.returns.length))) : emptyReturns()).map((d, i) => {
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
        ...stripFields(b),
      };
    }),
    masterEffects: Array.isArray(p.masterEffects) ? p.masterEffects.slice(0, BUS_FX).map(normalizeRef) : [],
    ...(p.arrangement ? { arrangement: dropOrphanAutomation(normalizeArrangement(p.arrangement, p.tracks.length)!, p.tracks, p) } : {}),
    ...contextField(p.context),
    meta: normalizeMeta(p.meta),
    scenes: Array.from({ length: SCENES }, (_, i) => {
      const s = p.scenes[i];
      const { follow, ...rest } = s ?? {};
      return {
        ...rest,
        name: typeof s?.name === 'string' ? s.name : `${i + 1}`,
        ...(validFollow(follow) ? { follow: { bars: follow.bars, action: follow.action, ...(follow.chance !== undefined ? { chance: follow.chance } : {}) } } : {}),
      };
    }),
    tracks: normalizeOutputs(p.tracks.map((t, i) => {
      const { editor, editorLocked, sends, group, output, frozen, hpf: _h, lpf: _l, width: _w, ...rest } = t;
      const sendList = Array.isArray(sends) ? normalizeSends(sends, Array.isArray(p.returns) ? Math.max(1, Math.min(MAX_RETURNS, p.returns.length)) : 2) : [];
      const isGroup = group === true;
      return {
        ...rest,
        name: typeof t.name === 'string' ? t.name : `${i + 1}`,
        color: typeof t.color === 'string' ? t.color : TRACK_COLORS[i % TRACK_COLORS.length]!,
        instrument: t.instrument && !isGroup ? normalizeRef(t.instrument) : null,
        effects: Array.isArray(t.effects) ? t.effects.slice(0, TRACK_FX).map(normalizeRef) : [],
        // JSON turns -Infinity (silence) into null.
        volume: typeof t.volume === 'number' && !Number.isNaN(t.volume) ? t.volume : (t.volume as unknown) === null ? -70 : -6,
        pan: finite(t.pan) ? Math.min(1, Math.max(-1, t.pan)) : 0,
        mute: t.mute === true,
        solo: t.solo === true,
        slots: Array.from({ length: SCENES }, (_, j) => {
          const c = t.slots[j];
          return c && !isGroup ? normalizeClip(c) : null;
        }),
        ...(editor !== undefined && EDITORS.includes(editor) ? { editor } : {}),
        ...(editorLocked !== undefined ? { editorLocked: editorLocked === true } : {}),
        ...(sendList.some((x) => x) ? { sends: sendList } : {}),
        ...(isGroup ? { group: true as const } : {}),
        ...(typeof output === 'string' && output ? { output } : {}),
        ...stripFields(t),
        ...(!isGroup && validFrozen(frozen) ? { frozen: { sample: frozen.sample, frames: frozen.frames, ...(finite(frozen.at) ? { at: frozen.at } : {}) } } : {}),
      };
    })),
  };
}

/** A strip's tone and width, clamped; settings that do nothing are left out (old files round-trip). */
export function stripFields(s: StripSettings): StripSettings {
  const hpf = normalHpf(s.hpf);
  const lpf = normalLpf(s.lpf);
  const width = normalWidth(s.width);
  return { ...(hpf !== undefined ? { hpf } : {}), ...(lpf !== undefined ? { lpf } : {}), ...(width !== undefined ? { width } : {}) };
}

function validFrozen(f: unknown): f is Frozen {
  if (typeof f !== 'object' || f === null) return false;
  const o = f as Record<string, unknown>;
  return typeof o.sample === 'string' && o.sample.length > 0 && typeof o.frames === 'number' && Number.isInteger(o.frames) && o.frames > 0;
}

/**
 * Keep only outputs that name a group track and make no loop: a track whose
 * output is missing, not a group, itself or part of a cycle goes to the master.
 */
export function normalizeOutputs(tracks: readonly Track[]): Track[] {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return tracks.map((t) => {
    if (t.output === undefined) return t as Track;
    let ok = false;
    const seen = new Set<string>([t.id]);
    for (let id: string | undefined = t.output; id !== undefined;) {
      const g = byId.get(id);
      if (!g || !g.group || seen.has(id)) break;
      seen.add(id);
      if (g.output === undefined) { ok = true; break; }
      id = g.output;
    }
    if (ok) return t as Track;
    const { output: _drop, ...rest } = t;
    return rest as Track;
  });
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

/** One send per return: a malformed or silent one becomes null. JSON turns -Infinity into null. */
function normalizeSends(sends: readonly unknown[], returns: number): (Send | null)[] {
  return RETURN_NAMES.slice(0, returns).map((_, r) => {
    const x = sends[r] as Record<string, unknown> | null | undefined;
    if (!x || typeof x !== 'object' || typeof x.db !== 'number' || !Number.isFinite(x.db) || x.db <= -70) return null;
    return { db: Math.min(6, x.db), ...(x.pre === true ? { pre: true } : {}) };
  });
}

/** Automation lanes whose device is in no chain, or whose strip is gone, go. */
function dropOrphanAutomation(a: Arrangement, tracks: readonly Track[], p?: Project): Arrangement {
  if (!a.automation) return a;
  const ids = new Set<string>();
  const strips = new Set<string>();
  for (const t of tracks ?? []) if (t?.id) strips.add(t.id);
  for (const b of Array.isArray(p?.returns) ? p.returns : []) if (b?.id) strips.add(b.id);
  const mixOk = (device: string, param: string) => {
    const id = mixStrip(device);
    if (id === null || !strips.has(id)) return false;
    if (param === 'volume' || param === 'pan') return true;
    // Sends belong to tracks only, and name a return that exists.
    return param.startsWith('send:') && !(p?.returns ?? []).some((b) => b?.id === id) && strips.has(param.slice(5)) && (p?.returns ?? []).some((b) => b?.id === param.slice(5));
  };
  for (const t of tracks ?? []) {
    if (t?.instrument?.id) ids.add(t.instrument.id);
    for (const fx of Array.isArray(t?.effects) ? t.effects : []) if (fx?.id) ids.add(fx.id);
  }
  for (const b of Array.isArray(p?.returns) ? p.returns : []) for (const fx of Array.isArray(b?.effects) ? b.effects : []) if (fx?.id) ids.add(fx.id);
  for (const fx of Array.isArray(p?.masterEffects) ? p.masterEffects : []) if (fx?.id) ids.add(fx.id);
  const automation = a.automation.filter((l) => ids.has(l.device) || mixOk(l.device, l.param));
  const { automation: _drop, ...rest } = a;
  return automation.length ? { ...rest, automation } : rest;
}

/** Validate an untrusted project (from a file or storage). Returns a reason on failure. */
export function checkProject(p: unknown): Project | string {
  if (typeof p !== 'object' || p === null) return 'not an object';
  const o = p as Record<string, unknown>;
  if (o.format !== PROJECT_FORMAT) return `unknown format ${String(o.format)}`;
  if (typeof o.bpm !== 'number' || o.bpm < 20 || o.bpm > 300) return 'bad bpm';
  if (!Array.isArray(o.tracks) || o.tracks.length < 1 || o.tracks.length > MAX_TRACKS) return 'bad tracks';
  if (!Array.isArray(o.scenes) || (o.scenes.length !== LEGACY_SCENES && o.scenes.length !== SCENES)) return 'bad scenes';
  if (o.masterVolume !== undefined && typeof o.masterVolume !== 'number') return 'bad master volume';
  const arr = checkArrangement(o.arrangement);
  if (arr) return arr;
  if (o.returns !== undefined && (!Array.isArray(o.returns) || o.returns.length > MAX_RETURNS)) return 'bad returns';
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
    if (!Array.isArray(t.slots) || t.slots.length !== o.scenes.length) return 'bad slots';
    if (t.editor !== undefined && !EDITORS.includes(t.editor as string)) return 'bad editor';
    if (t.editorLocked !== undefined && typeof t.editorLocked !== 'boolean') return 'bad editor lock';
    if (t.sends !== undefined && !Array.isArray(t.sends)) return 'bad sends';
    if (Array.isArray(t.effects) && t.effects.length > TRACK_FX) return 'too many effects';
    if (t.group !== undefined && typeof t.group !== 'boolean') return 'bad group';
    if (t.output !== undefined && typeof t.output !== 'string') return 'bad output';
    if (t.frozen !== undefined && !validFrozen(t.frozen)) return 'bad freeze';
    for (const r of [t.instrument, ...(Array.isArray(t.effects) ? t.effects : [])] as (Record<string, unknown> | null | undefined)[]) {
      if (r == null) continue;
      if (typeof r !== 'object' || typeof r.id !== 'string' || typeof r.kind !== 'string') return 'bad device';
      if (r.bypass !== undefined && typeof r.bypass !== 'boolean') return 'bad bypass';
      if (r.sidechain !== undefined && typeof r.sidechain !== 'string') return 'bad sidechain';
      if (r.keymap !== undefined) { const why = checkKeymap(r.keymap); if (why) return why; }
    }
    for (const c of t.slots as (Record<string, unknown> | null)[]) {
      if (c === null) continue;
      const reason = checkClip(c);
      if (reason) return reason;
    }
  }
  return p as Project;
}


/** Validate a clip wherever it is stored. */
export function checkClip(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return 'bad clip';
  const c = value as Record<string, unknown>;
  if (!Number.isSafeInteger(c.lengthTicks) || (c.lengthTicks as number) <= 0 || !Array.isArray(c.notes)) return 'bad clip';
  if (c.meter !== undefined && !validMeter({ ...(c.meter as Meter), bar: 1 })) return 'bad clip meter';
  if (c.torus !== undefined && !validTorusPattern(c.torus, c.lengthTicks as number)) return 'bad Torus performance';
  if (c.audio !== undefined) { const why = checkAudio(c.audio); if (why) return why; }
  for (const n of c.notes as Record<string, unknown>[]) {
    if (typeof n !== 'object' || n === null) return 'bad note';
    if (n.fx !== undefined && !Array.isArray(n.fx)) return 'bad note fx';
  }
  return null;
}

export function normalizeClip(c: Clip): Clip {
  return { ...c, notes: c.notes.map(normalizeNote), ...(c.audio ? { audio: normalizeAudio(c.audio) } : {}) };
}
