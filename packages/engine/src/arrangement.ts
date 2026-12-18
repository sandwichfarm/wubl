import { normalizeMeter, validMeter, type MeterPoint } from './meter.ts';
import { checkClip, normalizeClip, DEFAULT_TRACKS, MAX_TRACKS, newId, SCENES, type Clip } from './project.ts';
import { MAX_BPM, MIN_BPM, type TempoPoint } from './tempo.ts';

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
  const a = r.startTick;
  const b = regionEnd(r);
  const out: Region[] = [];
  for (const x of lane) {
    if (x.id === r.id) continue;
    const xa = x.startTick;
    const xb = regionEnd(x);
    if (xb <= a || xa >= b) { out.push(x); continue; }
    if (xa < a) out.push({ ...x, lengthTicks: a - xa });
    if (xb > b) out.push({ ...x, id: xa < a ? newId('rgn') : x.id, startTick: b, lengthTicks: xb - b, offsetTicks: x.offsetTicks + (b - xa) });
  }
  out.push(r);
  out.sort((p, q) => p.startTick - q.startTick);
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

const int = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;

/** Validate an untrusted arrangement: returns a reason on failure, else null. */
export function checkArrangement(a: unknown): string | null {
  if (a === undefined) return null;
  if (typeof a !== 'object' || a === null) return 'bad arrangement';
  const o = a as Record<string, unknown>;
  if (!Array.isArray(o.lanes) || o.lanes.length > MAX_TRACKS) return 'bad lanes';
  for (const lane of o.lanes) {
    if (!Array.isArray(lane)) return 'bad lane';
    for (const r of lane) if (r?.clip !== undefined && (r.clip?.audio !== undefined || checkClip(r.clip))) return 'bad timeline clip';
  }
  if (o.meter !== undefined && (!Array.isArray(o.meter) || o.meter.length > 10_000 || !o.meter.every(validMeter))) return 'bad meter';
  if (o.tempo !== undefined && !Array.isArray(o.tempo)) return 'bad tempo';
  if (o.automation !== undefined && !Array.isArray(o.automation)) return 'bad automation';
  return null;
}

/**
 * Fill defaults and drop malformed regions and markers, so hand edits and
 * older files load. Overlaps are resolved in lane order (later wins).
 */
export function normalizeArrangement(a: Arrangement | undefined, tracks = a?.lanes?.length ?? DEFAULT_TRACKS): Arrangement | undefined {
  if (!a) return undefined;
  const lanes = Array.from({ length: tracks }, (_, i) => {
    let lane: Region[] = [];
    const raw = (a.lanes?.[i] ?? []) as Region[];
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      if (!int(r.slot, 0) || r.slot >= SCENES || !int(r.startTick, 0) || !int(r.lengthTicks, 1)) continue;
      const clip = r.clip && !r.clip.audio && checkClip(r.clip) === null ? normalizeClip(r.clip) : undefined;
      if (r.clip !== undefined && !clip) continue;
      const reg: Region = { ...(clip ? { clip } : {}), id: typeof r.id === 'string' && r.id ? r.id : newId('rgn'), slot: r.slot, startTick: r.startTick, lengthTicks: r.lengthTicks, offsetTicks: int(r.offsetTicks, 0) ? r.offsetTicks : 0 };
      lane = placeRegion(lane, reg);
    }
    return lane;
  });
  const l = a.loop as Partial<Loop> | undefined;
  const loop: Loop = l && int(l.startTick, 0) && int(l.endTick, 1) && l.endTick > l.startTick
    ? { startTick: l.startTick, endTick: l.endTick, on: l.on === true }
    : emptyArrangement().loop;
  const markers = (Array.isArray(a.markers) ? a.markers : [])
    .filter((m) => m && int(m.tick, 0) && typeof m.name === 'string')
    .map((m) => ({ tick: m.tick, name: m.name.slice(0, 16) }))
    .sort((x, y) => x.tick - y.tick);
  const tempo = normalizeTempo(a.tempo);
  const automation = normalizeAutomation(a.automation);
  const meter = normalizeMeter(a.meter);
  return { lanes, loop, markers, ...(meter.length ? { meter } : {}), ...(tempo.length ? { tempo } : {}), ...(automation.length ? { automation } : {}) };
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Sort by tick, keeping the last entry for a tick. */
function uniqueByTick<T extends { tick: number }>(xs: T[]): T[] {
  const m = new Map<number, T>();
  for (const x of xs) m.set(x.tick, x);
  return [...m.values()].sort((p, q) => p.tick - q.tick);
}

/** Drop malformed tempo points, clamp bpm, sort, last wins on a tick. */
export function normalizeTempo(t: unknown): TempoPoint[] {
  if (!Array.isArray(t)) return [];
  const pts: TempoPoint[] = [];
  for (const p of t as Partial<TempoPoint>[]) {
    if (!p || typeof p !== 'object' || !int(p.tick, 0) || !finite(p.bpm)) continue;
    const bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, p.bpm));
    pts.push(int(p.ramp, 1) ? { tick: p.tick, bpm, ramp: p.ramp } : { tick: p.tick, bpm });
  }
  return uniqueByTick(pts);
}

/** Drop malformed lanes and points, sort points, last wins on a tick and on a (device, param). Lanes without points go. */
export function normalizeAutomation(a: unknown): AutoLane[] {
  if (!Array.isArray(a)) return [];
  const lanes = new Map<string, AutoLane>();
  for (const l of a as Partial<AutoLane>[]) {
    if (!l || typeof l !== 'object' || typeof l.device !== 'string' || !l.device || typeof l.param !== 'string' || !l.param) continue;
    const points = uniqueByTick((Array.isArray(l.points) ? l.points : [])
      .filter((p) => p && typeof p === 'object' && int(p.tick, 0) && finite(p.value))
      .map((p) => ({ tick: p.tick, value: p.value })));
    const key = `${l.device}\u0000${l.param}`;
    lanes.delete(key);
    if (points.length) lanes.set(key, { device: l.device, param: l.param, points });
  }
  return [...lanes.values()];
}
