import { normalizeMeter, validMeter, type MeterPoint } from './meter.ts';
import { checkClip, normalizeClip, DEFAULT_TRACKS, MAX_TRACKS, newId, SCENES, type Clip } from './project.ts';
import type { TempoPoint } from './tempo.ts';
import { check_arrangement, edit_lane, import_lane, normalize_automation, normalize_tempo, normalize_timeline } from './generated/arrangement.js';

/**
 * A clip placed on the timeline. It plays the clip in slot `slot` of its own
 * track (the same clip GROOVE launches, so the editors edit both), from song
 * tick `startTick` for `lengthTicks`, starting `offsetTicks` into the clip and
 * looping the clip for as long as the region lasts.
 *
 * Regions refer to a slot, not a clip id: one clip object may sit in several
 * slots, and a slot is what the musician sees and edits.
 */
export interface Region {
  readonly id: string;
  readonly slot: number;
  /** Self-contained note or gesture material, independent of the Groove slot. */
  readonly clip?: Clip;
  readonly startTick: number;
  readonly lengthTicks: number;
  readonly offsetTicks: number;
}

/** A named point on the timeline (a scene placed or launched while recording). */
export interface Marker { readonly tick: number; readonly name: string }

/** The loop brace, in song ticks. While `on`, the transport cycles [startTick, endTick). */
export interface Loop { readonly startTick: number; readonly endTick: number; readonly on: boolean }

/** A point of an automation lane: at song tick `tick`, the param is `value` (native units, like p-locks). */
export interface AutoPoint { readonly tick: number; readonly value: number }

/**
 * Automation of one device param on the timeline. The lane belongs to the
 * track holding `device` (its instrument or an effect). Between points the
 * value moves linearly; before the first and after the last it holds.
 *
 * A strip lane has `device` `mix:<track or return id>` (see `mixDevice`) and
 * `param` `volume` (dB), `pan` (-1..1) or `send:<return id>` (dB).
 */
export interface AutoLane {
  /** DeviceRef.id */
  readonly device: string;
  readonly param: string;
  /** Sorted by tick, unique ticks. */
  readonly points: readonly AutoPoint[];
}

export interface Arrangement {
  /** One lane per track; regions in a lane never overlap (see `placeRegion`). Sorted by start. */
  readonly lanes: readonly (readonly Region[])[];
  readonly loop: Loop;
  readonly markers: readonly Marker[];
  /** Tempo points, sorted by tick, unique ticks. Absent: the project bpm throughout. */
  readonly tempo?: readonly TempoPoint[];
  /** Time signatures by one-based bar. Missing means 4/4. */
  readonly meter?: readonly MeterPoint[];
  /** Param automation lanes, at most one per (device, param). */
  readonly automation?: readonly AutoLane[];
}

/** The automation `device` of a strip: a track's (or group's) or a return's mixer strip. */
export function mixDevice(stripId: string): string { return `mix:${stripId}`; }
/** The strip id of a `mix:` automation device, or null for a module. */
export function mixStrip(device: string): string | null { return device.startsWith('mix:') ? device.slice(4) : null; }
/** Strip params that automate: the fader, the pan and each send. */
export const MIX_PARAMS = ['volume', 'pan'] as const;
export function sendParam(returnId: string): string { return `send:${returnId}`; }

export function emptyArrangement(tracks = DEFAULT_TRACKS): Arrangement {
  return { lanes: Array.from({ length: tracks }, () => []), loop: { startTick: 0, endTick: 4 * 3840, on: false }, markers: [] };
}

export function regionEnd(r: Region): number { return r.startTick + r.lengthTicks; }

export function newRegion(slot: number, startTick: number, lengthTicks: number, offsetTicks = 0): Region {
  return { id: newId('rgn'), slot, startTick, lengthTicks, offsetTicks };
}

/**
 * Put `r` into a lane: whatever it covers of other regions goes (the edited
 * region wins), the parts of them outside it stay, trimmed. Pure; the result is
 * sorted by start. A region with the same id is replaced.
 */
export function placeRegion(lane: readonly Region[], r: Region): Region[] {
  if (!lane.length) return [r];
  const rows = new Float64Array((lane.length + 1) * 4);
  for (let i = 0; i <= lane.length; i++) {
    const x = i === lane.length ? r : lane[i]!;
    rows[i * 4] = Number(x.id === r.id);
    rows[i * 4 + 1] = x.startTick;
    rows[i * 4 + 2] = x.lengthTicks;
    rows[i * 4 + 3] = x.offsetTicks;
  }
  const plan = edit_lane(rows);
  const out: Region[] = [];
  let i = 0;
  while (i < plan.length) {
    const code = plan[i++]!;
    if (code >= 0) {
      out.push(code === lane.length ? r : lane[code]!);
      continue;
    }
    const x = lane[plan[i++]!]!;
    const startTick = plan[i++]!, lengthTicks = plan[i++]!, offsetTicks = plan[i++]!;
    if (startTick === x.startTick) {
      out.push({ ...x, lengthTicks });
    } else {
      const id = code === -2 ? newId('rgn') : x.id;
      out.push({ ...x, id, startTick, lengthTicks, offsetTicks });
    }
  }
  return out;
}

/** The song tick at which the last region ends (0 when the timeline is empty). */
export function songEnd(arr: Arrangement | undefined): number {
  let end = 0;
  for (const lane of arr?.lanes ?? []) for (const r of lane) end = Math.max(end, regionEnd(r));
  return end;
}

export function hasRegions(arr: Arrangement | undefined): boolean {
  return !!arr && arr.lanes.some((l) => l.length > 0);
}

// Scan for host-owned clips in one pass, without transferring note data.
function validInlineClips(lane: readonly Region[]): boolean {
  for (const r of lane) {
    const clip = r?.clip;
    if (clip !== undefined && (clip?.audio !== undefined || checkClip(clip) !== null)) return false;
  }
  return true;
}

/** Validate an untrusted arrangement: returns a reason on failure, else null. */
export function checkArrangement(a: unknown): string | null {
  if (a === undefined) return null;
  return check_arrangement(a, MAX_TRACKS, validInlineClips, (m: MeterPoint[]) => m.every(validMeter)) ?? null;
}

// A typed buffer must not coerce strings, booleans or null into valid song data.
const numeric = (v: unknown) => typeof v === 'number' ? v : NaN;

/** Intern ids for the lifetime of this import and keep clips in the host. */
function importLane(raw: readonly Region[]): Region[] {
  if (!raw.length) return [];
  const names = [''];
  const ids = new Map<string, number>();
  const intern = (name: string) => {
    const known = ids.get(name);
    if (known !== undefined) return known;
    const id = names.push(name) - 1;
    ids.set(name, id);
    return id;
  };
  const rows = new Float64Array(raw.length * 6);
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    const j = i * 6;
    if (!r || typeof r !== 'object') continue;
    rows[j] = typeof r.id === 'string' && r.id ? intern(r.id) : 0;
    rows[j + 1] = numeric(r.startTick);
    rows[j + 2] = numeric(r.lengthTicks);
    rows[j + 3] = numeric(r.offsetTicks);
    rows[j + 4] = numeric(r.slot);
    rows[j + 5] = Number(r.clip !== undefined);
  }
  const clips = new Map<number, Clip>();
  const readClip = (index: number) => {
    const clip = raw[index]!.clip;
    if (!clip || clip.audio || checkClip(clip) !== null) return false;
    clips.set(index, normalizeClip(clip));
    return true;
  };
  const plan = import_lane(rows, SCENES, () => intern(newId('rgn')), readClip);
  const lane: Region[] = [];
  for (let i = 0; i < plan.length; i += 5) {
    const source = plan[i]!, clip = clips.get(source);
    lane.push({
      ...(clip ? { clip } : {}), id: names[plan[i + 1]!]!, slot: raw[source]!.slot,
      startTick: plan[i + 2]!, lengthTicks: plan[i + 3]!, offsetTicks: plan[i + 4]!,
    });
  }
  return lane;
}

/**
 * Fill defaults and drop malformed regions and markers, so hand edits and
 * older files load. Overlaps are resolved in lane order (later wins).
 */
export function normalizeArrangement(a: Arrangement | undefined, tracks = a?.lanes?.length ?? DEFAULT_TRACKS): Arrangement | undefined {
  if (!a) return undefined;
  const lanes = Array.from({ length: tracks }, (_, i) => importLane(a.lanes?.[i] ?? []));
  const { loop, markers }: Pick<Arrangement, 'loop' | 'markers'> = normalize_timeline(a);
  const tempo = normalizeTempo(a.tempo);
  const automation = normalizeAutomation(a.automation);
  const meter = normalizeMeter(a.meter);
  return { lanes, loop, markers, ...(meter.length ? { meter } : {}), ...(tempo.length ? { tempo } : {}), ...(automation.length ? { automation } : {}) };
}

/** Drop malformed tempo points, clamp bpm, sort, last wins on a tick. */
export function normalizeTempo(t: unknown): TempoPoint[] {
  if (!Array.isArray(t)) return [];
  const rows = new Float64Array(t.length * 3);
  for (let i = 0; i < t.length; i++) {
    const p: Partial<TempoPoint> | null = t[i];
    if (!p || typeof p !== 'object') { rows[i * 3] = NaN; continue; }
    rows[i * 3] = numeric(p.tick);
    rows[i * 3 + 1] = numeric(p.bpm);
    rows[i * 3 + 2] = numeric(p.ramp);
  }
  const plan = normalize_tempo(rows);
  const out: TempoPoint[] = [];
  for (let i = 0; i < plan.length; i += 3) {
    const tick = plan[i]!, bpm = plan[i + 1]!, ramp = plan[i + 2]!;
    out.push(ramp ? { tick, bpm, ramp } : { tick, bpm });
  }
  return out;
}

/** Transfer automation as [device+param handle, point count, tick, value, ...] per lane. */
export function normalizeAutomation(a: unknown): AutoLane[] {
  if (!Array.isArray(a)) return [];
  const keys = new Map<string, number>();
  const labels: Pick<AutoLane, 'device' | 'param'>[] = [];
  const rows: number[] = [];
  for (const lane of a as Partial<AutoLane>[]) {
    if (!lane || typeof lane !== 'object') continue;
    const { device, param, points } = lane;
    if (typeof device !== 'string' || !device || typeof param !== 'string' || !param) continue;
    const key = `${device}\u0000${param}`;
    const id = keys.get(key) ?? keys.size;
    keys.set(key, id);
    labels.push({ device, param });
    const data: readonly AutoPoint[] = Array.isArray(points) ? points : [];
    rows.push(id, data.length);
    for (const p of data) {
      if (!p || typeof p !== 'object') rows.push(NaN, NaN);
      else rows.push(numeric(p.tick), numeric(p.value));
    }
  }
  const plan = normalize_automation(rows);
  const out: AutoLane[] = [];
  let i = 0;
  while (i < plan.length) {
    const source = plan[i++]!, count = plan[i++]!;
    const points: AutoPoint[] = [];
    for (let j = 0; j < count; j++) points.push({ tick: plan[i++]!, value: plan[i++]! });
    out.push({ ...labels[source]!, points });
  }
  return out;
}
