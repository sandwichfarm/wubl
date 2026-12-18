import { describe, expect, it } from 'vitest';
import { checkProject, emptyProject, normalizeProject } from '../src/project.ts';
import { emptyArrangement } from '../src/arrangement.ts';
import { MeterMap, type MeterPoint } from '../src/meter.ts';
import { Scheduler } from '../src/scheduler.ts';
import { PPQ } from '../src/time.ts';

const meter = [{ bar: 1, beats: 6, unit: 8 }, { bar: 3, beats: 7, unit: 8, groups: [2, 2, 3] }] satisfies MeterPoint[];

describe('musical meter', () => {
  it('uses 192 bars of 6/8 for 576 quarter notes', () => {
    const map = new MeterMap(meter.slice(0, 1));
    expect(map.tick(193)).toBe(576 * PPQ);
    expect(map.bar(576 * PPQ)).toBe(193);
  });

  it('round-trips an odd-meter change, including fractional bars and eighth-note snapping', () => {
    const map = new MeterMap(meter);
    expect(map.tick(3)).toBe(6 * PPQ);
    expect(map.tick(4)).toBe(9.5 * PPQ);
    expect(map.bar(map.tick(3.5))).toBe(3.5);
    expect(map.snap(6.3 * PPQ, true)).toBe(6.5 * PPQ);
    expect(map.position(6.75 * PPQ)).toBe('003.2.2');
  });

  it('persists signatures and rejects a grouping that does not sum to the numerator', () => {
    const p = { ...emptyProject(), arrangement: { ...emptyArrangement(), meter } };
    expect(normalizeProject(p).arrangement?.meter).toEqual(meter);
    expect(checkProject({ ...p, arrangement: { ...p.arrangement, meter: [{ ...meter[1], groups: [2, 2] }] } })).toBe('bad meter');
  });

  it('can skip unused metronome pulses and resume on the next compound pulse without shifting playback', () => {
    const project = { ...emptyProject(), bpm: 120, arrangement: { ...emptyArrangement(), meter } };
    const live = new Scheduler(project, 48000, 36000);
    const reference = new Scheduler(project, 48000, 36000);
    live.play(0);
    reference.play(0);
    const first = reference.next();
    expect(first.beats).toEqual([{ frame: 0, accent: true }]);
    expect(live.next(false)).toEqual({ ...first, beats: [] });
    const second = live.next(true);
    expect(second).toEqual(reference.next());
    expect(second.beats).toEqual([{ frame: 36000, accent: false }]);
  });

  it('uses song-meter pulses through a loop whose start skips the first signature', () => {
    const arrangement = { ...emptyArrangement(), meter, loop: { startTick: 6 * PPQ, endTick: 9.5 * PPQ, on: true } };
    const s = new Scheduler({ ...emptyProject(), bpm: 120, arrangement }, 48000, 512);
    s.play(6 * PPQ);
    const beats = [];
    while (s.frontier < 5 * 24000) beats.push(...s.next().beats);
    expect(beats.slice(0, 6)).toEqual([
      { frame: 0, accent: true }, { frame: 24000, accent: false }, { frame: 48000, accent: false },
      { frame: 84000, accent: true }, { frame: 108000, accent: false },
    ]);
  });
});
