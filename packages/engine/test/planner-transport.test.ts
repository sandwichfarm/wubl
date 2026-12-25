import { describe, expect, it } from 'vitest';
import { torusBody, torusScene } from '@wubl/device-torus/performance';
import { emptyArrangement, newRegion } from '../src/arrangement.ts';
import { emptyClip, emptyProject, newTrack, type Clip, type Project } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';

// One tick per frame. The tests can observe a boundary on either side
// without tolerances or a physical audio clock.
const note = { tick: 0, dur: 80, pitch: 60, vel: 1 };

function project(clip: Clip = { ...emptyClip(), notes: [note] }) {
  const song: Project = {
    ...emptyProject(), bpm: 120, launchQuantum: 0,
    tracks: [{ ...newTrack(0), slots: [clip], instrument: { id: 'guest', kind: 'torus', params: {} } }, newTrack(1)],
  };
  return song;
}

function clock(p: Project, frames = 8) { return new Scheduler(p, 1920, frames); }

const meter = [{ bar: 1, beats: 3, unit: 4 as const }];
function metered(startTick: number, endTick: number, launchQuantum = 3840) {
  const arrangement = { ...emptyArrangement(2), meter, loop: { startTick, endTick, on: true } };
  return clock({ ...project(), arrangement, launchQuantum });
}

describe('quantized transport', () => {
  it('quantizes to a reachable meter boundary, even across a wrap', () => {
    const s = metered(0, 1200);
    s.play(1184);
    s.next();
    s.launch(0, 0);
    expect(s.next().notes[0]).toEqual([]);
    expect(s.next().notes[0]![0]).toMatchObject({ t: 16, kind: 'on' });
    s.stop();
    s.launch(0, 0);
    s.next();
    s.joinSong();
    expect(s.positionAt(s.frontier)).toEqual({ transport: 8, song: null });
  });

  it.each([
    [5, 100, 12, 3840, 2868], [5, 3000, 100, 3840, 2780], [5, 3000, 3100, 3840, 2660],
    [0, 5000, 100, 240, 240], [0, 5000, 100, 4000, 4000],
  ])('uses the right grid for brace %i to %i, cue %i and quantum %i', (lo, hi, cue, quantum, boundary) => {
    const s = metered(lo, hi, quantum);
    s.play(cue);
    s.next();
    s.launch(0, 0);
    s.frontier = boundary;
    expect(s.next().notes[0]![0]).toMatchObject({ t: boundary, kind: 'on' });
  });

  it('leaves a distant metered launch pending when a tempo map has no active loop', () => {
    const arrangement = { ...emptyArrangement(2), meter, tempo: [{ tick: 20, bpm: 80 }] };
    const s = clock({ ...project(), arrangement, launchQuantum: 3840 });
    s.play();
    s.next();
    s.launch(0, 0);
    expect(s.next().notes[0]).toEqual([]);
    expect(s.trackAt(0, 15).queued).toBe(0);
    expect(s.next().bpm).toBe(80);
  });

  it('retains a bounded audible history and keeps new queries frame-accurate', () => {
    const s = clock(project());
    s.setBpm(800);
    expect(s.bpm).toBe(300);
    s.play();
    for (let i = 0; i < 68; i++) {
      s.setBpm(120);
      s.seek(i * 3);
      s.backToTimeline(0);
      s.launch(0, 0);
      s.next();
    }
    expect(s.tickAtFrame(0)).toBeNull();
    expect(s.songTickAtFrame(s.frontier - 1)).toBe(67 * 3 + 7);
    expect(s.trackAt(0, s.frontier - 1).slot).toBe(0);
    s.stop();
    s.stop();
    expect(s.playing).toBe(false);
  });

  it('keeps negative historical song positions distinct from a parked song', () => {
    const s = clock(project());
    s.play();
    for (let i = 0; i < 20; i++) {
      s.seek(0);
      s.next();
    }
    expect(s.positionAt(0)).toEqual({ transport: 0, song: -32 });
  });

  it('does not spin on an unrepresentably small loop at a large frontier', () => {
    const s = metered(0, Number.EPSILON);
    s.play();
    s.frontier = 512;
    expect(s.next().song).toEqual([]);
  });

  it('lands a pending seek and a hand-back at the same tick, before a later tempo change', () => {
    const arrangement = { ...emptyArrangement(2), tempo: [{ tick: 12, bpm: 60 }, { tick: 14, bpm: 90 }] };
    const s = clock({ ...project(), launchQuantum: 12, arrangement });
    s.play();
    s.next();
    s.launch(0, 0);
    s.backToTimeline(0);
    s.seek(36);
    expect(s.next().song).toEqual([{ frame: 8, tick: 8 }, { frame: 12, tick: 36 }, { frame: 14, tick: 38 }]);
    expect(s.trackAt(0, 12).source).toBe('timeline');
  });
});

describe('session, recording and edit boundaries', () => {
  it('keeps unsent input and recording when a direct track deletion is undone before dispatch', () => {
    const p = project();
    const s = clock(p);
    s.setRecording(true);
    s.launch(0, 0);
    s.next();
    const data = Symbol('touch');
    s.live(0, { kind: 'data', data });
    s.project = { ...p, tracks: [] };
    expect(s.openTakes(8)).toHaveLength(1);
    s.live(0, { kind: 'on', note: 61, vel: 0.5 }, 0);
    s.project = p;
    expect(s.next().notes[0]).toEqual([
      { t: 8, kind: 'data', data }, { t: 8, kind: 'on', note: 61, vel: 0.5 },
    ]);
    s.project = { ...p, tracks: [...p.tracks, p.tracks[0]!] };
    s.launch(2, 0);
    s.live(2, { kind: 'data', data });
    expect(s.next().notes[2]).toEqual([]);
    s.stop();
    expect(s.drainTakes().takes).toEqual([{ track: 0, slot: 0, startTick: 0, lengthTicks: 24, offsetTicks: 0 }]);
  });

  it('restores a retained lane after a transient direct edit and checks its region ownership', () => {
    const lane = [newRegion(0, 0, 96)];
    const p = { ...project(), arrangement: { ...emptyArrangement(2), lanes: [lane, []] } };
    const s = clock(p);
    s.play();
    s.next();
    s.project = { ...p, tracks: [] };
    s.project = p;
    expect(s.next().notes[0]).toEqual([]);
    s.project = { ...p, tracks: [] };
    s.project = { ...p, arrangement: { ...p.arrangement, lanes: [[newRegion(0, 16, 96)], []] } };
    expect(s.next().notes[0]).toEqual([
      { t: 16, kind: 'off', note: 60 }, { t: 16, kind: 'on', note: 60, vel: 1 },
    ]);
  });

  it('does not record a take before the song joins an already running session', () => {
    const s = clock({ ...project(), launchQuantum: 120 });
    s.launch(0, 0);
    s.next();
    s.setRecording(true);
    s.setRecording(true);
    s.queueSceneAt(null, 10);
    s.queueSceneAt(0, 10);
    s.next();
    expect(s.openTakes(16)).toEqual([]);
    expect(s.hasRecordedEvents).toBe(false);
  });

  it('preserves pending launches, explicit stops and row deletion during record', () => {
    const s = clock(project());
    s.launch(7, 0);
    s.launch(0, null);
    expect(s.playing).toBe(false);
    s.setRecording(true);
    s.launchScene(0);
    s.next();
    s.launch(0, 0);
    s.launch(1, null);
    s.remapRows([1, 0]);
    expect(s.trackAt(0, 3).queued).toBe(1);
    expect(s.trackAt(1, 3).queued).toBeNull();
    s.remapRows([0, -1]);
    expect(s.trackAt(0, 3).queued).toBeUndefined();
    expect(s.openTakes(9)).toEqual([]);
    expect(s.trackAt(9, 0).source).toBe('timeline');
    s.launch(0, 0);
    s.next();
    s.setRecording(false);
    expect(s.hasRecordedEvents).toBe(true);
    expect(s.drainTakes().takes[0]).toMatchObject({ track: 0, slot: 0, startTick: 8 });
  });

  it('keeps a pending nonempty launch alive during a gap in playback', () => {
    const s = clock({ ...project(), launchQuantum: 120 });
    s.hold = () => true;
    s.launch(0, 2);
    s.next();
    s.launch(0, 0);
    s.hold = () => false;
    s.next();
    expect(s.playing).toBe(true);
    expect(s.trackAt(0, 8).queued).toBe(0);
  });

  it('considers scene follows during Groove play with a song tempo map', () => {
    const clip = { ...emptyClip(), meter: { beats: 1, unit: 32 as const } };
    const arrangement = { ...emptyArrangement(2), tempo: [{ tick: 0, bpm: 125 }] };
    const scenes = [{ name: 'row', follow: { action: 'any' as const, bars: 1 } }];
    const s = clock({ ...project(clip), scenes, arrangement }, 120);
    s.launch(0, 0);
    s.launchScene(0);
    s.next();
    s.frontier = 480;
    expect(s.next().bpm).toBe(120);
    expect(s.trackAt(0, 480).startTick).toBe(480);
    s.project = { ...s.project, tracks: [newTrack(0)] };
    s.frontier = 4320;
    s.next();
    expect(s.trackAt(0, 4320).slot).toBeNull();
  });

  it('distinguishes timeline orphans from notes released by their own clock', () => {
    const first = { ...emptyClip(), notes: [note, { ...note, dur: 8, pitch: 61 }] };
    const lane = [newRegion(0, 0, 90)];
    const arrangement = { ...emptyArrangement(2), lanes: [lane, []] };
    const s = clock({ ...project(first), arrangement });
    s.play();
    s.next();
    s.project = { ...s.project, arrangement: { ...arrangement, lanes: [[{ ...lane[0]!, id: 'replacement' }], []] } };
    expect(s.next().notes[0]!.map(e => e.kind)).toEqual(['off', 'off']);
    s.launch(0, 0);
    s.next();
    s.playing = false;
    s.backToTimeline(0);
    s.playing = true;
    s.project = { ...s.project, arrangement: undefined };
    expect(s.next().notes[0]).toEqual([{ t: 24, kind: 'off', note: 61 }]);
  });
});

function gesture(lengthTicks: number): Clip {
  return {
    ...emptyClip(), lengthTicks,
    torus: { mode: 'reset', initial: torusScene(), events: [{ id: 'a', tick: 0, action: 'spawn', body: torusBody() }] },
  };
}

describe('clip edges', () => {
  it('finds the first note in a long clip while running and after seeks in either direction', () => {
    const notes = Array.from({ length: 64 }, (_, pitch) => ({ tick: pitch * 16, dur: 2, pitch, vel: 1 }));
    const lane = [newRegion(0, 0, 1024)];
    const p = project({ ...emptyClip(), notes, lengthTicks: 1024 });
    const s = clock({ ...p, arrangement: { ...emptyArrangement(2), lanes: [lane, []] } });
    s.play();
    for (let pitch = 0; pitch < 25; pitch++) {
      expect(s.next().notes[0]![0]).toEqual({ t: pitch * 16, kind: 'on', note: pitch, vel: 1 });
      expect(s.next().notes[0]).toEqual([]);
    }
    for (const pitch of [58, 0, 63, 5]) {
      s.seek(pitch * 16);
      const t = s.frontier;
      expect(s.next().notes[0]).toEqual([
        { t, kind: 'on', note: pitch, vel: 1 }, { t: t + 2, kind: 'off', note: pitch },
      ]);
    }
  });

  it('keeps invalid attacks silent in both playback sources and plays straight at the cap', () => {
    const clip = { ...emptyClip(), lengthTicks: 480, notes: [
      { ...note, tick: -1 }, { ...note, tick: 480 }, { ...note, dur: 0 }, { ...note, tick: 240 },
    ] };
    const lane = [newRegion(0, 0, 300)];
    const arrangement = { ...emptyArrangement(2), lanes: [lane, []] };
    const s = clock({ ...project(clip), arrangement, swing: 1 }, 320);
    s.play();
    expect(s.next().notes[0]).toEqual([
      { t: 240, kind: 'on', note: 60, vel: 1 }, { t: 300, kind: 'off', note: 60 },
    ]);
    s.launch(0, 0);
    expect(s.next().notes[0]!.every(e => e.kind !== 'on' || e.t >= 560)).toBe(true);
    s.project = { ...s.project, ...project(gesture(0)) };
    s.launch(0, 0);
    expect(s.next().notes[0]).toEqual([{ t: 640, kind: 'off', note: 60 }]);
  });

  it('ignores empty region spans, missing slots and an invalid pattern duration', () => {
    const lane = [
      { ...newRegion(0, 1, 1), lengthTicks: 0 }, newRegion(1, 2, 1),
      { ...newRegion(1, 4, 1), clip: gesture(0) },
    ];
    const clip = { ...gesture(16), notes: [note] };
    const s = clock({ ...project(clip), arrangement: { ...emptyArrangement(2), lanes: [lane, []] } });
    s.play();
    expect(s.next().notes[0]).toEqual([]);
    s.project = project(gesture(Number.EPSILON));
    s.launch(0, 0);
    s.frontier = 512;
    expect(s.next().notes[0]).toEqual([]);
  });

  it('closes the live world at deletion and instrument changes, including before a queued stop', () => {
    const p = { ...project(gesture(960)), launchQuantum: 12 };
    const s = clock(p);
    s.launch(0, 0);
    s.next();
    s.launch(0, null);
    s.project = { ...p, tracks: [{ ...p.tracks[0]!, slots: [null] }] };
    expect(s.next().notes[0]).toContainEqual({ kind: 'data', t: 8, data: { action: 'stop' } });
    const switched = clock(p);
    switched.launch(0, 0);
    switched.next();
    switched.project = { ...p, tracks: [newTrack(0)] };
    expect(switched.next().notes[0]).toContainEqual({ kind: 'data', t: 8, data: { action: 'stop' } });
  });
});

describe('duplicate imported track identifiers', () => {
  it('shares pending stops, history and takes when two positions map to the first old track', () => {
    const p = project();
    const t = p.tracks[0]!;
    const s = clock(p);
    s.setRecording(true);
    s.launch(0, 0);
    s.next();
    const opaque = new Map([['gesture', 3]]);
    s.live(0, { kind: 'data', data: opaque });
    s.reorderTracks([0, 0]);
    s.project = { ...p, tracks: [t, { ...t }] };
    expect(s.trackAt(1, 7)).toEqual(s.trackAt(0, 7));
    expect(s.openTakes(8).map(take => take.track)).toEqual([0, 1]);
    s.launch(1, null);
    expect(s.trackAt(0, 7).queued).toBeNull();
    const stopped = s.next();
    expect(stopped.notes).toEqual([
      [{ t: 8, kind: 'off', note: 60 }, { t: 8, kind: 'data', data: opaque }], [],
    ]);
    const delivered = stopped.notes[0]![1]!;
    expect(delivered.kind === 'data' && delivered.data).toBe(opaque);
    s.launch(0, 0);
    const relaunched = s.next();
    expect(relaunched.notes.map(list => list.map(e => e.kind))).toEqual([['on'], ['off', 'on']]);
    s.stop();
    expect(s.drainTakes().takes.map(take => [take.track, take.startTick, take.lengthTicks])).toEqual([[0, 0, 8], [0, 16, 8]]);
  });

  it.each([0, 1])('keeps opaque queue ownership through a second remap selecting occurrence %i', kept => {
    const p = project();
    const t = p.tracks[0]!;
    const s = clock(p);
    s.reorderTracks([0, 0]);
    s.project = { ...p, tracks: [t, t, newTrack(2)] };
    expect(s.next().notes).toEqual([[], [], []]);
    const data = Symbol('guest state');
    s.live(1 - kept, { kind: 'data', data });
    s.reorderTracks([kept]);
    s.project = { ...p, tracks: [t] };
    expect(s.next().notes).toEqual([[{ t: 8, kind: 'data', data }]]);
    expect(s.next().notes).toEqual([[]]);
  });
});
