import { describe, expect, it, vi } from 'vitest';
import { torusScene } from '@wubl/device-torus/performance';
import { emptyArrangement, newRegion } from '../src/arrangement.ts';
import { Planner, plannerMemory } from '../src/generated/engine.js';
import { PlaybackScore } from '../src/planner-score.ts';
import { checkProject, emptyClip, emptyProject, normalizeProject, type Project } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';

const note = { tick: 0, pitch: 60, dur: 6, vel: 0.875, fx: [{ id: 'p:depth', value: 0.75 }] };

function song(id = 'voice', count = 0): Project {
  const p = emptyProject();
  const clip = { ...emptyClip(), notes: [note] };
  const tracks = p.tracks.map((t, i) => i ? t : {
    ...t, instrument: { id, kind: 'poly', params: { depth: 0.25 } },
    slots: t.slots.map((c, j) => j ? c : clip),
  });
  const regions = Array.from({ length: count }, (_, i) => newRegion(0, i * 3840, 3840));
  const arrangement = { ...emptyArrangement(tracks.length), lanes: tracks.map((_, i) => i ? [] : regions) };
  return { ...p, bpm: 120, launchQuantum: 0, tracks, arrangement };
}

describe('host reads during a parameter lock', () => {
  it('keeps an unnamed imported instrument audible without applying or restoring its locks', () => {
    const p = song('');
    expect(checkProject(p)).toBe(p);
    const s = new Scheduler(normalizeProject(p), 1920, 8);
    const lookup = vi.fn(() => 0.25);
    s.baseParam = lookup;
    s.launch(0, 0);
    expect(s.next().notes[0]).toEqual([
      { t: 0, kind: 'on', note: 60, vel: 0.875 }, { t: 6, kind: 'off', note: 60 },
    ]);
    expect(lookup).not.toHaveBeenCalled();
    s.previewNotes(0, { ...emptyClip(), notes: [note] });
    expect(s.next().notes[0]![0]).toMatchObject({ t: 8, kind: 'on' });
  });

  it('does not restore a previous device lock into an unnamed replacement', () => {
    const s = new Scheduler(song(), 1920, 4);
    s.baseParam = () => 0.25;
    s.launch(0, 0);
    expect(s.next().notes[0]![0]!.kind).toBe('param');
    s.project = song('');
    expect(s.next().notes[0]).toEqual([{ t: 6, kind: 'off', note: 60 }]);
  });

  it('keeps different lookup keys in note order, including restores at the advanced frontier', () => {
    const s = new Scheduler(song(), 1920, 4);
    const calls: [string, number][] = [];
    const clip = { ...emptyClip(), notes: [{ ...note, fx: [...note.fx, { id: 'p:width', value: 0.5 }] }] };
    const t = s.project.tracks[0]!;
    s.project = { ...s.project, tracks: [{ ...t, slots: [clip] }] };
    s.baseParam = (_, key) => {
      calls.push([key, s.frontier]);
      return s.frontier;
    };
    s.launch(0, 0);
    s.next();
    s.stop();
    const restored = s.next().notes[0]!.filter(e => e.kind === 'param');
    expect(calls).toEqual([['depth', 0], ['width', 0], ['depth', 4], ['width', 4]]);
    expect(restored.map(e => e.value)).toEqual([4, 4]);
  });

  it('reads the active window after nested scheduling, relocation and a tempo change', () => {
    const p = song('voice', 1);
    const tempo = [{ tick: 3, bpm: 60 }];
    const s = new Scheduler({ ...p, arrangement: { ...p.arrangement!, tempo } }, 1920, 12);
    const other = new Scheduler(song('second'), 1920, 4);
    const seen: unknown[][] = [];
    other.frontier = 40;
    other.baseParam = () => {
      plannerMemory().grow(1);
      seen.push([other.frontier, other.grooveOnly, s.frontier, s.bpm]);
      return 0.5;
    };
    other.launch(0, 0);
    s.frontier = 128;
    s.ignoreLoop = true;
    s.recording = true;
    s.cue = 99;
    s.baseParam = (d, k) => {
      if (!seen.length) other.next();
      seen.push([d, k, s.frontier, s.bpm, s.cue, s.playing, s.recording, s.ignoreLoop, s.grooveOnly, s.hasRecordedEvents]);
      return s.bpm / 240;
    };
    s.play(0);
    const b = s.next();
    expect(seen).toEqual([
      [40, true, 128, 120],
      ['voice', 'depth', 128, 120, 99, true, true, true, false, false],
      ['voice', 'depth', 128, 60, 99, true, true, true, false, false],
    ]);
    expect(b.notes[0]!.at(-1)).toEqual({ t: 137, kind: 'param', id: 'depth', value: 0.25 });
    expect([s.frontier, s.bpm, other.frontier]).toEqual([140, 60, 44]);
  });

  it('reads again when the tempo returns to an earlier value within one block', () => {
    const p = song('voice', 1);
    const tempo = [{ tick: 2, bpm: 60 }, { tick: 4, bpm: 120 }];
    const s = new Scheduler({ ...p, arrangement: { ...p.arrangement!, tempo } }, 1920, 12);
    const seen: number[] = [];
    s.baseParam = () => seen.push(s.bpm);
    s.play();
    expect(s.next().notes[0]!.at(-1)).toEqual({ t: 8, kind: 'param', id: 'depth', value: 2 });
    expect(seen).toEqual([120, 120]);
  });

  it('allows reads on panic, recording boundaries and stop and clears callback state after errors', () => {
    const s = new Scheduler(song(), 1920, 4);
    const seen: unknown[][] = [];
    s.setRecording(true);
    s.launch(0, 0);
    s.baseParam = () => {
      seen.push([s.frontier, s.playing, s.hasRecordedEvents]);
      return 0.25;
    };
    s.next();
    s.panic();
    s.launch(0, 0);
    s.next();
    s.stop();
    expect(seen).toEqual([[0, true, false], [4, true, false], [4, true, true], [8, true, true]]);
    s.setRecording(false);
    s.launch(0, 0);
    s.baseParam = () => { throw new Error('unavailable at ' + s.frontier); };
    expect(() => s.next()).toThrow('unavailable at 8');
    expect(s.frontier).toBe(12);
    s.cue = 120;
    expect(s.cue).toBe(120);
  });
});

describe('retiring old playback names', () => {
  it('reclaims region and device names without repeatedly reloading a large fresh song', () => {
    const planner = new Planner(1920, 4);
    try {
      const projection = new PlaybackScore(planner);
      const names = projection.names;
      const upload = vi.spyOn(planner, 'lane');
      let prev: Project | undefined;
      for (let i = 0; i < 12; i++) {
        const p = song('synth-' + i, 120);
        projection.update(p, prev);
        prev = p;
      }
      expect(names).not.toContain('synth-0');
      expect(names).toContain('synth-11');
      expect(projection.names).toBe(names);
      const large = song('large', 1000);
      projection.update(large, prev);
      upload.mockClear();
      projection.update({ ...large, name: 'renamed' }, large);
      expect(upload).not.toHaveBeenCalled();
      expect(names[projection.key('large')]).toBe('large');
    } finally { planner.free(); }
  });

  it('protects the current region owner, held notes and queued live input even with a paused clock', () => {
    const planner = new Planner(1920, 4);
    try {
      const projection = new PlaybackScore(planner);
      const project = song('keys', 1);
      const t = project.tracks[0]!;
      const scene = torusScene();
      const clip = { ...emptyClip(), torus: {
        mode: 'reset' as const, initial: scene, events: [{ action: 'scene' as const, id: 'cue', tick: 0, scene }],
      } };
      const instrument = { ...t.instrument!, kind: 'torus' };
      const alternate = { ...project, tracks: [{ ...t, instrument, slots: [clip] }] };
      projection.update(alternate);
      planner.play();
      planner.next(false, false, () => undefined);
      planner.set_playing(false);
      expect(planner.recycle_score()).toBe(false);
      planner.set_playing(true);
      planner.halt(() => undefined);
      expect(planner.recycle_score()).toBe(false);
      planner.next(false, false, () => undefined);
      projection.update(project, alternate);
      planner.play();
      planner.next(false, false, () => 0.25);
      planner.set_playing(false);
      expect(planner.recycle_score()).toBe(false);
      planner.set_playing(true);
      planner.halt(() => undefined);
      planner.next(false, false, () => undefined);
      expect(planner.recycle_score()).toBe(true);
    } finally { planner.free(); }
  });

  it('waits for pending live input, parameter releases, previews and manual controls before recycling', () => {
    const s = new Scheduler(song(), 1920, 4);
    s.baseParam = () => 0.25;
    s.frontier = 4096;
    s.cue = 64;
    s.setRecording(true);
    s.launch(0, 0);
    s.next();
    // Exceed the reclaim threshold while a lock is still sounding.
    for (let i = 0; i < 540; i++) s.discardParams('stale-' + i);
    s.project = { ...s.project, name: 'recording' };
    s.stop();
    const guest = { action: 'later' };
    s.live(0, { kind: 'data', data: guest });
    s.param('voice', 'pan', 0.125);
    s.project = { ...s.project, name: 'draining' };
    const plan = s.next();
    expect(plan.notes[0]).toContainEqual({ t: 4100, kind: 'param', id: 'depth', value: 0.25 });
    const data = plan.notes[0]!.find(e => e.kind === 'data');
    expect(data?.data).toBe(guest);
    expect(plan.params.get('voice')).toEqual([{ t: 4100, kind: 'param', id: 'pan', value: 0.125 }]);
    const preview = s.previewNotes(0, { ...emptyClip(), notes: [note] });
    s.project = { ...s.project, name: 'audition' };
    expect(s.next().notes[0]![0]?.kind).toBe('on');
    preview.stop();
    s.next();
    const previous = s.trackAt(0, 4096);
    s.project = song('replacement', 800);
    expect(s.trackAt(0, 4096)).toEqual(previous);
    expect(s.positionAt(4096)).toEqual({ transport: 0, song: 64 });
    expect(s.drainTakes().takes).toEqual([{ track: 0, slot: 0, startTick: 64, lengthTicks: 4, offsetTicks: 0 }]);
    expect([s.cue, s.recording, s.frontier]).toEqual([64, true, 4112]);
    s.reorderTracks([0, 0]);
    const t = s.project.tracks[0]!;
    s.project = { ...s.project, tracks: [t, t] };
    s.launch(1, 0);
    const fresh = s.next();
    expect(fresh.notes[0]![0]).toEqual({ kind: 'param', id: 'depth', t: 4112, value: 0.75 });
    expect(s.trackAt(0, 4112)).toEqual(s.trackAt(1, 4112));
  });
});
