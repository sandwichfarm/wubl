import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/protocol';
import { emptyArrangement, newRegion, normalizeArrangement, placeRegion, songEnd, type Arrangement, type Region } from '../src/arrangement.ts';
import { checkProject, emptyProject, MAX_TRACKS, normalizeProject, type Clip, type Note, type Project } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';
import { PPQ, TICKS_PER_BAR, firstTickAtOrAfter, frameAt } from '../src/time.ts';

const SR = 48000;
const B = 512;
const BAR = TICKS_PER_BAR;

const note = (tick: number, pitch = 36, dur = 120): Note => ({ tick, dur, pitch, vel: 0.8 });
const clip = (notes: Note[], bars = 1, name = 'C'): Clip => ({ id: `c-${name}`, name, lengthTicks: bars * BAR, notes });
/** A note on every beat, pitch = 60 + beat, so position inside the clip is visible. */
const beats = (bars = 1): Clip => clip(Array.from({ length: bars * 4 }, (_, i) => note(i * PPQ, 60 + i)), bars, 'BEATS');

function project(slots: Record<number, Clip>, lane: Region[] = [], arr: Partial<Arrangement> = {}): Project {
  const p = emptyProject();
  const base = emptyArrangement();
  return {
    ...p,
    tracks: p.tracks.map((t, i) => (i !== 0 ? t : { ...t, slots: t.slots.map((c, j) => slots[j] ?? c) })),
    arrangement: { ...base, ...arr, lanes: base.lanes.map((l, i) => (i === 0 ? lane : l)) },
  };
}

/** Run whole blocks up to transport tick `untilTick` (from frame `origin`); return track 0's events. Every event lies inside its block. */
function run(s: Scheduler, untilTick: number, origin = 0): DeviceEvent[] {
  const end = frameAt({ tick0: 0, frame0: origin, bpm: s.bpm }, untilTick, SR);
  const out: DeviceEvent[] = [];
  while (s.frontier + B <= end) {
    const plan = s.next();
    for (const e of plan.notes[0]!) {
      expect(e.t).toBeGreaterThanOrEqual(plan.t0);
      expect(e.t).toBeLessThan(plan.t0 + plan.frames);
      out.push(e);
    }
  }
  return out;
}

const seg = (bpm = 124) => ({ tick0: 0, frame0: 0, bpm });
const at = (tick: number) => frameAt(seg(), tick, SR);
const ons = (ev: DeviceEvent[]) => ev.filter((e) => e.kind === 'on').map((e) => [e.t, (e as { note: number }).note]);
const offs = (ev: DeviceEvent[]) => ev.filter((e) => e.kind === 'off').map((e) => [e.t, (e as { note: number }).note]);

it('keeps dense sorted and imported unsorted clips identical across offsets, swing and loop wraps', () => {
  const notes = Array.from({length:128}, (_, i) => note(i * 30, 48 + i % 12, 12));
  function events(list: Note[]) {
    const song = project({0:clip(list)}, [newRegion(0, 0, 4 * BAR, 465)], {
      loop:{startTick:240,endTick:BAR+240,on:true},
    });
    const scheduler = new Scheduler({...song, swing:.6}, SR, B);
    scheduler.play(360);
    return run(scheduler, 2 * BAR);
  }
  const sorted = events(notes);
  expect(ons(sorted).length).toBeGreaterThan(200);
  expect(sorted).toEqual(events(notes.toReversed()));
});

describe('placeRegion', () => {
  it('the placed region wins: covered parts go, the rest is trimmed with the right offset', () => {
    const a: Region = { id: 'a', slot: 0, startTick: 0, lengthTicks: 8 * BAR, offsetTicks: 0 };
    const lane = placeRegion([a], { id: 'b', slot: 1, startTick: 2 * BAR, lengthTicks: 2 * BAR, offsetTicks: 0 });
    expect(lane.map((r) => [r.slot, r.startTick / BAR, r.lengthTicks / BAR, r.offsetTicks / BAR])).toEqual([[0, 0, 2, 0], [1, 2, 2, 0], [0, 4, 4, 4]]);
    expect(lane[0]!.id).toBe('a');
    expect(lane[2]!.id).not.toBe('a');
    // Fully covered: removed. Same id: replaced (a move).
    expect(placeRegion(lane, { id: 'c', slot: 2, startTick: 0, lengthTicks: 8 * BAR, offsetTicks: 0 }).map((r) => r.id)).toEqual(['c']);
    expect(placeRegion(lane, { ...lane[1]!, startTick: 6 * BAR }).filter((r) => r.id === 'b').map((r) => r.startTick)).toEqual([6 * BAR]);
    expect(songEnd({ ...emptyArrangement(), lanes: [lane] })).toBe(8 * BAR);
  });

  it('normalize keeps good regions, drops malformed ones, and old files without a timeline load', () => {
    const raw = { lanes: [[{ id: 'x', slot: 0, startTick: 0, lengthTicks: BAR, offsetTicks: 0 }, { slot: 99, startTick: 0, lengthTicks: BAR }, { slot: 1, startTick: -5, lengthTicks: BAR }, null], ...Array(7).fill([])], loop: { startTick: 5, endTick: 2 }, markers: [{ tick: 0, name: 'INTRO' }, { tick: 'x' }] } as unknown as Arrangement;
    const n = normalizeArrangement(raw)!;
    expect(n.lanes[0]!.map((r) => r.id)).toEqual(['x']);
    expect(n.loop).toEqual(emptyArrangement().loop);
    expect(n.markers).toEqual([{ tick: 0, name: 'INTRO' }]);
    const old = emptyProject();
    expect(normalizeProject(checkProject(JSON.parse(JSON.stringify(old))) as Project).arrangement).toBeUndefined();
    expect(checkProject({ ...old, arrangement: { lanes: 'x' } })).toBe('bad lanes');
    expect(checkProject({ ...old, arrangement: { lanes: Array(MAX_TRACKS + 1).fill([]) } })).toBe('bad lanes');
    // Lanes follow the tracks: missing ones are added, extra ones dropped.
    expect(normalizeProject(checkProject({ ...old, arrangement: { lanes: [], loop: { startTick: 0, endTick: BAR, on: false }, markers: [] } }) as Project).arrangement!.lanes).toHaveLength(old.tracks.length);
  });
});

describe('timeline playback', () => {
  it('plays and reloads an independent clip whose Groove slot is empty', () => {
    const region = { ...newRegion(0, BAR, BAR), clip: beats() };
    const p = project({}, [region]);
    const loaded = checkProject(JSON.parse(JSON.stringify(p)));
    expect(typeof loaded).toBe('object');
    const saved = normalizeProject(loaded as Project);
    expect(saved.tracks[0]?.slots[0]).toBeNull();
    expect(saved.arrangement?.lanes[0]?.[0]?.clip?.name).toBe('BEATS');
    const s = new Scheduler(saved, SR, B);
    s.play();
    expect(ons(run(s, BAR * 3))).toEqual(Array.from({ length: 4 }, (_, i) => [at(BAR + i * PPQ), 60 + i]));
  });

  it('plays a region tick-exactly: from its start, for its length, looping its clip, then silence', () => {
    // A 1-bar clip placed at bar 2 for 2 bars: 8 beats, nothing before or after.
    const s = new Scheduler(project({ 0: beats() }, [newRegion(0, BAR, 2 * BAR)]), SR, B);
    s.play();
    const ev = run(s, 5 * BAR);
    expect(ons(ev)).toEqual(Array.from({ length: 8 }, (_, k) => [at(BAR + k * PPQ), 60 + (k % 4)]));
    expect(offs(ev)).toEqual(Array.from({ length: 8 }, (_, k) => [at(BAR + k * PPQ + 120), 60 + (k % 4)]));
  });

  it('honours the offset into the clip, and cuts a note at the region end', () => {
    const long = clip([note(0, 50, 2 * BAR)], 4, 'LONG');
    // Offset one beat into BEATS: first note is beat 2 of the clip. LONG sustains past the region end and is cut there.
    const s = new Scheduler(project({ 0: beats(), 1: long }, [newRegion(0, 0, BAR, PPQ), newRegion(1, BAR, BAR)]), SR, B);
    s.play();
    const ev = run(s, 4 * BAR);
    expect(ons(ev)).toEqual([[at(0), 61], [at(PPQ), 62], [at(2 * PPQ), 63], [at(3 * PPQ), 60], [at(BAR), 50]]);
    expect(offs(ev).at(-1)).toEqual([at(2 * BAR), 50]);
  });

  it('plays from a song position', () => {
    const s = new Scheduler(project({ 0: beats() }, [newRegion(0, 0, 4 * BAR)]), SR, B);
    s.play(2 * BAR + 2 * PPQ);
    const ev = run(s, PPQ * 2);
    expect(ons(ev)).toEqual([[at(0), 62], [at(PPQ), 63]]);
  });

  it('the loop wraps exactly at the loop end: no gap, no doubled block, sustains cut at the wrap', () => {
    // A 2-bar loop over a 4-bar region of a 1-bar clip; the note on beat 4 lasts 2 beats, so it is cut at each wrap.
    const c = clip([note(0, 60), note(PPQ, 61), note(2 * PPQ, 62), note(3 * PPQ, 63, 2 * PPQ)]);
    const s = new Scheduler(project({ 0: c }, [newRegion(0, 0, 4 * BAR)], { loop: { startTick: 0, endTick: 2 * BAR, on: true } }), SR, B);
    s.play();
    const ev = run(s, 9 * BAR);
    // Every transport beat for 9 bars has exactly one note, the beat's own.
    expect(ons(ev)).toEqual(Array.from({ length: 36 }, (_, k) => [at(k * PPQ), 60 + (k % 4)]));
    // The 2-beat note on beat 4 of bar 1 rings into bar 2; on bar 2 it is cut at the wrap.
    const ends = offs(ev).filter(([, n]) => n === 63).map(([t]) => t);
    expect(ends.slice(0, 2)).toEqual([at(BAR + PPQ), at(2 * BAR)]);
    expect(s.songAt(2 * BAR)).toBe(0);
    expect(s.songAt(3 * BAR + 5)).toBe(BAR + 5);
  });

  it('a loop that starts later is entered and then cycled; starting past it plays on', () => {
    const s = new Scheduler(project({ 0: beats() }, [newRegion(0, 0, 8 * BAR)], { loop: { startTick: 2 * BAR, endTick: 3 * BAR, on: true } }), SR, B);
    s.play();
    run(s, BAR);
    expect([s.songAt(0), s.songAt(2 * BAR + 1), s.songAt(3 * BAR), s.songAt(5 * BAR + 7)]).toEqual([0, 2 * BAR + 1, 2 * BAR, 2 * BAR + 7]);
    const t = new Scheduler(s.project, SR, B);
    t.play(4 * BAR);
    expect(t.songAt(2 * BAR)).toBe(6 * BAR);
  });

  it('changing the loop while playing re-anchors at the frontier: the song never jumps in time already sent', () => {
    let p = project({ 0: beats() }, [newRegion(0, 0, 16 * BAR)]);
    const s = new Scheduler(p, SR, B);
    s.play();
    const ev = run(s, 2 * BAR + 10);
    const sentSong = s.songAt(2 * BAR);
    p = { ...p, arrangement: { ...p.arrangement!, loop: { startTick: 0, endTick: 4 * BAR, on: true } } };
    s.project = p;
    ev.push(...run(s, 8 * BAR));
    expect(s.songAt(2 * BAR)).toBe(sentSong);
    expect(ons(ev)).toEqual(Array.from({ length: 32 }, (_, k) => [at(k * PPQ), 60 + (k % 4)]));
    expect(s.songAt(5 * BAR)).toBe(BAR);
  });

  it('seeks while playing on the next launch quantum: the song jumps there, sounding timeline notes end there', () => {
    const s = new Scheduler(project({ 0: clip([note(0, 50, 4 * BAR)], 4), 1: beats() }, [newRegion(0, 0, 4 * BAR), newRegion(1, 8 * BAR, 4 * BAR)]), SR, B);
    s.play();
    run(s, PPQ);
    s.seek(8 * BAR + 2 * PPQ);
    const ev = run(s, BAR + 3 * PPQ);
    // Bar 2 of the transport is song bar 9 beat 3.
    expect(offs(ev)[0]).toEqual([at(BAR), 50]);
    expect(ons(ev)).toEqual([[at(BAR), 62], [at(BAR + PPQ), 63], [at(BAR + 2 * PPQ), 60]]);
    expect(s.songAt(BAR)).toBe(8 * BAR + 2 * PPQ);
    expect(s.songAt(BAR - 1)).toBe(BAR - 1);
    const t = new Scheduler(s.project, SR, B);
    t.seek(BAR); // stopped: sets the cue, and the next start plays from there
    t.play();
    expect(t.songAt(0)).toBe(BAR);
  });

  it('after a hand-back while stopped, play reports the timeline as the source at once', () => {
    const s = new Scheduler(project({ 0: beats(), 1: clip([note(0, 90)]) }, [newRegion(0, 0, 4 * BAR)]), SR, B);
    s.launch(0, 1);
    run(s, BAR);
    s.stop();
    s.backToTimeline();
    const F = s.frontier;
    s.play();
    expect(s.trackAt(0, F).source).toBe('timeline');
  });

  it('applies swing on the song grid, and a swing that would cross the loop end plays straight', () => {
    // 1/16 notes; loop is 1 bar + 1 step, so the last step before the wrap is odd and would swing over it.
    const c = clip(Array.from({ length: 16 }, (_, i) => note(i * 240, 40 + i, 60)));
    const p = { ...project({ 0: c }, [newRegion(0, 0, 4 * BAR)], { loop: { startTick: 0, endTick: BAR + 240, on: true } }), swing: 0.5 };
    const s = new Scheduler(p, SR, B);
    s.play();
    const ev = ons(run(s, BAR + 240 + BAR));
    expect(ev[1]).toEqual([at(240 + 60), 41]); // odd step swung by 60 ticks
    expect(ev[16]).toEqual([at(BAR), 40]); // step 17 of the loop is the clip's step 1 again, even on the song grid
    expect(ev[17]).toEqual([at(BAR + 240), 40]); // after the wrap: song tick 0, straight
    expect(ev.length).toBe(1 + 16 + 16); // every step exactly once
  });

  it('seeks deep into a sorted lane, honors offsets, skips gaps and wraps at the loop', () => {
    const start = 512 * BAR;
    const lane = Array.from({ length: 512 }, (_, i) => newRegion(0, i * BAR, BAR));
    lane.push(newRegion(0, start, BAR, PPQ), newRegion(0, start + 2 * BAR, BAR, 2 * PPQ));
    const s = new Scheduler(project({ 0: beats() }, lane, {
      loop: { startTick: start, endTick: start + 3 * BAR, on: true },
    }), SR, B);
    s.play(start);
    expect(ons(run(s, 4 * BAR))).toEqual([
      [at(0), 61], [at(PPQ), 62], [at(2 * PPQ), 63], [at(3 * PPQ), 60],
      [at(2 * BAR), 62], [at(2 * BAR + PPQ), 63], [at(2 * BAR + 2 * PPQ), 60], [at(2 * BAR + 3 * PPQ), 61],
      [at(3 * BAR), 61], [at(3 * BAR + PPQ), 62], [at(3 * BAR + 2 * PPQ), 63], [at(3 * BAR + 3 * PPQ), 60],
    ]);
  });

  it('keeps swung events just inside the next window and releases notes if the whole lane disappears', () => {
    const p = { ...project({ 0: clip([note(240, 52, BAR), note(240, 55, BAR)]) }, [newRegion(0, 0, BAR)]), swing: .5 };
    const s = new Scheduler(p, SR, B);
    s.play();
    const before = run(s, PPQ);
    expect(ons(before)).toEqual([[at(300), 52], [at(300), 55]]);
    s.project = { ...p, arrangement: undefined };
    const atEdit = at(firstTickAtOrAfter(seg(), s.frontier, SR));
    expect(offs(run(s, 2 * PPQ))).toEqual([[atEdit, 52], [atEdit, 55]]);
  });

  it('deleting a region releases the notes it is sounding', () => {
    let p = project({ 0: clip([note(0, 50, 4 * BAR)], 4) }, [newRegion(0, 0, 4 * BAR)]);
    const s = new Scheduler(p, SR, B);
    s.play();
    run(s, PPQ);
    p = { ...p, arrangement: { ...p.arrangement!, lanes: p.arrangement!.lanes.map(() => []) } };
    s.project = p;
    const ev = run(s, 2 * PPQ);
    expect(offs(ev)).toEqual([[ev[0]!.t, 50]]);
  });
});

describe('GROOVE overrides the timeline', () => {
  it('a launch takes the track off the timeline on the quantum; back-to-timeline hands it back in song time', () => {
    const groove = clip([note(0, 90)], 1, 'G');
    const s = new Scheduler(project({ 0: beats(), 1: groove }, [newRegion(0, 0, 16 * BAR)]), SR, B);
    s.play();
    const ev = run(s, BAR / 2);
    s.launch(0, 1); // quantised to bar 2
    ev.push(...run(s, 3 * BAR + PPQ));
    expect(s.trackAt(0, at(BAR) - 1).source).toBe('timeline');
    expect(s.trackAt(0, at(BAR)).source).toBe('session');
    s.backToTimeline(); // quantised to bar 5
    expect(s.trackAt(0, s.frontier).back).toBe(true);
    ev.push(...run(s, 6 * BAR));
    const got = ons(ev);
    // Bar 1: timeline beats. Bars 2-4: the GROOVE clip, once a bar. Bar 5: timeline again, at song bar 5 (it kept moving).
    expect(got).toEqual([
      ...[0, 1, 2, 3].map((k) => [at(k * PPQ), 60 + k]),
      [at(BAR), 90], [at(2 * BAR), 90], [at(3 * BAR), 90],
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => [at(4 * BAR + k * PPQ), 60 + (k % 4)]),
    ]);
    expect(s.trackAt(0, at(4 * BAR)).source).toBe('timeline');
  });

  it('a stop keeps the override; stopped, back-to-timeline is immediate', () => {
    const s = new Scheduler(project({ 0: beats(), 1: clip([note(0, 90)]) }, [newRegion(0, 0, 4 * BAR)]), SR, B);
    s.play();
    s.launch(0, 1);
    run(s, 2 * BAR);
    s.stop();
    let F = s.frontier;
    s.play();
    expect(ons(run(s, BAR, F))).toEqual([]);
    expect(s.trackAt(0, s.frontier).source).toBe('session');
    s.stop();
    s.backToTimeline();
    F = s.frontier;
    s.play();
    expect(ons(run(s, PPQ + B, F))[0]).toEqual([F, 60]);
  });
});

describe('a launch while stopped is groove-only', () => {
  /** Track 0: a timeline region of beats. Track 1: a GROOVE clip, launched from stop. Events of both tracks. */
  const setup = (slots: Partial<Record<number, Clip>> = {}) => {
    const p = project({ 0: beats() }, [newRegion(0, 0, 8 * BAR)]);
    const g = clip([note(0, 90)], 1, 'G');
    p.tracks = p.tracks.map((t, i) => (i === 1 ? { ...t, slots: t.slots.map((c, j) => (j === 0 ? g : slots[j] ?? c)) } : t));
    return new Scheduler(p, SR, B);
  };
  const both = (s: Scheduler, untilTick: number, origin = 0) => {
    const end = frameAt({ tick0: 0, frame0: origin, bpm: s.bpm }, untilTick, SR);
    const out: [number, DeviceEvent][] = [];
    while (s.frontier + B <= end) { const plan = s.next(); plan.notes.forEach((list, i) => list.forEach((e) => out.push([i, e]))); }
    return out.filter(([, e]) => e.kind === 'on').map(([i, e]) => [i, e.t, (e as { note: number }).note]);
  };

  it('only the clip sounds: the timeline stays silent and the song position stays parked', () => {
    const s = setup();
    s.cue = 2 * BAR;
    s.launch(1, 0);
    expect(s.grooveOnly).toBe(true);
    expect(both(s, 2 * BAR)).toEqual([[1, at(0), 90], [1, at(BAR), 90]]);
    expect(s.songTickAtFrame(s.frontier - 1)).toBe(null);
    expect(s.tickAtFrame(s.frontier - 1)).not.toBe(null);
    expect(s.trackAt(0, s.frontier).source).toBe('timeline');
  });

  it('stopping the last clip stops the transport, and the next play is the song', () => {
    const s = setup();
    s.launch(1, 0);
    both(s, BAR / 2);
    s.launch(1, null); // lands on bar 2
    both(s, 2 * BAR);
    expect(s.playing).toBe(false);
    expect(s.trackAt(1, s.frontier).source).toBe('timeline');
    const F = s.frontier;
    s.play();
    expect(both(s, PPQ + B, F)[0]).toEqual([0, F, 60]);
  });

  it('hold keeps a groove-only run going with no clip left (an audio take records)', () => {
    const s = setup();
    let taking = true;
    s.hold = () => taking;
    s.launch(1, 0);
    both(s, BAR / 2);
    s.launch(1, null);
    both(s, 2 * BAR);
    expect(s.playing).toBe(true);
    taking = false;
    both(s, 2 * BAR + PPQ);
    expect(s.playing).toBe(false);
  });

  it('stop hands every track back to the timeline', () => {
    const s = setup();
    s.launch(1, 0);
    both(s, BAR);
    s.stop();
    expect(s.trackAt(1, s.frontier).source).toBe('timeline');
  });

  it('joinSong brings the timeline in from the cue on the next quantum, the clip keeps playing', () => {
    const s = setup();
    s.cue = BAR; // song bar 2
    s.launch(1, 0);
    both(s, BAR / 2);
    s.joinSong(); // lands on transport bar 2
    expect(s.grooveOnly).toBe(false);
    const got = both(s, 2 * BAR).sort((x, y) => x[1]! - y[1]! || x[0]! - y[0]!);
    expect(got).toEqual([[0, at(BAR), 60], [1, at(BAR), 90], ...[1, 2, 3].map((k) => [0, at(BAR + k * PPQ), 60 + k])]);
    expect(s.songTickAtFrame(at(BAR))).toBe(BAR);
    expect(s.songTickAtFrame(at(BAR) - 1)).toBe(null);
  });

  it('a seek while groove-only moves the cue the song comes in from', () => {
    const s = setup();
    s.launch(1, 0);
    s.seek(3 * BAR);
    expect(s.cue).toBe(3 * BAR);
    expect(s.grooveOnly).toBe(true);
  });

  it('with ● armed the song plays along, so the launch records in place', () => {
    const s = setup();
    s.setRecording(true);
    s.launch(1, 0);
    expect(s.grooveOnly).toBe(false);
    expect(both(s, PPQ)).toEqual([[0, at(0), 60], [1, at(0), 90]]);
  });

  it('arming ● during a groove-only run brings the song in, so takes have a place', () => {
    const s = setup();
    s.launch(1, 0);
    both(s, BAR / 2);
    s.setRecording(true);
    expect(s.grooveOnly).toBe(false);
    both(s, 2 * BAR);
    expect(s.songTickAtFrame(at(BAR))).toBe(0);
  });
});

describe('scenes', () => {
  it('a scene launched while stopped takes every track off the timeline, empty slots as stops', () => {
    const s = new Scheduler(project({ 1: beats() }, [newRegion(0, 0, 4 * BAR)]), SR, B);
    s.launchScene(2); // track 0 has nothing in row 2
    expect(ons(run(s, 2 * BAR))).toEqual([]);
    expect(s.trackAt(0, s.frontier).source).toBe('session');
  });
});

describe('record the jam', () => {
  it('launches while armed become regions; replaying them from the timeline gives the same events', () => {
    const a = clip([note(0, 60), note(PPQ * 2, 62, 400)], 1, 'A');
    const b2 = clip([note(0, 70, 200), note(PPQ, 71), note(BAR + PPQ, 72)], 2, 'B');
    const p = project({ 0: a, 3: b2 }, []);
    const jam = new Scheduler(p, SR, B);
    jam.setRecording(true);
    jam.launch(0, 0); // starts the transport at tick 0
    const live = run(jam, 2 * BAR + PPQ);
    jam.launch(0, 3); // bar 4
    live.push(...run(jam, 5 * BAR + 2 * PPQ));
    jam.launchScene(4); // empty row: the track stops at bar 7, and the scene is marked
    live.push(...run(jam, 8 * BAR));
    jam.stop();
    const { takes, marks } = jam.drainTakes();
    expect(takes.map((t) => [t.slot, t.startTick / BAR, t.lengthTicks / BAR, t.offsetTicks])).toEqual([[0, 0, 3, 0], [3, 3, 3, 0]]);
    expect(marks).toEqual([{ tick: 6 * BAR, row: 4 }]);

    const lane = takes.reduce<Region[]>((l, t) => placeRegion(l, newRegion(t.slot, t.startTick, t.lengthTicks, t.offsetTicks)), []);
    const tl = new Scheduler(project({ 0: a, 3: b2 }, lane), SR, B);
    tl.play();
    const replay = run(tl, 8 * BAR);
    expect(replay.filter((e) => e.kind !== 'panic')).toEqual(live.filter((e) => e.kind !== 'panic'));
  });

  it('arming while a clip plays records nothing until a launch; disarming ends the take there', () => {
    const s = new Scheduler(project({ 0: beats(2), 1: beats() }, []), SR, B);
    s.play();
    s.launch(0, 0);
    run(s, BAR + PPQ);
    s.setRecording(true);
    run(s, 2 * BAR);
    expect(s.openTakes(2 * BAR)).toEqual([]);
    s.launch(0, 1); // bar 3
    run(s, 4 * BAR + PPQ);
    expect(s.openTakes(4 * BAR).map((k) => [k.slot, k.startTick, k.lengthTicks])).toEqual([[1, 2 * BAR, 2 * BAR]]);
    s.setRecording(false);
    const [t, ...rest] = s.drainTakes().takes;
    expect(rest).toEqual([]);
    expect([t!.slot, t!.startTick, t!.offsetTicks]).toEqual([1, 2 * BAR, 0]);
    expect(t!.startTick + t!.lengthTicks).toBeGreaterThan(4 * BAR);
    expect(t!.startTick + t!.lengthTicks).toBeLessThanOrEqual(4 * BAR + PPQ);
  });
});

describe('export renders the timeline', () => {
  it('ignores the loop and the overrides, start to end', () => {
    const p = project({ 0: beats() }, [newRegion(0, 0, 3 * BAR)], { loop: { startTick: 0, endTick: BAR, on: true } });
    const s = new Scheduler(p, SR, B);
    s.ignoreLoop = true;
    s.play();
    const ev = run(s, 4 * BAR);
    expect(ons(ev).length).toBe(12);
    expect(songEnd(p.arrangement)).toBe(3 * BAR);
  });
});
