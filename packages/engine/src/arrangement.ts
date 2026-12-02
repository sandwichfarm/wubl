import { newId, SCENES, TRACKS } from './project.ts';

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
  readonly startTick: number;
  readonly lengthTicks: number;
  readonly offsetTicks: number;
}

/** A named point on the timeline (a scene placed or launched while recording). */
export interface Marker { readonly tick: number; readonly name: string }

/** The loop brace, in song ticks. While `on`, the transport cycles [startTick, endTick). */
export interface Loop { readonly startTick: number; readonly endTick: number; readonly on: boolean }

export interface Arrangement {
  /** One lane per track; regions in a lane never overlap (see `placeRegion`). Sorted by start. */
  readonly lanes: readonly (readonly Region[])[];
  readonly loop: Loop;
  readonly markers: readonly Marker[];
}

export function emptyArrangement(): Arrangement {
  return { lanes: Array.from({ length: TRACKS }, () => []), loop: { startTick: 0, endTick: 4 * 3840, on: false }, markers: [] };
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
  if (!Array.isArray(o.lanes) || o.lanes.length !== TRACKS) return 'bad lanes';
  for (const lane of o.lanes) if (!Array.isArray(lane)) return 'bad lane';
  return null;
}

/**
 * Fill defaults and drop malformed regions and markers, so hand edits and
 * older files load. Overlaps are resolved in lane order (later wins).
 */
export function normalizeArrangement(a: Arrangement | undefined): Arrangement | undefined {
  if (!a) return undefined;
  const lanes = Array.from({ length: TRACKS }, (_, i) => {
    let lane: Region[] = [];
    const raw = (a.lanes?.[i] ?? []) as Region[];
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      if (!int(r.slot, 0) || r.slot >= SCENES || !int(r.startTick, 0) || !int(r.lengthTicks, 1)) continue;
      const reg: Region = { id: typeof r.id === 'string' && r.id ? r.id : newId('rgn'), slot: r.slot, startTick: r.startTick, lengthTicks: r.lengthTicks, offsetTicks: int(r.offsetTicks, 0) ? r.offsetTicks : 0 };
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
  return { lanes, loop, markers };
}
