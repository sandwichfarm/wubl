import { TICKS_PER_STEP, type Clip, type Note } from '@wubl/engine';

/**
 * Tracker layout of a clip, derived and never stored: notes are packed greedily into
 * lanes so no two notes in a lane overlap. Every note appears exactly once, so the
 * tracker is a lossless view of the same notes the roll and the steps edit.
 */
export interface Lanes { readonly lanes: readonly (readonly Note[])[] }

export function laneNotes(clip: Clip | null): Note[][] {
  if (!clip) return [[]];
  const sorted = [...clip.notes].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
  const lanes: Note[][] = [];
  const ends: number[] = [];
  for (const n of sorted) {
    let i = ends.findIndex((e) => e <= n.tick);
    if (i < 0) { i = lanes.length; lanes.push([]); ends.push(0); }
    lanes[i]!.push(n);
    ends[i] = n.tick + n.dur;
  }
  return lanes.length ? lanes : [[]];
}

export type CellKind = 'note' | 'off' | 'hold' | 'empty';
export interface Cell { kind: CellKind; note?: Note; offGrid?: boolean }

/** What a lane shows on a row: a note starting, the row where it ends (OFF), a held note, or nothing. */
export function cellAt(lane: readonly Note[], row: number): Cell {
  const a = row * TICKS_PER_STEP;
  const b = a + TICKS_PER_STEP;
  const start = lane.find((n) => n.tick >= a && n.tick < b);
  if (start) return { kind: 'note', note: start, offGrid: start.tick !== a };
  const ended = lane.find((n) => n.tick + n.dur >= a && n.tick + n.dur < b);
  if (ended) return { kind: 'off', note: ended };
  const held = lane.find((n) => n.tick < a && n.tick + n.dur > a);
  if (held) return { kind: 'hold', note: held };
  return { kind: 'empty' };
}

const NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];
export const noteName = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`;
export const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).toUpperCase().padStart(2, '0');

/**
 * Write a note into a lane at a row, tracker style: it lasts until the next note in the lane
 * (or the clip end), and a note already sounding there is cut to end here.
 */
export function writeNote(clip: Clip, lane: readonly Note[], row: number, pitch: number, vel: number): Note[] {
  const tick = row * TICKS_PER_STEP;
  const existing = lane.find((n) => n.tick === tick);
  if (existing) return clip.notes.map((n) => (n === existing ? { ...n, pitch } : n));
  const next = lane.filter((n) => n.tick > tick).reduce((m, n) => Math.min(m, n.tick), clip.lengthTicks);
  const cut = lane.find((n) => n.tick < tick && n.tick + n.dur > tick);
  const notes = clip.notes.map((n) => (n === cut ? { ...n, dur: tick - n.tick } : n));
  return [...notes, { tick, dur: next - tick, pitch, vel }];
}

/** OFF: end the note sounding in this lane at this row. */
export function writeOff(clip: Clip, lane: readonly Note[], row: number): Note[] {
  const tick = row * TICKS_PER_STEP;
  const held = lane.find((n) => n.tick < tick && n.tick + n.dur > tick);
  return held ? clip.notes.map((n) => (n === held ? { ...n, dur: tick - n.tick } : n)) : [...clip.notes];
}
