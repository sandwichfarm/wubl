import { TICKS_PER_BAR, TICKS_PER_STEP } from './time.ts';

export const PROJECT_FORMAT = 'wubl.project/1';
export const TRACKS = 8;
export const SCENES = 8;

export interface Note {
  /** Start, in ticks from the clip start. */
  readonly tick: number;
  /** Length in ticks (> 0). */
  readonly dur: number;
  /** MIDI note number. Drum devices map voice i to 36 + i. */
  readonly pitch: number;
  /** 0..1 */
  readonly vel: number;
}

export interface Clip {
  readonly id: string;
  readonly name: string;
  readonly lengthTicks: number;
  readonly notes: readonly Note[];
}

export interface DeviceRef {
  /** Instance id, unique in the project. */
  readonly id: string;
  /** Bundled device id (`drums`, `poly`, …) or a napplet address. */
  readonly kind: string;
  readonly params: Readonly<Record<string, number>>;
  readonly state?: unknown;
}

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
}

export interface Scene { readonly name: string }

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
  };
}

/** Step-sequencer helper: a note at step s (1/16) for drum voice v. */
export function stepNote(step: number, voice: number, vel = 0.8): Note {
  return { tick: step * TICKS_PER_STEP, dur: TICKS_PER_STEP, pitch: 36 + voice, vel };
}

/** Validate an untrusted project (from a file or storage). Returns a reason on failure. */
export function checkProject(p: unknown): Project | string {
  if (typeof p !== 'object' || p === null) return 'not an object';
  const o = p as Record<string, unknown>;
  if (o.format !== PROJECT_FORMAT) return `unknown format ${String(o.format)}`;
  if (typeof o.bpm !== 'number' || o.bpm < 20 || o.bpm > 300) return 'bad bpm';
  if (!Array.isArray(o.tracks) || o.tracks.length !== TRACKS) return 'bad tracks';
  if (!Array.isArray(o.scenes) || o.scenes.length !== SCENES) return 'bad scenes';
  for (const t of o.tracks as Record<string, unknown>[]) {
    if (!Array.isArray(t.slots) || t.slots.length !== SCENES) return 'bad slots';
    for (const c of t.slots as (Record<string, unknown> | null)[]) {
      if (c === null) continue;
      if (typeof c.lengthTicks !== 'number' || c.lengthTicks <= 0 || !Array.isArray(c.notes)) return 'bad clip';
    }
  }
  return p as Project;
}
