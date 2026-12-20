import { regionEnd, type Region } from './arrangement.ts';
import type { Clip, Note } from './project.ts';
import { swingTick } from './time.ts';

/** A linear piece of the song map: transport [t0, t1) plays song from s0; `cap` is where the piece's song time ends (a wrap), else Infinity. */
export interface Piece { readonly t0: number; readonly t1: number; readonly s0: number; readonly cap: number }

/** Normalized lanes are sorted and disjoint. A region ending exactly at the window is past. */
export function firstRegion(lane: readonly Region[], tick: number) {
  let lo = 0, hi = lane.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (regionEnd(lane[mid]!) <= tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface Window { from: number; to: number; swing: number }
interface Hit { T: number; n: Note; off: number; r: Region; clip: Clip }

// Imported clips can be out of order. Never reorder coincident notes or mutate the project.
// The array is immutable, so the one-time ordering check survives edits to unrelated clips.
const sorted = new WeakMap<readonly Note[], boolean>();
function indexed(notes: readonly Note[]): boolean {
  if (notes.length < 48) return false;
  let ordered = sorted.get(notes);
  if (ordered === undefined) {
    ordered = notes.every((n, i) => i === 0 || notes[i - 1]!.tick <= n.tick);
    sorted.set(notes, ordered);
  }
  return ordered;
}

function firstNote(notes: readonly Note[], tick: number) {
  let lo = 0, hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid]!.tick < tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function inRegion(pc: Piece, r: Region, clip: Clip, window: Window, hits?: Hit[]): Hit[] | undefined {
  const end = regionEnd(r);
  const a = Math.max(pc.s0, r.startTick);
  const b = Math.min(pc.s0 + (pc.t1 - pc.t0), end);
  if (a >= b) return hits;
  const length = clip.lengthTicks;
  const base = r.startTick - r.offsetTicks;
  const cap = Math.min(end, pc.cap);
  const seek = indexed(clip.notes);
  const last = Math.floor((b - 1 - base) / length);
  for (let k = Math.floor((a - base) / length); k <= last; k++) {
    const origin = base + k * length;
    const start = seek ? firstNote(clip.notes, a - origin) : 0;
    for (let i = start; i < clip.notes.length; i++) {
      const n = clip.notes[i]!;
      const tick = origin + n.tick;
      if (seek && tick >= b) break;
      if (n.tick < 0 || n.tick >= length || n.dur <= 0 || tick < a || tick >= b) continue;
      const swung = swingTick(tick, window.swing);
      const played = swung >= cap ? tick : swung;
      const T = pc.t0 + (played - pc.s0);
      if (T < window.from || T >= window.to) continue;
      (hits ??= []).push({ T, n, off: T + Math.min(n.dur, cap - played), r, clip });
    }
  }
  return hits;
}

/** Visit intersecting regions only. Leave the hit list unallocated on a quiet block. */
export function timelineHits(pieces: readonly Piece[], lane: readonly Region[], slots: readonly (Clip | null)[], window: Window) {
  let hits: Hit[] | undefined;
  for (const pc of pieces) {
    const end = pc.s0 + (pc.t1 - pc.t0);
    for (let j = firstRegion(lane, pc.s0); j < lane.length; j++) {
      const r = lane[j]!;
      if (r.startTick >= end) break;
      const clip = r.clip ?? slots[r.slot];
      if (clip && clip.lengthTicks > 0) hits = inRegion(pc, r, clip, window, hits);
    }
  }
  return hits;
}
