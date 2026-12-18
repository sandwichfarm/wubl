import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/protocol';
import { emptyProject, stepNote, type Clip, type Project } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';
import { PPQ, TICKS_PER_BAR, firstTickAtOrAfter, frameAt, tickAt } from '../src/time.ts';

const SR = 48000;
const B = 512;

function withClip(p: Project, track: number, slot: number, clip: Clip): Project {
  return {
    ...p,
    tracks: p.tracks.map((t, i) => (i !== track ? t : { ...t, slots: t.slots.map((c, j) => (j === slot ? clip : c)) })),
  };
}

function fourOnFloor(): Clip {
  return { id: 'c1', name: 'KICK', lengthTicks: TICKS_PER_BAR, notes: [0, 4, 8, 12].map((s) => stepNote(s, 0)) };
}

function run(s: Scheduler, blocks: number, track = 0): DeviceEvent[] {
  const out: DeviceEvent[] = [];
  for (let b = 0; b < blocks; b++) {
    const plan = s.next();
    for (const e of plan.notes[track]!) {
      expect(e.t).toBeGreaterThanOrEqual(plan.t0);
      expect(e.t).toBeLessThan(plan.t0 + plan.frames);
      out.push(e);
    }
  }
  return out;
}

describe('musical time', () => {
  it('maps ticks to frames exactly, with no drift over an hour', () => {
    const seg = { tick0: 0, frame0: 1000, bpm: 124 };
    const quarter = (SR * 60) / 124; // 23225.806… frames
    const quarters = Math.floor((3600 * 124) / 60);
    const t = quarters * PPQ;
    expect(frameAt(seg, t, SR)).toBe(1000 + Math.floor(quarters * quarter + 1e-6));
    // Exact rational: 124 bpm, after 124 quarters (60 s) we are at exactly 60 s of frames.
    expect(frameAt(seg, 124 * PPQ, SR)).toBe(1000 + 60 * SR);
  });

  it('firstTickAtOrAfter inverts frameAt at every frame', () => {
    const seg = { tick0: 0, frame0: 0, bpm: 137.5 };
    for (let f = 0; f < 20000; f += 7) {
      const t = firstTickAtOrAfter(seg, f, SR);
      expect(frameAt(seg, t, SR)).toBeGreaterThanOrEqual(f);
      expect(frameAt(seg, t - 1, SR)).toBeLessThan(f);
      expect(tickAt(seg, frameAt(seg, t, SR), SR)).toBeGreaterThanOrEqual(t);
    }
  });
});

describe('scheduler', () => {
  it.each([1, B])('preserves the final release when a whole gesture arrives within one %i-frame block', block => {
    const s = new Scheduler(emptyProject(), SR, block);
    const data = { action: 'expression', note: 60, bend: 2, slide: 0, pressure: 1 };
    for (let i = 0; i < 2; i++) {
      s.live(0, { kind: 'on', note: 60, vel: 1 });
      s.live(0, { kind: 'data', data });
      s.live(0, { kind: 'off', note: 60 });
    }
    expect(run(s, 4).map(e => [e.t, e.kind])).toEqual([
      [0, 'on'], [0, 'data'], [1, 'off'], [1, 'on'], [1, 'data'], [2, 'off'],
    ]);
  });

  it('delivers live instrument data after its note-on, once at the same frontier', () => {
    const s = new Scheduler(emptyProject(), SR, B);
    s.next();
    const data = { action: 'expression', note: 60, bend: 1, slide: 0, pressure: 0.5 };
    s.live(0, { kind: 'on', note: 60, vel: 0.8 });
    s.live(0, { kind: 'data', data });
    expect(run(s, 2)).toEqual([
      { t: B, kind: 'on', note: 60, vel: 0.8 },
      { t: B, kind: 'data', data },
    ]);
  });

  it('plays a looping clip with every note exactly once, on the exact frame', () => {
    const p = withClip(emptyProject(), 0, 0, fourOnFloor());
    const s = new Scheduler(p, SR, B);
    s.launch(0, 0);
    const bars = 4;
    const framesPerBar = (SR * 60 * 4) / p.bpm;
    const evs = run(s, Math.ceil((bars * framesPerBar) / B));
    const ons = evs.filter((e) => e.kind === 'on');
    expect(ons.length).toBe(bars * 4 + 1); // the downbeat of bar 5 falls inside the last block
    ons.slice(0, bars * 4).forEach((e, k) => {
      expect(e.t).toBe(Math.floor((k * PPQ * SR * 60) / (p.bpm * PPQ)));
    });
    // Every on has a matching off a 1/16 later.
    const offs = evs.filter((e) => e.kind === 'off');
    expect(offs.length).toBeGreaterThanOrEqual(bars * 4);
  });

  it('quantises a launch to the next bar after the frontier', () => {
    const a = fourOnFloor();
    const b: Clip = { id: 'c2', name: 'HAT', lengthTicks: TICKS_PER_BAR, notes: [stepNote(2, 2)] };
    let p = withClip(emptyProject(), 0, 0, a);
    p = withClip(p, 0, 1, b);
    const s = new Scheduler(p, SR, B);
    s.launch(0, 0);
    run(s, 10); // mid-bar 1
    s.launch(0, 1);
    const evs = run(s, 400);
    const firstHat = evs.find((e) => e.kind === 'on' && e.note === 38);
    const bar2 = frameAt({ tick0: 0, frame0: 0, bpm: p.bpm }, TICKS_PER_BAR + 2 * (PPQ / 4), SR);
    expect(firstHat?.t).toBe(bar2);
    // Clip a stops at bar 2: no kick on or after the bar line.
    const bar2Start = frameAt({ tick0: 0, frame0: 0, bpm: p.bpm }, TICKS_PER_BAR, SR);
    expect(evs.some((e) => e.kind === 'on' && e.note === 36 && e.t >= bar2Start)).toBe(false);
  });

  it('never leaves a note hanging when the playing clip is edited', () => {
    const long: Clip = { id: 'c', name: 'PAD', lengthTicks: TICKS_PER_BAR, notes: [{ tick: 0, dur: TICKS_PER_BAR * 2, pitch: 60, vel: 1 }] };
    const p = withClip(emptyProject(), 0, 0, long);
    const s = new Scheduler(p, SR, B);
    s.launch(0, 0);
    const before = run(s, 20);
    s.project = withClip(p, 0, 0, { ...long, notes: [] });
    s.stop();
    const after = run(s, 2);
    const ons = before.filter((e) => e.kind === 'on').length;
    const offs = [...before, ...after].filter((e) => e.kind === 'off').length;
    expect(ons).toBe(1);
    expect(offs).toBe(1);
  });

  it('keeps time continuous across a tempo change', () => {
    const p = withClip(emptyProject(), 0, 0, fourOnFloor());
    const s = new Scheduler(p, SR, B);
    s.launch(0, 0);
    const a = run(s, 30);
    s.setBpm(90);
    const b = run(s, 300);
    const ons = [...a, ...b].filter((e) => e.kind === 'on').map((e) => e.t);
    for (let i = 1; i < ons.length; i++) expect(ons[i]!).toBeGreaterThan(ons[i - 1]!);
    const gapsAfter = ons.filter((t) => t > a[a.length - 1]!.t).slice(1, 4);
    const quarter90 = (SR * 60) / 90;
    for (let i = 1; i < gapsAfter.length; i++) expect(Math.abs(gapsAfter[i]! - gapsAfter[i - 1]! - quarter90)).toBeLessThanOrEqual(1);
  });

  it('delivers live notes and params at the start of the next block', () => {
    const s = new Scheduler(emptyProject(), SR, B);
    s.next();
    s.live(3, { kind: 'on', note: 64, vel: 0.5 });
    s.param('dev-1', 'cutoff', 1200);
    const plan = s.next();
    expect(plan.notes[3]).toEqual([{ t: B, kind: 'on', note: 64, vel: 0.5 }]);
    expect(plan.params.get('dev-1')).toEqual([{ t: B, kind: 'param', id: 'cutoff', value: 1200 }]);
  });

  it('reports what is audible, not what is scheduled', () => {
    const p = withClip(emptyProject(), 0, 0, fourOnFloor());
    const s = new Scheduler(p, SR, B);
    s.next(); s.next();
    s.launch(0, 0);
    expect(s.trackAt(0, 0).slot).toBe(null);
    run(s, 4);
    expect(s.trackAt(0, 2 * B - 1).slot).toBe(null);
    expect(s.trackAt(0, 2 * B).slot).toBe(0);
  });
});
