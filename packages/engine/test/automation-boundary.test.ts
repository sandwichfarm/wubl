import { expect, it } from 'vitest';
import { emptyArrangement, type Arrangement } from '../src/arrangement.ts';
import { emptyProject } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';

const cut = (t: number, value: number) => ({ t, kind: 'param', id: 'cut', value });

function seek(launchQuantum: number, song: number, before: number, changes: Partial<Arrangement> = {}) {
  const project = emptyProject();
  const tracks = [{ ...project.tracks[0]!, instrument: { id: 'kit', kind: 'drums', params: {} } }];
  const points = [
    { tick: 0, value: 0 }, { tick: 958, value: 0 }, { tick: 959, value: 0.25 },
    { tick: 960, value: 1 }, { tick: 961, value: 0 },
  ];
  const automation = [{ device: 'kit', param: 'cut', points }];
  const arrangement = { ...emptyArrangement(1), automation, ...changes };
  const live = new Scheduler({ ...project, bpm: 120, launchQuantum, tracks, arrangement }, 48_000, 512);
  live.play();
  live.next();
  live.seek(song);
  for (let frame = 512; frame < before; frame += 512) live.next();
  return live;
}

it.each([
  { quantum: 21.07, song: 429, start: 13_312, at: 13_801 },
  { quantum: 255.16, song: 867, start: 8192, at: 8703 },
])('gives the tempo change sole ownership of the breakpoint and pulse at frame $at', ({ quantum, song, start, at }) => {
  // The outgoing song end rounds above tick 960 at the first split and
  // down to 960 at the second. Both projections belong to the new tempo.
  const live = seek(quantum, song, start, { tempo: [{ tick: 960, bpm: 90 }] });
  const split = live.next();
  expect(split.bpm).toBe(90);
  expect(split.beats).toEqual([{ frame: at, accent: false }]);
  expect(split.params.get('kit')).toEqual([cut(at - 25, 0.25), cut(at, 1)]);
  const after = live.next();
  expect(after.beats).toEqual([]);
  expect(after.params.get('kit')).toEqual([cut(at + 33, 0)]);
});

it('keeps a last-frame breakpoint when the outgoing song end rounds down to its tick', () => {
  // 255.16 + (960 - 867) projects to 348.15999999999997, one frame before 8704.
  const live = seek(255.16, 867, 8192);
  const before = live.next();
  expect(before.beats).toEqual([{ frame: 8703, accent: false }]);
  expect(before.params.get('kit')).toEqual([cut(8678, 0.25), cut(8703, 1)]);
  const after = live.next();
  expect(after.beats).toEqual([]);
  expect(after.params.get('kit')).toEqual([cut(8725, 0.15999999999996817), cut(8728, 0)]);
});

it('starts the new tempo on its exact frame even when its inverse falls just below the step', () => {
  // 1 + (1024.08 - 65.08) is 959.9999999999999. The next tick must use
  // 90 BPM, with a single peak at the segment boundary.
  const live = seek(65.08, 1, 25_088, { tempo: [{ tick: 960, bpm: 90 }] });
  expect(live.next().params.get('kit')).toEqual([cut(25_577, 0.25)]);
  const split = live.next();
  expect(split.bpm).toBe(90);
  expect(split.song).toEqual([{ frame: 25_600, tick: 959.92 }, { frame: 25_602, tick: 960 }]);
  expect(split.beats).toEqual([{ frame: 25_602, accent: false }]);
  expect(split.params.get('kit')).toEqual([cut(25_600, 0.9399999999999693), cut(25_602, 1), cut(25_635, 0)]);
});

it.each([
  { quantum: 41.44, song: 940, at: 1536, grid: 1550, value: 0.44000000000005457 },
  { quantum: 41.60, song: 940, at: 1540, grid: 1550, value: 0.6000000000000227 },
  { quantum: 1023.92, song: 878, at: 27_648, grid: 27_650, value: 0.9199999999999591 },
])('keeps the breakpoint at frame $at before the next grid sample', ({ quantum, song, at, grid, value }) => {
  // The last inverse rounds to 960.0000000000001 on both sides of the edge.
  const live = seek(quantum, song, at - at % 512 - 512);
  const before = live.next();
  expect(before.beats).toEqual([]);
  expect(before.params.get('kit')).toEqual([cut(at - 25, 0.25)]);
  const after = live.next();
  expect(after.beats).toEqual([{ frame: at, accent: false }]);
  expect(after.params.get('kit')).toEqual([cut(at, 1), cut(grid, value), cut(at + 25, 0)]);
});

it('lands the loop start, its control and its accent together at the first unsent frame', () => {
  const loop = { startTick: 0, endTick: 960, on: true };
  const live = seek(41.44, 940, 1024, { loop });
  const before = live.next();
  expect(before.beats).toEqual([]);
  expect(before.params.get('kit')).toEqual([cut(1511, 0.25)]);
  const after = live.next();
  expect(after.song[0]).toEqual({ frame: 1536, tick: 0 });
  expect(after.beats).toEqual([{ frame: 1536, accent: true }]);
  expect(after.params.get('kit')).toEqual([cut(1536, 0)]);
});

it('keeps already owned automation until the queued stop lands inside the block', () => {
  const live = seek(20.72, 940, 1536);
  live.launch(0, null);
  expect(live.next().params.get('kit')).toEqual([cut(1536, 1), cut(1550, 0.44000000000005457)]);
});

it('starts automation at the actual return to the timeline, after the first grid sample', () => {
  const live = seek(20.72, 940, 1024);
  live.launch(0, null);
  live.next();
  live.backToTimeline(0);
  // The return lands at transport tick 62.16, song 960.72.
  expect(live.next().params.get('kit')).toEqual([cut(1554, 0.2799999999999727), cut(1561, 0)]);
});

it.each([21, 20.25])('retains whole-tick ownership when the launch interval becomes %s', launchQuantum => {
  const live = seek(21, 940, 1024);
  live.launch(0, null);
  live.next();
  live.backToTimeline(0);
  live.project = { ...live.project, launchQuantum };
  expect(live.next().params.get('kit')).toEqual([cut(1550, 0)]);
});

it.each([20.25, 21])('keeps the queued fractional return when the launch interval becomes %s', launchQuantum => {
  const live = seek(20.25, 940, 1024);
  live.launch(0, null);
  live.next();
  live.backToTimeline(0);
  live.project = { ...live.project, launchQuantum };
  expect(live.next().params.get('kit')).toEqual([cut(2025, 0)]);
});
