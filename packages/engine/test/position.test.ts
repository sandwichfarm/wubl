// Scheduler.positionAt: where a frame of the current or last run falls (protocol 0.6 reports arrive after the
// block they belong to, possibly after the transport stopped).
import { describe, expect, it } from 'vitest';
import { emptyProject } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';
import { PPQ, TICKS_PER_BAR } from '../src/time.ts';

const SR = 48000;

describe('Scheduler.positionAt', () => {
  it('answers nothing before any run', () => {
    const s = new Scheduler({ ...emptyProject('t'), bpm: 120 }, SR, 512);
    expect(s.positionAt(0)).toBeNull();
  });

  it('gives the song tick of a frame, and still does after a stop', () => {
    const s = new Scheduler({ ...emptyProject('t'), bpm: 120 }, SR, 512);
    s.frontier = 4096;
    s.play(TICKS_PER_BAR);
    for (let i = 0; i < 200; i++) s.next();
    // 120 bpm: a quarter note is 24000 frames.
    const at = s.positionAt(4096 + 24000);
    expect(at).toEqual({ transport: PPQ, song: TICKS_PER_BAR + PPQ });
    s.stop();
    expect(s.positionAt(4096 + 24000)).toEqual(at);
    expect(s.positionAt(100)).toBeNull();
  });

  it('a groove-only run has no song position, only transport ticks', () => {
    const p = emptyProject('t');
    const s = new Scheduler({ ...p, bpm: 120, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, slots: t.slots.map((c, j) => (j === 0 ? { id: 'c', name: 'C', lengthTicks: TICKS_PER_BAR, notes: [] } : c)) } : t)) }, SR, 512);
    s.launch(0, 0);
    s.next();
    expect(s.positionAt(24000)).toEqual({ transport: PPQ, song: null });
  });
});

describe('panic', () => {
  it('a note that starts in the panic block keeps its off (renders panic before their first block)', () => {
    const p = emptyProject('t');
    const notes = [{ tick: 0, dur: PPQ / 2, pitch: 60, vel: 0.8 }, { tick: PPQ, dur: PPQ, pitch: 62, vel: 0.8 }];
    const s = new Scheduler({ ...p, bpm: 120, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, slots: t.slots.map((c, j) => (j === 0 ? { id: 'c', name: 'C', lengthTicks: TICKS_PER_BAR, notes } : c)) } : t)) }, SR, 128);
    s.frontier = 4096;
    s.panic();
    s.launch(0, 0);
    const out: string[] = [];
    for (let b = 0; b < 400; b++) for (const e of s.next().notes[0]!) out.push(`${e.t - 4096}:${e.kind}${'note' in e ? e.note : ''}`);
    expect(out.slice(0, 5)).toEqual(['0:panic', '0:on60', '12000:off60', '24000:on62', '48000:off62']);
  });
});
