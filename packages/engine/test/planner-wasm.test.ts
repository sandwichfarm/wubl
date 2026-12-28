import { describe, expect, it } from 'vitest';
import { torusBody, torusScene } from '@wubl/device-torus/performance';
import { emptyArrangement, newRegion } from '../src/arrangement.ts';
import { PlanReader } from '../src/planner-block.ts';
import { Planner, plannerMemory } from '../src/generated/engine.js';
import { emptyClip, emptyProject, newTrack, type Clip, type Project } from '../src/project.ts';
import { autoValue, mergeEvents, Scheduler } from '../src/scheduler.ts';

function score(clip: Clip = emptyClip()): Project {
  const track = { ...newTrack(0), instrument: { id: 'a', kind: 'torus', params: {} }, slots: [clip, null] };
  return { ...emptyProject(), bpm: 120, launchQuantum: 0, tracks: [track, newTrack(1)] };
}

function notes(): Clip {
  return {
    ...emptyClip(), lengthTicks: 32,
    notes: [{ tick: 0, dur: 6, pitch: 60, vel: 0.875, fx: [{ id: 'p:depth', value: 0.75 }] }],
  };
}

describe('resident scheduler', () => {
  it('releases the held drum at the first valid frame after a clock restart', () => {
    const clip = { ...emptyClip(), notes: [{ tick: 0, dur: 240, pitch: 36, vel: 1 }] };
    const live = new Scheduler({ ...score(clip), bpm: 124 }, 48_000, 512);
    live.frontier = 143_360;
    live.launch(0, 0);
    expect(live.next().notes[0]).toEqual([{ t: 143_360, kind: 'on', note: 36, vel: 1 }]);
    live.frontier = 149_504;
    expect(live.next().notes[0]).toEqual([{ t: 149_504, kind: 'off', note: 36 }]);
    expect(live.next().notes[0]).toEqual([]);
  });

  it('suppresses only the lock restores retaken on the first resumed frame', () => {
    const clip = { ...emptyClip(), notes: [
      { tick: 0, dur: 10, pitch: 60, vel: 1, fx: [
        { id: 'p:depth', value: 0.6 }, { id: 'p:mix', value: 0.7 }, { id: 'p:width', value: 0.8 },
      ] },
      { tick: 16, dur: 9, pitch: 64, vel: 1, fx: [{ id: 'p:depth', value: 0.9 }, { id: 'p:width', value: 1 }] },
      { tick: 18, dur: 2, pitch: 67, vel: 1, fx: [{ id: 'p:mix', value: 0.5 }] },
    ] };
    const live = new Scheduler(score(clip), 1920, 8);
    const defaults: Record<string, number> = { depth: 0.1, mix: 0.2, width: 0.3 };
    live.baseParam = (device, id) => device === 'a' ? defaults[id] : undefined;
    live.launch(0, 0);
    expect(live.next().notes[0]).toEqual([
      { t: 0, kind: 'param', id: 'depth', value: 0.6 },
      { t: 0, kind: 'param', id: 'mix', value: 0.7 },
      { t: 0, kind: 'param', id: 'width', value: 0.8 },
      { t: 0, kind: 'on', note: 60, vel: 1 },
    ]);
    live.frontier = 16;
    expect(live.next().notes[0]).toEqual([
      { t: 16, kind: 'off', note: 60 },
      { t: 16, kind: 'param', id: 'mix', value: 0.2 },
      { t: 16, kind: 'param', id: 'depth', value: 0.9 },
      { t: 16, kind: 'param', id: 'width', value: 1 },
      { t: 16, kind: 'on', note: 64, vel: 1 },
      { t: 18, kind: 'param', id: 'mix', value: 0.5 },
      { t: 18, kind: 'on', note: 67, vel: 1 },
      { t: 20, kind: 'off', note: 67 },
      { t: 20, kind: 'param', id: 'mix', value: 0.2 },
    ]);
    expect(live.next().notes[0]).toEqual([
      { t: 25, kind: 'off', note: 64 },
      { t: 25, kind: 'param', id: 'depth', value: 0.1 },
      { t: 25, kind: 'param', id: 'width', value: 0.3 },
    ]);
  });

  it('snapshots queued plans before the Wasm buffer grows or another scheduler runs', () => {
    const p = score(notes());
    const live = new Scheduler(p, 1920, 4);
    const offline = new Scheduler(p, 1920, 8);
    live.frontier = 2 ** 32;
    live.launch(0, 0);
    live.param('a', 'cut', 0.5);
    const sent = live.next();
    const before = structuredClone(sent);
    plannerMemory().grow(1);
    offline.launch(0, 0);
    expect(offline.next().notes[0]).toHaveLength(2);
    expect(live.next().notes[0]).toEqual([{ t: 2 ** 32 + 6, kind: 'off', note: 60 }]);
    expect(sent).toEqual(before);
    expect(sent.params.get('a')).toEqual([{ t: 2 ** 32, kind: 'param', id: 'cut', value: 0.5 }]);
  });

  it('moves pending guest messages with their track and releases removed entries', () => {
    const p = score();
    const s = new Scheduler(p, 48000, 512);
    const opaque = new Map<string, unknown>();
    opaque.set('self', opaque);
    s.live(0, { kind: 'data', data: opaque });
    s.live(1, { kind: 'data', data: Symbol('removed') });
    s.live(99, { kind: 'data', data: 'invalid' });
    s.reorderTracks([-1, 0]);
    s.project = { ...p, tracks: [newTrack(2), p.tracks[0]!] };
    const plan = s.next();
    expect(plan.notes[0]).toEqual([]);
    const event = plan.notes[1]![0]!;
    expect(event.kind === 'data' && event.data).toBe(opaque);
    s.live(0, { kind: 'data', data: null });
    s.live(1, { kind: 'data', data: opaque });
    s.project = { ...p, tracks: [newTrack(2)] };
    expect(s.next().notes).toEqual([[{ t: 512, kind: 'data', data: null }]]);
  });

  it('retains the exact module payloads for inline regions and slot clips', () => {
    const scene = torusScene();
    const clip: Clip = {
      ...emptyClip(),
      torus: { mode: 'reset', initial: scene, events: [
        { action: 'snapshot', id: 'one', tick: 0, bodies: [torusBody(3), torusBody(1)], scene },
        { action: 'spawn', id: 'two', tick: 2, body: torusBody(1) },
        { action: 'scene', id: 'three', tick: 3, scene },
      ] },
    };
    const arrangement = { ...emptyArrangement(2), lanes: [[{ ...newRegion(1, 0, 8), clip }], []] };
    const p = { ...score(clip), arrangement };
    const s = new Scheduler(p, 1920, 8);
    s.play();
    const block = s.next();
    const data = block.notes[0]!.map(e => e.kind === 'data' && e.data);
    expect(data[0]).toEqual({ action: 'begin', mode: 'reset', scene, reserved: [3, 1] });
    expect(data[1]).toBe(clip.torus!.events[0]);
    expect(data[2]).toBe(clip.torus!.events[1]);
    expect(data[3]).toBe(clip.torus!.events[2]);
    s.launch(0, 0);
    const second = s.next().notes[0]!.filter(e => e.kind === 'data');
    expect(second[0]!.data).toEqual({ action: 'stop' });
    expect(second[2]!.data).toBe(data[1]);
    expect(s.project).toBe(p);
  });

  it('keeps unsent releases when a slot is cleared and observes a changed device default', () => {
    const p = score(notes());
    const s = new Scheduler(p, 1920, 4);
    let initial = 0.125;
    s.baseParam = (d, k) => d === 'a' && k === 'depth' ? initial : undefined;
    s.launch(0, 0);
    expect(s.next().notes[0]![0]).toEqual({ t: 0, kind: 'param', id: 'depth', value: 0.75 });
    initial = 0.25;
    const updated = { ...p, tracks: [{ ...p.tracks[0]!, slots: [null, null] }, p.tracks[1]!] };
    s.project = updated;
    s.project = updated;
    expect(s.next().notes[0]).toEqual([
      { t: 4, kind: 'off', note: 60 }, { t: 4, kind: 'param', id: 'depth', value: 0.25 },
    ]);
    expect(s.playing).toBe(false);
  });

  it('propagates host resolver errors while leaving the Wasm handle usable', () => {
    const s = new Scheduler(score(notes()), 1920, 4);
    const error = new Error('parameter lookup failed');
    s.baseParam = () => { throw error; };
    s.launch(0, 0);
    expect(() => s.next()).toThrow(error);
    s.panic();
    expect(s.next().notes[0]![0]).toMatchObject({ kind: 'panic' });
  });

  it('keeps read/write transport properties and immutable curve lookup semantics', () => {
    const s = new Scheduler(score(), 48000, 1024);
    s.recording = true;
    s.playing = true;
    s.ignoreLoop = true;
    s.cue = 4;
    expect([s.recording, s.playing, s.ignoreLoop, s.cue]).toEqual([true, true, true, 4]);
    expect(s.positionAt(0)).toBeNull();
    s.playing = false;
    s.play();
    expect(s.positionAt(0)).toEqual({ transport: 0, song: 4 });
    const points = [{ tick: 2, value: 0 }, { tick: 4, value: 1 }];
    expect(autoValue(points, 3)).toBe(0.5);
    expect(autoValue(points, 4)).toBe(1);
    expect(autoValue([], 5)).toBe(0);
  });
});

describe('planner host boundaries', () => {
  it('snapshots status across tracks, schedulers and growth of the shared Wasm memory', () => {
    const active = new Scheduler(score(), 48000, 512);
    const idle = new Scheduler(score(), 48000, 512);
    active.launch(0, 0);
    active.next();
    const heard = active.trackAt(0, 0);
    const expected = { slot: 0, startTick: 0, queued: undefined, source: 'session', back: false };
    expect(heard).toStrictEqual(expected);
    expect(active.trackAt(1, 0).slot).toBeNull();
    plannerMemory().grow(1);
    expect(idle.trackAt(0, 0).slot).toBeNull();
    const refreshed = active.trackAt(0, 0);
    expect(refreshed).toStrictEqual(expected);
    expect(refreshed).not.toBe(heard);
    active.launch(0, null);
    active.next();
    expect(active.trackAt(0, 512)).toMatchObject({ slot: 0, queued: null });
    expect(active.trackAt(0, 1024).slot).toBeNull();
    expect(heard).toStrictEqual(expected);
  });

  it('rejects unknown event tags before dispatching an incompatible record', () => {
    const reader = new PlanReader([]);
    const memory = plannerMemory();
    const offset = memory.buffer.byteLength;
    memory.grow(1);
    // Use the newly appended page, outside every active scheduler allocation.
    const wire = new Float64Array(memory.buffer, offset, 12);
    wire.set([0, 512, 120, 0, 1, 0, 0, 0, 0, 1, 99, 0]);
    expect(() => reader.read(offset / 8, score())).toThrow('Unrecognized planner event 99');
  });

  it('clears removed tempo, meter, automation and return mappings', () => {
    const p = score(notes());
    const arrangement = {
      ...emptyArrangement(2), tempo: [{ tick: 0, bpm: 60 }],
      meter: [{ bar: 1, beats: 3, unit: 4 as const }],
      automation: [{ device: 'a', param: 'depth', points: [{ tick: 0, value: 0.125 }] }],
    };
    const s = new Scheduler({ ...p, arrangement }, 1920, 8);
    s.play();
    s.play();
    expect(s.next().params.get('a')).toHaveLength(1);
    s.project = { ...p, returns: undefined };
    s.stop();
    expect(s.tickAtFrame(0)).toBeNull();
    s.play();
    expect(s.next().bpm).toBe(120);
    expect(s.next().params.size).toBe(0);
  });

  it('handles slot stretch metadata, including a stale render', () => {
    const audio = {
      sample: 'raw', start: 5, frames: 500, gain: -3, bpm: 90, warp: true,
      stretched: { sample: 'rendered', bpm: 120 },
    };
    const p = score({ ...notes(), audio });
    const s = new Scheduler(p, 48000, 512);
    s.live(0, { kind: 'on', note: 60, vel: 1 }, 0);
    expect(s.next().notes[0]![0]).toMatchObject({ kind: 'zone', sample: 'rendered', frames: 375 });
    s.project = { ...p, bpm: 110 };
    s.live(0, { kind: 'on', note: 60, vel: 1 }, 0);
    expect(s.next().notes[0]![0]).toMatchObject({ kind: 'zone', sample: 'raw', frames: 500 });
  });

  it('preserves pending launch remaps, recorded marks and parameter discard', () => {
    const s = new Scheduler(score(notes()), 1920, 8);
    s.setRecording(true);
    s.launchScene(0);
    s.param('a', 'cut', 3);
    s.discardParams('a');
    expect(s.next().params.size).toBe(0);
    expect(s.hasRecordedEvents).toBe(true);
    s.remapRows([1, 0]);
    expect(s.openTakes(3)[0]!.slot).toBe(1);
    s.setRecording(false);
    expect(s.drainTakes()).toEqual({
      takes: [{ track: 0, slot: 1, startTick: 0, lengthTicks: 8, offsetTicks: 0 }],
      marks: [{ tick: 0, row: 0 }],
    });
    expect(s.hasRecordedEvents).toBe(false);
  });

  it('rejects invalid scene requests and untrusted preview numbers before coercion', () => {
    const s = new Scheduler(score(), 48000, 128);
    for (const tick of [0.2, -1, NaN]) expect(() => s.queueSceneAt(null, tick)).toThrow('Invalid scene tick');
    for (const row of [0.2, -1, 100]) expect(() => s.queueSceneAt(row, 0)).toThrow('Invalid scene row');
    const bad = notes();
    Object.assign(bad.notes[0]!, { pitch: '45' });
    expect(() => s.previewNotes(0, bad)).toThrow('This clip has no playable notes');
  });

  it('merges same-frame guest stops in stable order after panic', () => {
    const on = [{ t: 0, kind: 'on', note: 64, vel: 0.5 }] as const;
    expect(mergeEvents(on, undefined)).toBe(on);
    expect(mergeEvents(on, [])).toBe(on);
    expect(mergeEvents(on, [
      { t: 0, kind: 'data', data: { action: 'stop' } }, { t: 0, kind: 'off', note: 64 },
      { t: 0, kind: 'panic' }, { t: 0, kind: 'data', data: undefined },
    ]).map(e => e.kind)).toEqual(['panic', 'data', 'off', 'on', 'data']);
  });
});

describe('score revisions between blocks', () => {
  it('moves an inline region without reinstalling its material and supports detaching it', () => {
    const p = score(notes());
    const inline = { ...notes(), notes: [{ tick: 0, dur: 2, pitch: 62, vel: 1 }] };
    const region = newRegion(0, 0, 8);
    const arrangement = emptyArrangement(2);
    const source = (startTick: number, clip?: Clip) => ({
      ...p, arrangement: { ...arrangement, lanes: [[{ ...region, startTick, clip }], []] },
    });
    const s = new Scheduler(source(0, inline), 1920, 8);
    s.play();
    expect(s.next().notes[0]![0]).toMatchObject({ note: 62 });
    s.project = source(8, inline);
    expect(s.next().notes[0]![0]).toMatchObject({ note: 62, t: 8 });
    s.project = source(16);
    expect(s.next().notes[0]![0]).toMatchObject({ note: 60, t: 16 });
  });

  it('retargets an immutable curve while other lanes change, and refreshes changed effect ids', () => {
    const p = score();
    const points = [{ tick: 0, value: 0 }, { tick: 32, value: 1 }];
    const arrangement = emptyArrangement(2);
    const source = (effect: string, value: number): Project => {
      const fx = { id: effect, kind: 'filter', params: { amount: value } };
      return {
        ...p, tracks: [{ ...p.tracks[0]!, effects: [fx] }, p.tracks[1]!],
        arrangement: { ...arrangement, automation: [
          { device: effect, param: 'depth', points },
          { device: 'a', param: 'rate', points: [{ tick: 0, value }] },
        ] },
      };
    };
    const s = new Scheduler(source('fx', 10), 1920, 8);
    s.play();
    expect(s.next().params.get('fx')![0]).toMatchObject({ value: 0 });
    s.project = source('fx', 20);
    const second = s.next();
    expect(second.params.get('fx')![0]).toMatchObject({ value: 0.25 });
    expect(second.params.get('a')![0]).toMatchObject({ value: 20 });
    s.project = source('new', 30);
    expect(s.next().params.get('new')![0]).toMatchObject({ value: 0.5 });
    s.project = p;
    expect(s.next().params.size).toBe(0);
  });

  it('lets the host arm at startup and inspect the advanced frontier before a Groove stop', () => {
    const s = new Scheduler(score(notes()), 1920, 8);
    expect(s.hold()).toBe(false);
    const playing: boolean[] = [];
    s.onPlay = () => {
      playing.push(s.grooveOnly);
      if (playing.length === 1) s.setRecording(true);
    };
    s.launch(0, 0);
    expect(s.next().song).toHaveLength(1);
    s.stop();
    s.setRecording(false);
    s.launch(0, 0);
    expect(s.grooveOnly).toBe(true);
    const seen: number[] = [];
    s.hold = () => { seen.push(s.frontier); return false; };
    s.next();
    s.launch(0, null);
    s.next();
    expect(seen).toEqual([16, 24]);
    expect(playing).toEqual([false, false]);
    expect(s.playing).toBe(false);
  });

  it('refuses oversized previews before reading an unbounded note array', () => {
    const s = new Scheduler(score(), 48000, 512);
    const clip = { lengthTicks: 1, notes: new Array(4097).fill({}) };
    expect(() => s.previewNotes(0, clip)).toThrow('Clip is out of range');
    expect(() => s.previewNotes(99, clip)).toThrow('Choose a track with an instrument');
  });
});

describe('native commands through Wasm', () => {
  it('reports malformed score and clip records without invalidating the handle', () => {
    const p = new Planner(1920, 8);
    try {
      expect(() => p.project({})).toThrow();
      p.project({
        count: 1, tracks: [{ index: 0, id: 1, instrument: 2, effects: [], torus: false, slots: 1 }],
        bpm: 120, quantum: 0, swing: 0,
      });
      expect(() => p.clip(0, 0, {}, [])).toThrow();
      expect(() => p.preview(0, 4, 120, new Float64Array(4097 * 4))).toThrow('Clip is out of range');
      expect(() => p.preview(99, 4, 120, [])).toThrow('Choose a track with an instrument');
      p.press(1, 60, 1);
      p.release(1, 60);
      p.data(1, 9, false);
      p.reorder_tracks([0, -1]);
      p.press(1, 60, 1);
      expect(p.play()).toBe(true);
      p.halt(() => undefined);
      expect(p.playing()).toBe(false);
    } finally {
      p.free();
    }
  });

  it.each(['stop', 'hold'])('resolves repeated locks once per device during %s and propagates release failures', path => {
    const n = { tick: 0, pitch: 60, vel: 1, dur: 100, fx: [{ id: 'p:x', value: 1 }, { id: 'p:x', value: 2 }] };
    const p = score({ ...notes(), notes: [n] });
    const first = p.tracks[0]!;
    const duplicate = { ...first, id: 'imported track' };
    const s = new Scheduler({ ...p, tracks: [first, duplicate] }, 1920, 4);
    s.hold = () => false;
    let lookups = 0;
    s.baseParam = () => { lookups++; return 0.1; };
    s.launch(0, 0);
    s.launch(1, 0);
    s.next();
    expect(lookups).toBe(1);
    const release = () => {
      if (path === 'stop') s.stop();
      else {
        s.remapRows([-1]);
        s.next();
      }
    };
    release();
    expect(lookups).toBe(2);
    expect(s.playing).toBe(false);
    s.launch(0, 0);
    s.next();
    s.baseParam = () => { throw new Error('device unloaded'); };
    expect(release).toThrow('device unloaded');
    expect(s.playing).toBe(false);
  });

  it('restores a released lock before a later attack, and drops defaults no longer available', () => {
    const a = { tick: 0, dur: 2, pitch: 60, vel: 1, fx: [{ id: 'p:depth', value: 1 }] };
    const b = { ...a, tick: 5, dur: 7, pitch: 62 };
    const s = new Scheduler(score({ ...notes(), notes: [a, b] }), 1920, 8);
    s.baseParam = () => 0.25;
    s.launch(0, 0);
    expect(s.next().notes[0]).toContainEqual({ kind: 'param', id: 'depth', value: 0.25, t: 2 });
    s.baseParam = () => undefined;
    expect(s.next().notes[0]).toEqual([{ t: 12, kind: 'off', note: 62 }]);
    s.launch(0, 0);
    s.baseParam = () => 0.125;
    s.next();
    s.project = { ...s.project, tracks: [newTrack(0)] };
    s.stop();
    expect(s.next().notes[0]!.every(e => e.kind === 'off')).toBe(true);
  });

  it('keeps automation muted off the timeline and bounds malformed, empty and unbound lanes', () => {
    const p = score();
    const points = [{ tick: 20, value: 1 }, { tick: 25, value: 2 }, { tick: 22, value: 3 }];
    const arrangement = { ...emptyArrangement(2), automation: [
      { device: 'a', param: 'depth', points },
      { device: 'a', param: 'empty', points: [] },
      { device: 'mix:removed', param: 'pan', points },
      { device: 'removed', param: 'pan', points },
    ] };
    const s = new Scheduler({ ...p, arrangement }, 1920, 80);
    s.baseParam = () => 2;
    s.play();
    expect(s.next().params.get('a')!.at(-1)).toMatchObject({ value: 2 });
    s.launch(0, 0);
    expect(s.next().params.size).toBe(0);
    s.stop();
    expect(s.next().params.size).toBe(0);
  });

  it('validates audition ranges and ignores malformed or duplicate same-tick preview edges', () => {
    const s = new Scheduler(score(), 1920, 8);
    const n = { tick: 0, pitch: 50, dur: 14, vel: 1 };
    for (const lengthTicks of [0, 2.5]) {
      expect(() => s.previewNotes(0, { notes: [n], lengthTicks })).toThrow('Clip is out of range');
    }
    const invalid = [{ tick: -1 }, { tick: 1.5 }, { dur: 0 }, { dur: 2.25 }, { vel: 0 }];
    s.previewNotes(0, { lengthTicks: 20, notes: [n, { ...n, dur: 5 }, ...invalid.map(d => ({ ...n, ...d }))] });
    expect(s.next().notes[0]).toEqual([{ t: 0, kind: 'on', note: n.pitch, vel: 1 }]);
    s.live(0, { kind: 'off', note: n.pitch });
    expect(s.next().notes[0]).toEqual([{ t: 8, kind: 'off', note: n.pitch }]);
  });

  it('hands preview ownership to the new instrument without forwarding old releases', () => {
    const p = score({ ...notes(), notes: [{ tick: 0, dur: 32, pitch: 160, vel: 1 }] });
    const s = new Scheduler(p, 1920, 8);
    const old = s.previewNotes(0, { lengthTicks: 64, notes: [{ tick: 0, dur: 50, pitch: 60, vel: 1 }] });
    s.next();
    const track = p.tracks[0]!;
    const instrument = { id: 'new', kind: 'sampler', params: {}, keymap: { zones: [] } };
    s.project = { ...p, tracks: [{ ...track, instrument }] };
    s.previewNotes(0, { lengthTicks: 10, notes: [{ tick: 0, dur: 2, pitch: 48, vel: 1 }] });
    s.launch(0, 0);
    expect(old.cancelled).toBe(true);
    expect(s.next().notes[0]!.map(e => 'note' in e && e.note)).toEqual([160, 48, 48]);
  });
});
