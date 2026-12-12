import { expect, it } from 'vitest';
import { torusBody, torusScene, type DeviceEvent } from '@wubl/protocol';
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
function project() {
  const p = emptyProject();
  return { ...p, bpm: 120, tracks: p.tracks.map((t, i) => i ? t : { ...t,
    instrument: { id: 'a', kind: 'torus', params: {} }, slots: t.slots.map((_, j) => j ? null : clip) }) };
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
  return out.map(e => [e.t, e.kind === 'torus' ? e.command.action : e.kind]);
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
