import { expect, it } from 'vitest';
import { type DeviceEvent } from '@wubl/protocol';
import { torusBody, torusScene, type TorusCommand } from '@wubl/device-torus/performance';
import { checkProject, emptyClip, emptyProject, normalizeProject, type Clip } from '../src/project.ts';
import { emptyArrangement, newRegion } from '../src/arrangement.ts';
import { Scheduler } from '../src/scheduler.ts';

const clip: Clip = {
  ...emptyClip(), torus: {
    mode: 'reset', initial: torusScene(), events: [
      { id: 'first', action: 'spawn', tick: 0, body: torusBody() },
      { id: 'second', action: 'spawn', tick: 253, body: torusBody(1, 'triangle') },
      { id: 'third', action: 'drop', tick: 253, body: torusBody() },
    ],
  },
};
const once: Clip = { ...clip, torus: { ...clip.torus!, mode: 'free', once: true } };
function project(c = clip) {
  const p = emptyProject();
  return { ...p, bpm: 120, tracks: p.tracks.map((t, i) => i ? t : { ...t,
    instrument: { id: 'a', kind: 'torus', params: {} }, slots: t.slots.map((_, j) => j ? null : c) }) };
}
function run(s: Scheduler, end: number) {
  const out: DeviceEvent[] = [];
  while (s.frontier < end) {
    const plan = s.next();
    for (const e of plan.notes[0]!) {
      expect(e.t).toBeGreaterThanOrEqual(plan.t0);
      expect(e.t).toBeLessThan(plan.t0 + plan.frames);
      out.push(e);
    }
  }
  return out.map(e => [e.t, e.kind === 'data' ? (e.data as TorusCommand).action : e.kind]);
}
it('schedules exact ticks, stable simultaneous actions, restarts and stops', () => {
  const s = new Scheduler(project(), 48000, 512);
  s.launch(0, 0);
  expect(run(s, 96001)).toEqual([[0, 'begin'], [0, 'spawn'], [6325, 'spawn'], [6325, 'drop'], [96000, 'begin'], [96000, 'spawn']]);
  const end = s.frontier;
  s.stop();
  expect(run(s, end + 1)).toEqual([[end, 'stop']]);
});
it('starts and ends the simulation at the exact region edges', () => {
  const a = emptyArrangement();
  const s = new Scheduler({ ...project(), arrangement: { ...a, lanes: a.lanes.map((lane, i) => i ? lane : [newRegion(0, 77, 800)]) } }, 48000, 512);
  s.play();
  expect(run(s, 24000)).toEqual([[1925, 'begin'], [1925, 'spawn'], [8250, 'spawn'], [8250, 'drop'], [21925, 'stop']]);
});
it('plays the full Once sequence once per launch, leaving pitched notes on their own loop', () => {
  const c = { ...once, notes: [{ tick: 480, dur: 240, pitch: 60, vel: 1 }] };
  const s = new Scheduler(project(c), 48000, 512);
  s.launch(0, 0);
  expect(run(s, 200000)).toEqual([
    [0, 'begin'], [0, 'spawn'], [6325, 'spawn'], [6325, 'drop'],
    [12000, 'on'], [18000, 'off'], [108000, 'on'], [114000, 'off'],
  ]);
  s.launchScene(0);
  expect(run(s, 296000)).toEqual([
    [204000, 'on'], [210000, 'off'], [288000, 'stop'], [288000, 'begin'],
    [288000, 'spawn'], [294325, 'spawn'], [294325, 'drop'],
  ]);
  s.launch(0, null);
  expect(run(s, 400000)).toEqual([[300000, 'on'], [306000, 'off'], [384000, 'stop']]);
});
it('releases the previous world before an immediate stop and relaunch', () => {
  const s = new Scheduler(project(once), 48000, 512);
  s.launch(0, 0);
  const begin = s.next().notes[0]![0];
  expect(begin).toMatchObject({ kind: 'data', data: { action: 'begin', mode: 'free' } });
  s.stop();
  s.launch(0, 0);
  expect(run(s, 1024)).toEqual([[512, 'stop'], [512, 'begin'], [512, 'spawn']]);
});
it('does not reapply a live first take when an empty Once clip wraps', () => {
  const s = new Scheduler(project({ ...once, torus: { ...once.torus!, events: [] } }), 48000, 512);
  s.launch(0, 0);
  expect(run(s, 48000)).toEqual([]);
  s.project = project(once);
  expect(run(s, 200000)).toEqual([]);
});
it('keeps a Once region running through clip and timeline wraps, rearming for the next region', () => {
  const a = emptyArrangement();
  const lane = [newRegion(0, 0, 7680), newRegion(0, 7680, 3840)];
  const arrangement = { ...a, lanes: a.lanes.map((l, i) => i ? l : lane) };
  const s = new Scheduler({ ...project(once), arrangement }, 48000, 512);
  s.play();
  expect(run(s, 290000)).toEqual([
    [0, 'begin'], [0, 'spawn'], [6325, 'spawn'], [6325, 'drop'],
    [192000, 'stop'], [192000, 'begin'], [192000, 'spawn'], [198325, 'spawn'], [198325, 'drop'], [288000, 'stop'],
  ]);
  const loop = { on: true, startTick: 0, endTick: 1920 };
  const wrapped = new Scheduler({ ...project(once), arrangement: { ...arrangement, loop } }, 48000, 512);
  wrapped.play();
  expect(run(wrapped, 200000)).toEqual([[0, 'begin'], [0, 'spawn'], [6325, 'spawn'], [6325, 'drop']]);
});
it('saves Once as Free with an optional flag and leaves old Free clips looping', () => {
  const restored = checkProject(JSON.parse(JSON.stringify(project(once))));
  expect(typeof restored).toBe('object');
  if (typeof restored !== 'string') expect(normalizeProject(restored).tracks[0]?.slots[0]?.torus).toEqual(once.torus);
  const s = new Scheduler(project({ ...clip, torus: { ...clip.torus!, mode: 'free' } }), 48000, 512);
  s.launch(0, 0);
  expect(run(s, 96001).slice(-2)).toEqual([[96000, 'begin'], [96000, 'spawn']]);
  const malformed = structuredClone(project(once));
  Object.assign(malformed.tracks[0]!.slots[0]!.torus!, { once: 'yes' });
  expect(checkProject(malformed)).toBe('bad Torus performance');
});
it('preserves the data on disk and rejects malformed edits before scheduling', () => {
  const p = project();
  const loaded = checkProject(JSON.parse(JSON.stringify(p)));
  expect(typeof loaded).toBe('object');
  if (typeof loaded !== 'string') expect(normalizeProject(loaded).tracks[0]?.slots[0]?.torus).toEqual(clip.torus);
  for (const dirty of [{ tick: -1 }, { id: 'second' }, { body: { ...torusBody(), slot: 9 } }, { action: 'unknown' }]) {
    const other = structuredClone(p);
    Object.assign(other.tracks[0]!.slots[0]!.torus!.events[0]!, dirty);
    expect(checkProject(other)).toBe('bad Torus performance');
  }
});
