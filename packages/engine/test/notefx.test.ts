import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/protocol';
import { checkProject, emptyProject, normalizeProject, recordNote, type Clip, type Note, type Project } from '../src/project.ts';
import { Scheduler, mergeEvents } from '../src/scheduler.ts';
import { clickFrames, clickSample } from '../src/mix.ts';
import { PPQ, TICKS_PER_BAR, TICKS_PER_STEP, frameAt } from '../src/time.ts';

const SR = 48000;
const B = 512;
const S = TICKS_PER_STEP;

function project(notes: Note[], lengthTicks = TICKS_PER_BAR): Project {
  const p = emptyProject();
  const clip: Clip = { id: 'c', name: 'C', lengthTicks, notes };
  return {
    ...p,
    tracks: p.tracks.map((t, i) => (i !== 0 ? t : { ...t, instrument: { id: 'inst', kind: 'acid', params: { cutoff: 420 } }, slots: t.slots.map((c, j) => (j === 0 ? clip : c)) })),
  };
}

function sched(p: Project): Scheduler {
  const s = new Scheduler(p, SR, B);
  s.baseParam = (dev, id) => (dev === 'inst' ? (id === 'cutoff' ? 420 : id === 'reso' ? 0.7 : undefined) : undefined);
  s.launch(0, 0);
  return s;
}

function collect(s: Scheduler, blocks: number): DeviceEvent[] {
  const out: DeviceEvent[] = [];
  for (let b = 0; b < blocks; b++) {
    const plan = s.next();
    for (const e of plan.notes[0]!) {
      expect(e.t).toBeGreaterThanOrEqual(plan.t0);
      expect(e.t).toBeLessThan(plan.t0 + plan.frames);
      out.push(e);
    }
  }
  return out;
}

const seg = (bpm: number) => ({ tick0: 0, frame0: 0, bpm });
const frameOf = (tick: number) => frameAt(seg(124), tick, SR);

describe('p-locks and note fx', () => {
  it('emits a lock at the note-on frame and restores the base value at its note-off frame', () => {
    const s = sched(project([{ tick: 4 * S, dur: 2 * S, pitch: 45, vel: 0.8, fx: [{ id: 'p:cutoff', value: 2000 }] }]));
    const evs = collect(s, 120);
    const on = frameOf(4 * S);
    const off = frameOf(6 * S);
    const params = evs.filter((e) => e.kind === 'param');
    expect(params).toEqual([
      { t: on, kind: 'param', id: 'cutoff', value: 2000 },
      { t: off, kind: 'param', id: 'cutoff', value: 420 },
    ]);
    // Lock before the note-on at the same frame; restore after the note-off.
    const atOn = evs.filter((e) => e.t === on).map((e) => e.kind);
    expect(atOn).toEqual(['param', 'on']);
    const atOff = evs.filter((e) => e.t === off).map((e) => e.kind);
    expect(atOff).toEqual(['off', 'param']);
  });

  it('orders param, then fx, then on at the same frame; fx carry the note', () => {
    const s = sched(project([{ tick: 0, dur: S, pitch: 50, vel: 1, fx: [{ id: 'slide', value: 1 }, { id: 'p:reso', value: 0.2 }, { id: 'accent', value: 0.5 }] }]));
    const first = s.next().notes[0]!;
    expect(first.filter((e) => e.t === 0)).toEqual([
      { t: 0, kind: 'param', id: 'reso', value: 0.2 },
      { t: 0, kind: 'fx', note: 50, id: 'slide', value: 1 },
      { t: 0, kind: 'fx', note: 50, id: 'accent', value: 0.5 },
      { t: 0, kind: 'on', note: 50, vel: 1 },
    ]);
  });

  it('skips a lock on a param the resolver does not know', () => {
    const s = sched(project([{ tick: 0, dur: S, pitch: 50, vel: 1, fx: [{ id: 'p:nope', value: 3 }] }]));
    expect(collect(s, 30).filter((e) => e.kind === 'param')).toEqual([]);
  });

  it('back-to-back locked steps: the next lock survives the previous release', () => {
    const s = sched(project([
      { tick: 0, dur: S, pitch: 45, vel: 0.8, fx: [{ id: 'p:cutoff', value: 1000 }] },
      { tick: S, dur: S, pitch: 47, vel: 0.8, fx: [{ id: 'p:cutoff', value: 3000 }] },
    ]));
    const params = collect(s, 30).filter((e) => e.kind === 'param');
    expect(params).toEqual([
      { t: 0, kind: 'param', id: 'cutoff', value: 1000 },
      { t: frameOf(S), kind: 'param', id: 'cutoff', value: 3000 },
      { t: frameOf(2 * S), kind: 'param', id: 'cutoff', value: 420 },
    ]);
  });

  it('overlapping locks: last writer wins, base restored when the last ends', () => {
    const s = sched(project([
      { tick: 0, dur: 8 * S, pitch: 45, vel: 0.8, fx: [{ id: 'p:cutoff', value: 1000 }] },
      { tick: 2 * S, dur: 2 * S, pitch: 52, vel: 0.8, fx: [{ id: 'p:cutoff', value: 3000 }] },
    ]));
    const params = collect(s, 120).filter((e) => e.kind === 'param');
    expect(params).toEqual([
      { t: 0, kind: 'param', id: 'cutoff', value: 1000 },
      { t: frameOf(2 * S), kind: 'param', id: 'cutoff', value: 3000 },
      { t: frameOf(8 * S), kind: 'param', id: 'cutoff', value: 420 },
    ]);
  });

  it('two locked notes released in the same block restore once, at the later off', () => {
    // Tiny gap: both offs land in one 512-frame block.
    const s = sched(project([
      { tick: 0, dur: S, pitch: 45, vel: 0.8, fx: [{ id: 'p:cutoff', value: 1000 }] },
      { tick: 0, dur: S + 2, pitch: 52, vel: 0.8, fx: [{ id: 'p:cutoff', value: 3000 }] },
    ]));
    const params = collect(s, 30).filter((e) => e.kind === 'param');
    expect(params.filter((e) => e.t > 0)).toEqual([{ t: frameOf(S + 2), kind: 'param', id: 'cutoff', value: 420 }]);
  });

  it('restores on stop and on panic', () => {
    const s = sched(project([{ tick: 0, dur: 16 * S, pitch: 45, vel: 0.8, fx: [{ id: 'p:cutoff', value: 1000 }] }]));
    s.next(); s.next();
    s.stop();
    const evs = s.next().notes[0]!;
    expect(evs).toEqual([{ t: 2 * B, kind: 'off', note: 45 }, { t: 2 * B, kind: 'param', id: 'cutoff', value: 420 }]);

    const q = sched(project([{ tick: 0, dur: 16 * S, pitch: 45, vel: 0.8, fx: [{ id: 'p:cutoff', value: 1000 }] }]));
    q.next();
    q.panic();
    expect(q.next().notes[0]!).toEqual([{ t: B, kind: 'panic' }, { t: B, kind: 'param', id: 'cutoff', value: 420 }]);
  });

  it('never modifies the project params', () => {
    const p = project([{ tick: 0, dur: S, pitch: 45, vel: 0.8, fx: [{ id: 'p:cutoff', value: 1000 }] }]);
    const before = JSON.stringify(p);
    collect(sched(p), 40);
    expect(JSON.stringify(p)).toBe(before);
  });

  it('is deterministic: two runs give identical event streams', () => {
    const notes: Note[] = Array.from({ length: 16 }, (_, k) => ({ tick: k * S, dur: (k % 3 + 1) * S, pitch: 40 + (k % 5), vel: 0.7, fx: k % 2 ? [{ id: 'p:cutoff', value: 100 * k }, { id: 'slide', value: 1 }] : [] }));
    const a = JSON.stringify(collect(sched(project(notes)), 400));
    const b = JSON.stringify(collect(sched(project(notes)), 400));
    expect(a).toBe(b);
  });

  it('mergeEvents keeps lock → fx → on order when user params are merged in', () => {
    const notes: DeviceEvent[] = [{ t: 5, kind: 'fx', note: 1, id: 'x', value: 1 }, { t: 5, kind: 'on', note: 1, vel: 1 }];
    const merged = mergeEvents(notes, [{ t: 5, kind: 'param', id: 'cutoff', value: 9 }, { t: 2, kind: 'param', id: 'reso', value: 0 }]);
    expect(merged.map((e) => `${e.t}${e.kind}`)).toEqual(['2param', '5param', '5fx', '5on']);
  });
});

describe('metronome beats', () => {
  it('lists every quarter note once with bar accents, on the exact frame', () => {
    const s = sched(project([]));
    const beats: { frame: number; accent: boolean }[] = [];
    for (let b = 0; b < 400; b++) {
      const plan = s.next();
      for (const x of plan.beats) { expect(x.frame).toBeGreaterThanOrEqual(plan.t0); expect(x.frame).toBeLessThan(plan.t0 + B); }
      beats.push(...plan.beats);
    }
    expect(beats.length).toBeGreaterThan(8);
    beats.forEach((x, k) => {
      expect(x.frame).toBe(frameOf(k * PPQ));
      expect(x.accent).toBe(k % 4 === 0);
    });
  });

  it('has no beats while stopped; the click is short and deterministic', () => {
    const s = new Scheduler(emptyProject(), SR, B);
    expect(s.next().beats).toEqual([]);
    expect(clickFrames(SR)).toBe(1200);
    expect(clickSample(0, true, SR)).toBe(clickSample(0, true, SR));
    let peak = 0;
    for (let i = 0; i < clickFrames(SR); i++) peak = Math.max(peak, Math.abs(clickSample(i, true, SR)));
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThanOrEqual(1);
  });
});

describe('recordNote', () => {
  const clip = (): Clip => ({ id: 'c', name: 'C', lengthTicks: TICKS_PER_BAR, notes: [] });

  it('quantises start and duration to the grid', () => {
    const c = recordNote(clip(), { startTick: 2 * S + 50, endTick: 3 * S + 140, pitch: 60, vel: 0.9 }, S);
    expect(c.notes).toEqual([{ tick: 2 * S, dur: S, pitch: 60, vel: 0.9 }]);
  });

  it('wraps a start beyond the clip length, and a start that rounds to L wraps to 0', () => {
    const L = TICKS_PER_BAR;
    expect(recordNote(clip(), { startTick: L + 3 * S, endTick: L + 4 * S, pitch: 60, vel: 1 }, S).notes[0]!.tick).toBe(3 * S);
    expect(recordNote(clip(), { startTick: L - 10, endTick: L + S, pitch: 60, vel: 1 }, S).notes[0]!.tick).toBe(0);
    expect(recordNote(clip(), { startTick: -S, endTick: 0, pitch: 60, vel: 1 }, S).notes[0]!.tick).toBe(L - S);
  });

  it('keeps at least one grid step and at most the clip length', () => {
    expect(recordNote(clip(), { startTick: 0, endTick: 3, pitch: 60, vel: 1 }, S).notes[0]!.dur).toBe(S);
    expect(recordNote(clip(), { startTick: 0, endTick: 9 * TICKS_PER_BAR, pitch: 60, vel: 1 }, S).notes[0]!.dur).toBe(TICKS_PER_BAR);
  });

  it('replaces a note with the same pitch and tick, keeps others, stays pure', () => {
    const c0 = { ...clip(), notes: [{ tick: 0, dur: S, pitch: 60, vel: 0.2 }, { tick: 0, dur: S, pitch: 64, vel: 0.2 }] };
    const c1 = recordNote(c0, { startTick: 10, endTick: 2 * S, pitch: 60, vel: 0.9 }, S);
    expect(c1.notes).toEqual([{ tick: 0, dur: 2 * S, pitch: 60, vel: 0.9 }, { tick: 0, dur: S, pitch: 64, vel: 0.2 }]);
    expect(c0.notes[0]!.vel).toBe(0.2);
  });
});

describe('project format', () => {
  it('accepts the new optional fields and normalises old files', () => {
    const p = project([{ tick: 0, dur: S, pitch: 45, vel: 0.8, fx: [{ id: 'p:cutoff', value: 1000 }] }]);
    const withNew: Project = { ...p, masterVolume: -3, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, editor: 'tracker', editorLocked: true, effects: [{ id: 'fx', kind: 'fx-delay', params: {}, bypass: true }] } : t)) };
    const round = checkProject(JSON.parse(JSON.stringify(withNew)));
    expect(typeof round).not.toBe('string');
    const n = normalizeProject(round as Project);
    expect(n.masterVolume).toBe(-3);
    expect(n.tracks[0]!.editor).toBe('tracker');
    expect(n.tracks[0]!.effects[0]!.bypass).toBe(true);
    expect(n.tracks[0]!.slots[0]!.notes[0]!.fx).toEqual([{ id: 'p:cutoff', value: 1000 }]);

    // An old (0.1-era) file: no masterVolume, no editor; a silent track saved as null.
    const old = JSON.parse(JSON.stringify(emptyProject()));
    delete old.masterVolume;
    old.tracks[1].volume = null;
    const o = normalizeProject(checkProject(old) as Project);
    expect(o.masterVolume).toBe(0);
    expect(o.tracks[0]!.editor).toBeUndefined();
    expect(o.tracks[1]!.volume).toBe(-70);

    expect(checkProject({ ...withNew, tracks: withNew.tracks.map((t) => ({ ...t, editor: 'piano' })) })).toBe('bad editor');
  });
});
