import { describe, expect, it } from 'vitest';
import { emptyProject, type Note, type Project } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';

const note = (pitch: number, tick = 0, dur = 480): Note => ({ pitch, tick, dur, vel: 0.6 });
const clip = (...notes: Note[]) => ({ id: 'clip', name: 'clip', lengthTicks: 960, notes });
function setup(): Scheduler {
  const project = emptyProject();
  const t = project.tracks[0]!;
  const song: Project = { ...project, bpm: 120, tracks: [
    { ...t, instrument: { id: 'voice', kind: 'poly', params: {} }, slots: [clip(note(60))] },
    project.tracks[1]!,
  ] };
  return new Scheduler(song, 48000, 512);
}
const run = (s: Scheduler, n = 1) => Array.from({ length: n }, () => s.next().notes[0]!).flat();

describe('one-shot note previews', () => {
  it('uses the first render after resume, honors exact frames and ignores patch changes, with record armed', () => {
    const s = setup(), before = structuredClone(s.project);
    s.setRecording(true);
    const p = s.previewNotes(0, clip(note(64, 51, 960), { ...note(60, 2, 4), fx: [{ id: 'p:volume', value: 1 }] }));
    s.frontier = 10240; // a suspended audio clock can skip before the first block arrives
    expect(run(s, 100)).toEqual([
      { kind: 'on', note: 60, t: 10290, vel: 0.6 },
      { kind: 'off', note: 60, t: 10390 },
      { kind: 'on', note: 64, t: 11515, vel: 0.6 },
      { kind: 'off', note: 64, t: 34240 },
    ]);
    expect(p.start).toBe(10240);
    expect(p.frames).toBe(24000);
    expect(s.playing).toBe(false);
    expect(s.recording).toBe(true);
    expect(s.drainTakes()).toEqual({ takes: [], marks: [] });
    expect(s.project).toEqual(before);
  });

  it('releases retriggers once, skips old offs and only cancels its own sounding pitches', () => {
    const s = setup();
    s.live(0, { kind: 'on', note: 60, vel: 1 });
    s.next();
    const p = s.previewNotes(0, clip(note(60), note(64, 0, 7), note(64, 5), note(67, 55)), 60);
    expect(run(s)).toEqual([
      { kind: 'on', note: 64, t: 512, vel: 0.6 },
      { kind: 'off', note: 64, t: 762 },
      { kind: 'on', note: 64, t: 762, vel: 0.6 },
    ]);
    p.stop(); p.stop();
    expect(run(s, 100)).toEqual([{ kind: 'off', note: 64, t: 1024 }]);
  });

  it('gives the song and live keys priority, leaving their note-offs to their owners', () => {
    const s = setup();
    s.launch(0, 0);
    s.next();
    const p = s.previewNotes(0, clip(note(60), note(64)));
    expect(run(s)).toEqual([{ kind: 'on', note: 64, t: 512, vel: 0.6 }]);
    s.live(0, { kind: 'on', note: 64, vel: 1 });
    expect(run(s)).toEqual([{ kind: 'off', note: 64, t: 1024 }, { kind: 'on', note: 64, t: 1024, vel: 1 }]);
    p.stop();
    expect(run(s, 24)).toEqual([{ kind: 'off', note: 60, t: 12000 }]);
    expect(s.playing).toBe(true);
    s.live(0, { kind: 'off', note: 64 });
    expect(run(s)).toEqual([{ kind: 'off', note: 64, t: 13824 }]);
  });

  it('can restart on the same pitch, and panic prevents any later notes', () => {
    const s = setup();
    const first = s.previewNotes(0, clip(note(62)));
    s.next();
    s.previewNotes(0, clip(note(62), note(65, 120)));
    first.stop();
    expect(first.cancelled).toBe(true);
    expect(run(s)).toEqual([{ kind: 'off', note: 62, t: 512 }, { kind: 'on', note: 62, t: 512, vel: 0.6 }]);
    s.panic();
    expect(run(s, 50)).toEqual([{ kind: 'panic', t: 1024 }]);
  });

  it('restarts without turning a held Push pad into a one-sample tap or dropping its expression', () => {
    const s = setup();
    const data = { action: 'expression', note: 60, bend: 2, pressure: 0.6, slide: 0 };
    s.previewNotes(0, clip(note(60)));
    s.next();
    s.live(0, { kind: 'on', note: 60, vel: 1 });
    s.live(0, { kind: 'data', data });
    const p = s.previewNotes(0, clip(note(60), note(64)));
    expect(run(s)).toEqual([
      { kind: 'off', note: 60, t: 512 },
      { kind: 'on', note: 60, t: 512, vel: 1 },
      { kind: 'data', t: 512, data },
      { kind: 'on', note: 64, t: 512, vel: 0.6 },
    ]);
    p.stop();
    expect(run(s)).toEqual([{ kind: 'off', note: 64, t: 1024 }]);
    s.live(0, { kind: 'off', note: 60 });
    expect(run(s)).toEqual([{ kind: 'off', note: 60, t: 1536 }]);
  });

  it('preserves a whole sampler-pad tap inside a preview block and ignores a nonexistent slice', () => {
    const s = setup(), t = s.project.tracks[0]!;
    const audio = { sample: 'sha256:' + 'a'.repeat(64), start: 5, frames: 80, slices: [0, 40], gain: 0, bpm: 120 };
    s.project = { ...s.project, tracks: [{ ...t, slots: [{ ...clip(), audio }] }] };
    s.live(0, { kind: 'on', note: 37, vel: 1 }, 0);
    s.live(0, { kind: 'off', note: 37 });
    s.live(0, { kind: 'on', note: 40, vel: 1 }, 0);
    s.previewNotes(0, clip(note(37), note(40)));
    expect(run(s)).toEqual([
      expect.objectContaining({ kind: 'zone', note: 37, start: 45, frames: 40, t: 0 }),
      { kind: 'on', note: 37, vel: 1, t: 0 },
      { kind: 'on', note: 40, vel: 0.6, t: 0 },
      { kind: 'off', note: 37, t: 1 },
    ]);
  });

  it('does not send stale preview events to a replacement instrument', () => {
    const s = setup();
    const p = s.previewNotes(0, clip(note(60), note(64, 120)));
    s.next();
    s.project = { ...s.project, tracks: [{ ...s.project.tracks[0]!, instrument: { kind: 'poly', id: 'other', params: {} } }] };
    expect(run(s, 50)).toEqual([]);
    expect(p.cancelled).toBe(true);
  });

  it('drops missed starts and still releases notes when the audio clock skips', () => {
    const s = setup();
    s.previewNotes(0, clip(note(60, 0, 96), note(66, 120), note(70, 241)));
    s.next();
    s.frontier = 6000;
    expect(run(s)).toEqual([{ kind: 'off', note: 60, t: 6000 }, { kind: 'on', note: 70, t: 6025, vel: 0.6 }]);
  });

  it('uses the local keymap with its own round-robin positions', () => {
    const s = setup(), t = s.project.tracks[0]!;
    const zones = ['a', 'b'].map(sample => ({ sample, frames: 48000, root: 60, lo: 0, hi: 127 }));
    s.project = { ...s.project, tracks: [{ ...t, instrument: { ...t.instrument!, keymap: { zones } } }] };
    s.next();
    s.previewNotes(0, clip(note(60, 0, 1)));
    expect(run(s)[0]).toMatchObject({ kind: 'zone', note: 60, sample: 'a' });
    s.live(0, { kind: 'on', note: 60, vel: 1 });
    expect(run(s)[0]).toMatchObject({ kind: 'zone', note: 60, sample: 'a' });
  });

  it('rejects empty or excessive input before scheduling anything', () => {
    const s = setup();
    expect(() => s.previewNotes(0, clip(note(128), note(NaN)))).toThrow('no playable notes');
    expect(() => s.previewNotes(0, clip(note(64)), Infinity)).toThrow('out of range');
    expect(() => s.previewNotes(0, clip(...Array(4097).fill(note(60))))).toThrow('out of range');
    expect(() => s.previewNotes(0, clip(...Array(300).fill(note(60))))).toThrow('Too many');
    expect(run(s)).toEqual([]);
  });
});

describe('direct key ownership', () => {
  it('keeps a key delivered directly to DSP out of previews without queuing an attack', () => {
    const s = setup();
    s.liveKeyDelivered(0, { kind: 'on', note: 60, vel: 1 });
    s.previewNotes(0, clip(note(60, 0, 30), note(64, 0, 30)));
    expect(run(s, 2)).toEqual([
      { kind: 'on', note: 64, t: 0, vel: 0.6 },
      { kind: 'off', note: 64, t: 750 },
    ]);
  });

  it('allows a preview after a direct release of a key first played through the scheduler', () => {
    const s = setup();
    s.live(0, { kind: 'on', note: 60, vel: 1 });
    expect(run(s)).toEqual([{ kind: 'on', note: 60, t: 0, vel: 1 }]);
    s.liveKeyDelivered(0, { kind: 'off', note: 60 });
    s.previewNotes(0, clip(note(60, 0, 30)));
    expect(run(s, 2)).toEqual([
      { kind: 'on', note: 60, t: 512, vel: 0.6 },
      { kind: 'off', note: 60, t: 1262 },
    ]);
  });

  it.each([false, true])('relinquishes a preview pitch taken by a direct key (stop: %s)', stop => {
    const s = setup();
    const preview = s.previewNotes(0, clip(note(60, 0, 30), note(64, 0, 30)));
    expect(run(s)).toEqual([
      { kind: 'on', note: 60, t: 0, vel: 0.6 },
      { kind: 'on', note: 64, t: 0, vel: 0.6 },
    ]);
    s.liveKeyDelivered(0, { kind: 'on', note: 60, vel: 1 });
    if (stop) preview.stop();
    expect(run(s, 2)).toEqual([{ kind: 'off', note: 64, t: stop ? 512 : 750 }]);
  });
});
