import { expect, it } from 'vitest';
import { torusBody, torusScene } from '@wubl/device-torus/performance';
import { emptyArrangement, newRegion, type Arrangement } from '../src/arrangement.ts';
import { checkProject, emptyClip, emptyProject, normalizeProject, type Clip, type Track } from '../src/project.ts';
import { Scheduler, type BlockPlan } from '../src/scheduler.ts';

// 41.16 + (960 - 940) + 2 * 960 is 1981.16. Recomputing the end from
// the previous wrap gives 1981.1599999999999, inside the outgoing piece.
const wraps = [
  { start: 1024, frame: 1404, anchor: { frame: 1033, tick: 943.84 } },
  { start: 23_040, frame: 23_454, anchor: { frame: 23_060, tick: 942.84 } },
  { start: 45_056, frame: 45_504, anchor: { frame: 45_064, tick: 940.84 } },
];

function drums(sentinel: boolean): Clip {
  const notes = [{ tick: 1, dur: 1, pitch: 36, vel: 1 }, { tick: 959, dur: 4, pitch: 37, vel: 1 }];
  if (sentinel) notes.push({ tick: 960, dur: 1, pitch: 60, vel: 1 });
  return { ...emptyClip(), lengthTicks: sentinel ? 1920 : 960, notes };
}

function track(base: Track, source: Clip, kind: string): Track {
  const instrument = { id: kind, kind, params: {} };
  return { ...base, instrument, slots: base.slots.map((slot, i) => i ? slot : source) };
}

interface Playback {
  sentinel?: boolean;
  tempo?: Arrangement['tempo'];
  torus?: { source: Clip; start: number };
}

function playLoop({ sentinel = false, tempo, torus }: Playback, launchQuantum: number, rate: number) {
  const project = emptyProject();
  const source = drums(sentinel);
  const tracks = [track(project.tracks[0]!, source, 'drums')];
  const lanes = [[newRegion(0, 0, source.lengthTicks)]];
  if (torus) {
    tracks.push(track(project.tracks[1]!, torus.source, 'torus'));
    lanes.push([newRegion(0, torus.start, 1920)]);
  }
  const points = [{ tick: 0, value: 0 }, { tick: 958, value: 0 }, { tick: 959, value: 0.25 }, { tick: 960, value: 1 }];
  const automation = [{ device: 'drums', param: 'cut', points }];
  const loop = { startTick: 0, endTick: 960, on: true };
  const arrangement = { ...emptyArrangement(tracks.length), lanes, loop, tempo, automation };
  const checked = checkProject({ ...project, tracks, arrangement, bpm: 120, launchQuantum });
  if (typeof checked === 'string') throw new Error(checked);
  const live = new Scheduler(normalizeProject(checked), rate, 512);
  live.play();
  live.next();
  live.seek(940);
  return live;
}

it('ends a gate on the actual third wrap when adding the remaining tick rounds down', () => {
  const live = playLoop({ sentinel: true }, 41.68, 48_000);
  for (let t = live.frontier; t < 49_152; t += 512) live.next();
  const block = live.next();
  expect(block.beats).toEqual([{ frame: 49_542, accent: true }]);
  expect(block.notes[0]).toContainEqual({ t: 49_542, kind: 'off', note: 37 });
});

function loopBlocks(settings: Playback) {
  const live = playLoop(settings, 41.16, 44_100);
  return wraps.map(({ start, frame, anchor }) => {
    for (let t = live.frontier; t < start; t += 512) live.next();
    const block = live.next();
    expect(block.t0).toBe(start);
    expect(block.bpm).toBe(120);
    expect(block.song).toEqual([anchor, { frame, tick: 0 }]);
    expect(block.beats).toEqual([{ frame, accent: true }]);
    return { block, frame };
  });
}

function checkDrums(block: BlockPlan, frame: number) {
  // The final legal attack is clipped to the wrap. Neither the note nor
  // the automation peak at song tick 960 may enter either side.
  expect(block.notes[0]).toEqual([
    { t: frame - 23, kind: 'on', note: 37, vel: 1 },
    { t: frame, kind: 'off', note: 37 },
    { t: frame + 23, kind: 'on', note: 36, vel: 1 },
    { t: frame + 46, kind: 'off', note: 36 },
  ]);
  expect(block.params.get('drums')).toEqual([
    { t: frame - 23, kind: 'param', id: 'cut', value: 0.25 },
    { t: frame, kind: 'param', id: 'cut', value: 0 },
  ]);
}

const initial = { tick: 0, bpm: 120 };
const excluded = { tick: 960, bpm: 90 };
it.each([
  { name: 'no tempo lane', tempo: undefined },
  { name: 'explicit base tempo', tempo: [initial] },
  { name: 'tempo at the excluded tick', tempo: [excluded] },
  { name: 'base tempo and excluded step', tempo: [initial, excluded] },
  { name: 'tempo after the loop', tempo: [{ tick: 961, bpm: 90 }] },
])('keeps three half-open wraps on the original clock with $name', ({ tempo }) => {
  for (const sentinel of [false, true]) {
    for (const { block, frame } of loopBlocks({ sentinel, tempo })) checkDrums(block, frame);
  }
});

function torusClip(lengthTicks: number, excludedTick?: number): Clip {
  const spawn = (tick: number, id: string, slot: number) => ({ tick, id, action: 'spawn' as const, body: torusBody(slot) });
  const events = [spawn(0, 'landing', 0), spawn(1, 'valid', 1)];
  if (excludedTick !== undefined) events.push(spawn(excludedTick, 'excluded', 2));
  return { ...emptyClip(), lengthTicks, torus: { mode: 'reset', initial: torusScene(), events } };
}

it.each([
  { name: 'in a long pattern', source: torusClip(1920, 960) },
  { name: 'at a repeat boundary', source: torusClip(960) },
])('begins the next Torus cycle once per wrap $name', ({ source }) => {
  for (const { block, frame } of loopBlocks({ torus: { source, start: 0 } })) {
    expect(block.notes[1]).toMatchObject([
      { t: frame, kind: 'data', data: { action: 'begin' } },
      { t: frame, kind: 'data', data: { action: 'spawn', id: 'landing' } },
      { t: frame + 23, kind: 'data', data: { action: 'spawn', id: 'valid' } },
    ]);
  }
});

it('does not start a Torus region at the excluded loop end', () => {
  const torus = { source: torusClip(1920), start: 960 };
  for (const { block } of loopBlocks({ torus })) expect(block.notes[1]).toEqual([]);
});

it('stops an offset Torus region without firing a command at its exclusive end', () => {
  const torus = { source: torusClip(1920, 720), start: 240 };
  for (const { block, frame } of loopBlocks({ torus })) {
    expect(block.notes[1]).toEqual([{ t: frame, kind: 'data', data: { action: 'stop' } }]);
  }
});
