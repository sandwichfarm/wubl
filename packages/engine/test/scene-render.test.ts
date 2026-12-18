import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/protocol';
import { emptyArrangement } from '../src/arrangement.ts';
import type { Meter } from '../src/meter.ts';
import { emptyProject, type Clip, type Project, type SceneFollow } from '../src/project.ts';
import { Scheduler, type BlockPlan } from '../src/scheduler.ts';
import { PPQ, TICKS_PER_BAR, frameAt } from '../src/time.ts';

const sampleRate = 48000;
const block = 512;

function clip(pitch: number, lengthTicks: number, meter?: Meter): Clip {
  return {
    id: 'clip-' + pitch,
    name: String(pitch),
    lengthTicks,
    notes: [{ tick: 0, dur: lengthTicks, pitch, vel: 0.8 }],
    ...(meter ? { meter } : {}),
  };
}

function song(clips: readonly Clip[], follows: readonly (SceneFollow | undefined)[] = []): Project {
  const p = emptyProject();
  const t = p.tracks[0]!;
  return {
    ...p, bpm: 123,
    tracks: [{
      ...t, instrument: { id: 'instrument', kind: 'poly', params: {} },
      slots: t.slots.map((_, slot) => clips[slot] ?? null),
    }],
    scenes: p.scenes.map((scene, row) => {
      const follow = follows[row];
      return follow ? { ...scene, follow } : scene;
    }),
  };
}

function notes(plan: BlockPlan): [number, string, number][] {
  return (plan.notes[0] ?? []).flatMap<[number, string, number]>((e: DeviceEvent) =>
    e.kind === 'on' || e.kind === 'off' ? [[e.t, e.kind, e.note]] : []);
}

describe('exact scene sequence scheduling', () => {
  it('switches 6/8 to 7/8 and releases on exact interior sample frames', () => {
    const six = 3 * PPQ;
    const seven = 7 * PPQ / 2;
    const tempo = [{ tick: 0, bpm: 76 }, { tick: six, bpm: 147 }];
    const meter = [{ bar: 1, beats: 6, unit: 8 as const }, { bar: 2, beats: 7, unit: 8 as const }];
    const p = {
      ...song([clip(60, six, meter[0]), clip(67, seven, meter[1])]),
      arrangement: { ...emptyArrangement(1), tempo, meter },
    };
    const s = new Scheduler(p, sampleRate, block);
    s.frontier = 4 * block;
    s.ignoreLoop = true;
    const frame = (tick: number) => frameAt({ tick0: 0, frame0: 4 * block, bpm: p.bpm }, tick, sampleRate);
    expect(frame(six) % block).not.toBe(0);
    expect(frame(six + seven) % block).not.toBe(0);
    s.launchScene(0);
    const changes: { row: number | null; tick: number }[] = [{ row: 1, tick: six }, { row: null, tick: six + seven }];
    const heard = [];
    while (s.frontier < frame(six + seven) + block) {
      while (changes[0] && frame(changes[0].tick) < s.frontier + block) {
        const { row, tick } = changes.shift()!;
        s.queueSceneAt(row, tick);
      }
      const plan = s.next(false);
      expect(plan.bpm).toBe(p.bpm);
      heard.push(...notes(plan));
    }
    expect(heard).toEqual([
      [frame(0), 'on', 60],
      [frame(six), 'off', 60], [frame(six), 'on', 67],
      [frame(six + seven), 'off', 67],
    ]);
    expect(s.trackAt(0, frame(six) - 1).slot).toBe(0);
    expect(s.trackAt(0, frame(six)).slot).toBe(1);
    expect(s.trackAt(0, frame(six + seven)).slot).toBeNull();
    expect(s.playing).toBe(true);
  });

  it('retains several transitions in one block with release before retrigger', () => {
    const p = song([clip(60, PPQ), clip(63, PPQ), clip(67, PPQ)]);
    const s = new Scheduler(p, sampleRate, block);
    const frame = (tick: number) => frameAt({ tick0: 0, frame0: 0, bpm: p.bpm }, tick, sampleRate);
    expect(frame(12)).toBeLessThan(block);
    s.launchScene(0);
    s.queueSceneAt(null, 12);
    s.queueSceneAt(1, 4);
    s.queueSceneAt(2, 8);
    expect(notes(s.next(false))).toEqual([
      [0, 'on', 60],
      [frame(4), 'off', 60], [frame(4), 'on', 63],
      [frame(8), 'off', 63], [frame(8), 'on', 67],
      [frame(12), 'off', 67],
    ]);
    expect(notes(s.next(false))).toEqual([]);
  });

  it('leaves a silent gap after a stop follow until the next scheduled row', () => {
    const p = song([clip(60, TICKS_PER_BAR), clip(72, TICKS_PER_BAR)], [{ bars: 1, action: 'stop' }]);
    const s = new Scheduler(p, sampleRate, block);
    s.launchScene(0);
    s.queueSceneAt(1, 2 * TICKS_PER_BAR);
    s.queueSceneAt(null, 3 * TICKS_PER_BAR);
    const frame = (bar: number) => frameAt({ tick0: 0, frame0: 0, bpm: p.bpm }, bar * TICKS_PER_BAR, sampleRate);
    const heard = [];
    while (s.frontier < frame(4)) heard.push(...notes(s.next(false)));
    expect(heard).toEqual([
      [0, 'on', 60], [frame(1), 'off', 60],
      [frame(2), 'on', 72], [frame(3), 'off', 72],
    ]);
  });

  it('keeps earlier follows and gives exact launches and stops priority at their boundaries', () => {
    const p = song([
      clip(60, TICKS_PER_BAR), clip(63, TICKS_PER_BAR), clip(67, TICKS_PER_BAR), clip(72, TICKS_PER_BAR),
    ], [
      { bars: 1, action: 'next' }, { bars: 1, action: 'next' }, undefined, { bars: 1, action: 'first' },
    ]);
    const s = new Scheduler(p, sampleRate, block);
    s.launchScene(0);
    s.queueSceneAt(3, 2 * TICKS_PER_BAR);
    s.queueSceneAt(null, 3 * TICKS_PER_BAR);
    const frame = (tick: number) => frameAt({ tick0: 0, frame0: 0, bpm: p.bpm }, tick, sampleRate);
    const heard = [];
    while (s.frontier < frame(4 * TICKS_PER_BAR)) heard.push(...notes(s.next(false)));
    expect(heard).toEqual([
      [0, 'on', 60],
      [frame(TICKS_PER_BAR), 'off', 60], [frame(TICKS_PER_BAR), 'on', 63],
      [frame(2 * TICKS_PER_BAR), 'off', 63], [frame(2 * TICKS_PER_BAR), 'on', 72],
      [frame(3 * TICKS_PER_BAR), 'off', 72],
    ]);
  });
});
