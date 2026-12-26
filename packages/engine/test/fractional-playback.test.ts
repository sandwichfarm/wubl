import { expect, it } from 'vitest';
import { torusBody, torusScene } from '@wubl/device-torus/performance';
import { emptyArrangement, newRegion } from '../src/arrangement.ts';
import { emptyClip, emptyProject, type Clip, type Note, type Project } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';

// At 120 BPM and 48 kHz each tick spans 25 frames. Keep the expected frames
// independent of the planner's clock and block eligibility calculations.
const hit = (pitch: number, tick: number, dur: number): Note => ({ pitch, tick, dur, vel: 1 });
const clip = (...notes: Note[]): Clip => ({ ...emptyClip(), notes });
const on = (t: number, note: number) => ({ t, kind: 'on', note, vel: 1 });
const off = (t: number, note: number) => ({ t, kind: 'off', note });

function song(...clips: Clip[]): Project {
  const project = emptyProject();
  const track = project.tracks[0]!;
  const slots = track.slots.map((slot, i) => clips[i] ?? slot);
  const instrument = { id: 'kit', kind: 'drums', params: {} };
  return { ...project, bpm: 120, tracks: [{ ...track, instrument, slots }] };
}

function groove(launchQuantum: number, ...slots: Clip[]): Scheduler {
  const live = new Scheduler({ ...song(...slots), launchQuantum }, 48_000, 512);
  live.launch(0, 0);
  return live;
}

function lane(start: number, length = 960) {
  return { ...emptyArrangement(1), lanes: [[newRegion(0, start, length)]] };
}

it('plays an attack in a partial-tick block without manufacturing a whole-tick song row', () => {
  const project = { ...song(clip(hit(36, 5.75, 0.25))), bpm: 20, arrangement: lane(0) };
  const live = new Scheduler(project, 96_000, 256);
  live.play();
  for (let frame = 0; frame < 1536; frame += 256) expect(live.next().notes[0]).toEqual([]);
  const block = live.next();
  expect(block.song).toEqual([]);
  expect(block.notes[0]).toEqual([on(1725, 36)]);
  expect(live.next().notes[0]).toEqual([off(1800, 36)]);
});

it('preserves legacy in-block timing for positive sub-tick gates and rejects negative starts', () => {
  const live = groove(0, clip(hit(36, 2.25, 1.5), hit(37, -0.1, 1), hit(38, 0.2, 0.1)));
  expect(live.next().notes[0]).toEqual([on(5, 38), off(7, 38), on(56, 36), off(93, 36)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('holds a positive sub-sample gate for one frame even across a block boundary', () => {
  const live = groove(0, clip(hit(36, 0.2, 0.001), hit(37, 20.475, 0.001)));
  expect(live.next().notes[0]).toEqual([on(5, 36), off(6, 36), on(511, 37)]);
  expect(live.next().notes[0]).toEqual([off(512, 37)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('owns the exact boundary and the remaining fractional Groove attacks in the next block', () => {
  const live = groove(0, clip(hit(36, 0, 20.48), hit(37, 20.48, 1), hit(38, 20.8, 0.1)));
  expect(live.next().notes[0]).toEqual([on(0, 36)]);
  expect(live.next().notes[0]).toEqual([off(512, 36), on(512, 37), on(520, 38), off(522, 38), off(537, 37)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('retains the fractional release of a held note when its clip is edited to an integer score', () => {
  const source = clip(hit(36, 0, 20.8), hit(37, 20.8, 1));
  const live = groove(0, source);
  expect(live.next().notes[0]).toEqual([on(0, 36)]);
  const track = live.project.tracks[0]!;
  const slots = [{ ...source, notes: [] }, ...track.slots.slice(1)];
  live.project = { ...live.project, tracks: [{ ...track, slots }] };
  expect(live.next().notes[0]).toEqual([off(520, 36)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('plays the last partial timeline repeat across the block edge and cuts it at the region end', () => {
  const source = { ...clip(hit(36, 0.25, 0.125), hit(37, 0.75, 1)), lengthTicks: 20 };
  const region = { ...newRegion(0, 1, 20, 1), clip: source };
  const arrangement = { ...emptyArrangement(1), lanes: [[region]] };
  const live = new Scheduler({ ...song(), arrangement }, 48_000, 512);
  live.play();
  expect(live.next().notes[0]).toEqual([on(506, 36), off(509, 36)]);
  expect(live.next().notes[0]).toEqual([on(518, 37), off(525, 37)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('swings a step at tick 240 to tick 300 while its fractional neighbor stays straight', () => {
  const project = song(clip(hit(36, 240, 0.5), hit(37, 240.25, 0.5)));
  const live = new Scheduler({ ...project, swing: 0.5 }, 48_000, 2048);
  live.launch(0, 0);
  expect(live.next().notes[0]).toEqual([]);
  expect(live.next().notes[0]).toEqual([]);
  expect(live.next().notes[0]).toEqual([on(6006, 37), off(6018, 37)]);
  expect(live.next().notes[0]).toEqual([on(7500, 36), off(7512, 36)]);
});

it('preserves the original fractional quantum of an in-block stop', () => {
  const live = groove(35.25, clip(hit(36, 0, 100)));
  expect(live.next().notes[0]).toEqual([on(0, 36)]);
  live.launch(0, null);
  expect(live.next().notes[0]).toEqual([off(881, 36)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('releases a fractional attack cut on the same frame and keeps no stuck voices', () => {
  const live = groove(35.25, clip(hit(36, 35.245, 1)));
  expect(live.next().notes[0]).toEqual([]);
  live.launch(0, null);
  expect(live.next().notes[0]).toEqual([on(881, 36), off(882, 36)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('does not consume the remaining fraction of a tick on consecutive live edits', () => {
  const live = groove(0, clip(hit(36, 20.8, 0.1)));
  expect(live.next().notes[0]).toEqual([]);
  live.setBpm(20);
  live.setBpm(60);
  expect(live.next().notes[0]).toEqual([on(520, 36), off(522, 36)]);
});

it('leaves a replacement at frame 1024 pending through [512, 1024) and retains its exact origin', () => {
  const live = groove(40.99, clip(hit(36, 0, 100)), clip(hit(37, 0, 2), hit(38, 21, 1)));
  expect(live.next().notes[0]).toEqual([on(0, 36)]);
  live.launch(0, 1);
  expect(live.next().notes[0]).toEqual([]);
  expect(live.trackAt(0, 1024)).toMatchObject({ slot: 0, queued: 1 });
  live.project = { ...live.project, launchQuantum: 0 };
  expect(live.next().notes[0]).toEqual([off(1024, 36), on(1024, 37), off(1074, 37)]);
  expect(live.trackAt(0, 1023)).toMatchObject({ slot: 0, queued: 1 });
  expect(live.trackAt(0, 1024)).toMatchObject({ slot: 1, startTick: 40.99, queued: undefined });
  expect(live.next().notes[0]).toEqual([on(1549, 38), off(1574, 38)]);
});

it.each([1, 49])('keeps the last pre-boundary attack in a %i-note timeline clip at a late origin', count => {
  const tail = Array.from({ length: count - 1 }, (_, i) => hit(37 + i, 100 + i, 1));
  const source = { ...clip(hit(36, 20.48, 0.125), ...tail), lengthTicks: 960 };
  const live = new Scheduler({ ...song(source), arrangement: lane(10_000) }, 48_000, 512);
  live.play(10_000);
  // The legacy song projection (10000 + 20.48) - 10000 falls just below 20.48.
  expect(live.next().notes[0]).toEqual([on(511, 36)]);
  expect(live.next().notes[0]).toEqual([off(515, 36)]);
});

it('keeps the integer tempo edit anchor when a dormant slot has fractional timing', () => {
  const active = clip(hit(36, 0, 21), hit(37, 21, 4));
  const project = song(active, clip(hit(38, 0.2, 0.1)));
  const live = new Scheduler({ ...project, arrangement: lane(0) }, 48_000, 512);
  live.play();
  expect(live.next().notes[0]).toEqual([on(0, 36)]);
  live.setBpm(240);
  const block = live.next();
  expect(block.song).toEqual([{ frame: 512, tick: 20 }]);
  expect(block.notes[0]).toEqual([off(525, 36), on(525, 37), off(575, 37)]);
  expect(live.positionAt(525)).toEqual({ transport: 21, song: 21 });
});

it('finishes a partial tick under the old tempo when a slower edit spans several blocks', () => {
  const source = clip(hit(36, 0, 0.5), hit(37, 0.5, 0.125), hit(38, 0.75, 0.125), hit(39, 1, 0.1));
  const live = new Scheduler({ ...song(source), bpm: 60 }, 48_000, 16);
  live.launch(0, 0);
  expect(live.next().notes[0]).toEqual([on(0, 36)]);
  live.setBpm(30);
  expect(live.next().notes[0]).toEqual([off(25, 36), on(25, 37), off(31, 37)]);
  expect(live.next().notes[0]).toEqual([on(37, 38), off(43, 38)]);
  expect(live.next().notes[0]).toEqual([on(50, 39), off(60, 39)]);
});

it('lets the tempo lane follow the rewound grid without replaying an attack', () => {
  const project = song(clip(hit(36, 10, 4)), clip(hit(37, 1.25, 1)));
  const arrangement = { ...lane(0), tempo: [{ tick: 0, bpm: 60 }] };
  const live = new Scheduler({ ...project, bpm: 60, arrangement }, 48_000, 512);
  live.play();
  expect(live.next().notes[0]).toEqual([on(500, 36)]);
  live.setBpm(240);
  const block = live.next();
  expect(block.song).toEqual([{ frame: 512, tick: 8 }]);
  expect(block.notes[0]).toEqual([off(812, 36)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('keeps integer notes aligned beyond the swing lookback with a dormant fractional slot', () => {
  const project = song(clip(hit(36, 250, 3)), clip(hit(38, 1.25, 1)));
  const live = new Scheduler({ ...project, arrangement: lane(3840) }, 48_000, 512);
  live.play(3840);
  for (let i = 0; i < 12; i++) expect(live.next().notes[0]).toEqual([]);
  expect(live.next().notes[0]).toEqual([on(6250, 36), off(6325, 36)]);
});

it('waits for the initial launch when the frontier moves back before the first pull', () => {
  const live = new Scheduler(song(clip(hit(36, 0, 0.5))), 48_000, 512);
  live.frontier = 512;
  live.launch(0, 0);
  live.frontier = 0;
  expect(live.next().notes[0]).toEqual([]);
  expect(live.next().notes[0]).toEqual([on(512, 36), off(524, 36)]);
  expect(live.next().notes[0]).toEqual([]);
});

it('keeps the release due on the next grid tick through an empty slow block', () => {
  const project = { ...song(clip(hit(36, 0, 6), hit(37, 0, 2))), bpm: 20 };
  for (const jump of [false, true]) {
    const live = new Scheduler(project, 96_000, 256);
    live.launch(0, 0);
    expect(live.next().notes[0]).toEqual([on(0, 36), on(0, 37)]);
    if (jump) {
      live.frontier = 1536;
      expect(live.next().notes[0]).toEqual([off(1536, 37)]);
    } else {
      const span = Array.from({ length: 6 }, () => live.next().notes[0]).flat();
      expect(span).toEqual([off(600, 37)]);
    }
    expect(live.next().notes[0]).toEqual([off(1800, 36)]);
  }
});

it('keeps the tempo anchor when a lane already agrees with a faster live change', () => {
  const project = { ...song(clip(hit(36, 11, 0.5))), bpm: 60, arrangement: lane(0) };
  const live = new Scheduler(project, 48_000, 512);
  live.play();
  expect(live.next().notes[0]).toEqual([]);
  const tempo = [{ tick: 0, bpm: 240 }];
  live.project = { ...project, arrangement: { ...project.arrangement, tempo } };
  live.setBpm(240);
  const block = live.next();
  expect(block.notes[0]).toEqual([on(550, 36), off(556, 36)]);
  expect(block.song).toEqual([{ frame: 512, tick: 8 }]);
  expect(block.bpm).toBe(240);
});

it('lands the song, beat, automation and notes on the same first frame after a fractional seek', () => {
  const points = [{ tick: 0, value: 0 }, { tick: 38_400, value: 1 }, { tick: 39_400, value: 0 }];
  const arrangement = { ...lane(38_400), automation: [{ device: 'kit', param: 'cut', points }] };
  const project = { ...song(clip(hit(36, 0, 1))), launchQuantum: 40.96, arrangement };
  const live = new Scheduler(project, 48_000, 512);
  live.play();
  expect(live.next().notes[0]).toEqual([]);
  live.seek(38_400);
  expect(live.next().notes[0]).toEqual([]);
  const block = live.next();
  expect(block.song).toEqual([{ frame: 1024, tick: 38_400 }]);
  expect(block.beats).toEqual([{ frame: 1024, accent: true }]);
  expect(block.params.get('kit')).toEqual([{ t: 1024, kind: 'param', id: 'cut', value: 1 }]);
  expect(block.notes[0]).toEqual([on(1024, 36), off(1049, 36)]);
});

it('projects both tempo steps inside the blocks where successive fractional seeks land', () => {
  const tempo = [{ tick: 0, bpm: 120 }, { tick: 105, bpm: 90 }, { tick: 210, bpm: 160 }];
  const source = clip(hit(36, 100, 5), hit(37, 105, 5), hit(38, 207, 3), hit(39, 210, 5));
  const project = { ...song(source), launchQuantum: 41.25, arrangement: { ...lane(0), tempo } };
  const live = new Scheduler(project, 48_000, 512);
  live.play();
  expect(live.next().notes[0]).toEqual([]);
  live.seek(100);
  expect(live.next().notes[0]).toEqual([]);
  const first = live.next();
  expect(first.bpm).toBe(90);
  expect(first.notes[0]).toEqual([on(1031, 36), off(1156, 36), on(1156, 37), off(1322, 37)]);
  live.seek(207);
  expect(live.next().notes[0]).toEqual([]);
  const second = live.next();
  expect(second.bpm).toBe(160);
  expect(second.notes[0]).toEqual([on(2364, 38), off(2464, 38), on(2464, 39), off(2557, 39)]);
});

it('wraps within the fractional seek block and immediately uses the loop start tempo', () => {
  const loop = { startTick: 80, endTick: 110, on: true };
  const tempo = [{ tick: 0, bpm: 120 }, { tick: 105, bpm: 90 }];
  const arrangement = { ...lane(0), loop, tempo };
  const project = song(clip(hit(37, 80, 1), hit(36, 109, 3)));
  const live = new Scheduler({ ...project, launchQuantum: 41.25, arrangement }, 48_000, 512);
  live.play();
  expect(live.next().notes[0]).toEqual([]);
  live.seek(109);
  expect(live.next().notes[0]).toEqual([]);
  const block = live.next();
  expect(block.song).toEqual([{ frame: 1025, tick: 41 }, { frame: 1031, tick: 109 }, { frame: 1064, tick: 80 }]);
  expect(block.notes[0]).toEqual([on(1031, 36), off(1064, 36), on(1064, 37), off(1089, 37)]);
});

it('keeps the first two wraps when subtraction would round a boundary down', () => {
  const loop = { startTick: 0, endTick: 240, on: true };
  const arrangement = { ...lane(0), loop };
  const project = song(clip(hit(36, 0, 1)));
  const live = new Scheduler({ ...project, launchQuantum: 40.96, arrangement }, 48_000, 512);
  live.play();
  live.next();
  live.seek(0);
  const notes = Array.from({ length: 28 }, () => live.next().notes[0]).flat();
  expect(notes).toEqual([
    on(1024, 36), off(1049, 36), on(7023, 36), off(7048, 36), on(13024, 36), off(13049, 36),
  ]);
});

it('keeps a Torus timeline running across fractional block edges without false stops or restarts', () => {
  const source: Clip = { ...clip(), torus: {
    mode: 'reset', initial: torusScene(), events: [{ id: 'one', action: 'spawn', tick: 0, body: torusBody() }],
  } };
  const project = song(source, clip(hit(38, 1.25, 1)));
  const track = project.tracks[0]!;
  const tracks = [{ ...track, instrument: { ...track.instrument!, kind: 'torus' } }];
  const live = new Scheduler({ ...project, tracks, arrangement: lane(10_000, 3840) }, 48_000, 512);
  live.play(10_000);
  expect(live.next().notes[0]).toMatchObject([
    { t: 0, kind: 'data', data: { action: 'begin' } },
    { t: 0, kind: 'data', data: { action: 'spawn' } },
  ]);
  for (let i = 0; i < 19; i++) expect(live.next().notes[0]).toEqual([]);
});
