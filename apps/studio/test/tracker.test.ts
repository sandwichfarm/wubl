import { describe, expect, it } from 'vitest';
import { TICKS_PER_STEP as S, type Clip, type Note } from '@wubl/engine';
import { cellAt, laneNotes, writeNote, writeOff } from '../src/ui/tracker.ts';

const clip = (notes: Note[], steps = 16): Clip => ({ id: 'c', name: 'C', lengthTicks: steps * S, notes });
const sortKey = (n: Note) => `${n.tick}:${n.pitch}:${n.dur}:${n.vel}`;

describe('tracker view', () => {
  it('shows every note exactly once, chords included (lossless)', () => {
    const notes: Note[] = [
      { tick: 0, dur: 4 * S, pitch: 60, vel: 0.8 }, { tick: 0, dur: 4 * S, pitch: 64, vel: 0.8 }, { tick: 0, dur: 4 * S, pitch: 67, vel: 0.8 },
      { tick: 2 * S, dur: S, pitch: 72, vel: 0.5 }, { tick: 8 * S + 37, dur: 3 * S, pitch: 48, vel: 1 },
    ];
    const lanes = laneNotes(clip(notes));
    expect(lanes.flat().map(sortKey).sort()).toEqual(notes.map(sortKey).sort());
    for (const lane of lanes) for (let i = 1; i < lane.length; i++) expect(lane[i]!.tick).toBeGreaterThanOrEqual(lane[i - 1]!.tick + lane[i - 1]!.dur);
    // Every note starts on exactly one row of exactly one lane.
    let starts = 0;
    for (const lane of lanes) for (let r = 0; r < 16; r++) if (cellAt(lane, r).kind === 'note') starts++;
    expect(starts).toBe(notes.length);
    expect(cellAt(lanes.find((l) => l.some((n) => n.pitch === 48))!, 8).offGrid).toBe(true);
  });

  it('marks the row where a note ends as OFF', () => {
    const lane = laneNotes(clip([{ tick: 0, dur: 2 * S, pitch: 60, vel: 1 }]))[0]!;
    expect(cellAt(lane, 0).kind).toBe('note');
    expect(cellAt(lane, 1).kind).toBe('hold');
    expect(cellAt(lane, 2).kind).toBe('off');
    expect(cellAt(lane, 3).kind).toBe('empty');
  });

  it('writes tracker style: until the next note, cutting the one sounding', () => {
    const c = clip([{ tick: 0, dur: 16 * S, pitch: 60, vel: 1 }, { tick: 12 * S, dur: 4 * S, pitch: 62, vel: 1 }]);
    const lane = laneNotes(c)[0]!;
    const out = writeNote(c, lane, 4, 65, 0.7);
    const added = out.find((n) => n.pitch === 65)!;
    expect(added).toEqual({ tick: 4 * S, dur: 12 * S, pitch: 65, vel: 0.7 });
    expect(out.find((n) => n.pitch === 60)!.dur).toBe(4 * S);
    const off = writeOff({ ...c, notes: out }, laneNotes({ ...c, notes: out })[0]!, 6);
    expect(off.find((n) => n.pitch === 65)!.dur).toBe(2 * S);
  });
});
