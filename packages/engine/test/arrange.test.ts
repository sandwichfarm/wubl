import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/protocol';
import { checkArrangement, emptyArrangement, newRegion, normalizeArrangement, type Arrangement, type AutoLane } from '../src/arrangement.ts';
import { checkProject, emptyProject, normalizeProject, type Clip, type Note, type Project, type SceneFollow } from '../src/project.ts';
import { Scheduler, type BlockPlan } from '../src/scheduler.ts';
import { compileTempo, nextTempoStep, songFrame, tempoAt, type TempoPoint } from '../src/tempo.ts';
import { PPQ, TICKS_PER_BAR, TICKS_PER_STEP, frameAt } from '../src/time.ts';

const SR = 48000;
const B = 512;
const BAR = TICKS_PER_BAR;
const BPM = 120;

const note = (tick: number, pitch: number, dur = 120): Note => ({ tick, dur, pitch, vel: 0.8 });
/** A note on every beat, pitch = base + beat index, so position is visible. */
const beats = (bars: number, base = 60, name = 'B'): Clip =>
  ({ id: `c-${name}`, name, lengthTicks: bars * BAR, notes: Array.from({ length: bars * 4 }, (_, i) => note(i * PPQ, base + i)) });

/** Track 0 holds `slots` and (optionally) a region of slot 0 over `regionBars` bars; instrument id `inst`. */
function project(opts: { slots?: Record<number, Clip>; regionBars?: number; arr?: Partial<Arrangement>; follow?: Record<number, SceneFollow> } = {}): Project {
  const p = emptyProject();
  const base = emptyArrangement();
  const lane = opts.regionBars ? [newRegion(0, 0, opts.regionBars * BAR)] : [];
  return {
    ...p,
    bpm: BPM,
    tracks: p.tracks.map((t, i) => (i !== 0 ? t : {
      ...t,
      instrument: { id: 'inst', kind: 'poly', params: { cut: 0.25 } },
      slots: t.slots.map((c, j) => opts.slots?.[j] ?? c),
    })),
    scenes: p.scenes.map((s, i) => (opts.follow?.[i] ? { ...s, follow: opts.follow[i]! } : s)),
    arrangement: { ...base, ...opts.arr, lanes: base.lanes.map((l, i) => (i === 0 ? lane : l)) },
  };
}

/** Run `blocks` blocks; return every plan. */
function plans(s: Scheduler, blocks: number): BlockPlan[] {
  const out: BlockPlan[] = [];
  for (let b = 0; b < blocks; b++) out.push(s.next());
  return out;
}
const track0 = (ps: BlockPlan[]) => ps.flatMap((p) => p.notes[0]!);
const ons = (ev: DeviceEvent[]) => ev.filter((e) => e.kind === 'on').map((e) => [e.t, (e as { note: number }).note]);
const params = (ps: BlockPlan[], dev = 'inst') => ps.flatMap((p) => p.params.get(dev) ?? []) as (DeviceEvent & { id: string; value: number })[];
const at = (tick: number, bpm = BPM) => frameAt({ tick0: 0, frame0: 0, bpm }, tick, SR);
const blocksFor = (bars: number, bpm = 60) => Math.ceil(at(bars * BAR, bpm) / B);

describe('tempo map', () => {
  it('compiles jumps and ramps stepped every 1/16, a later point cutting a ramp short', () => {
    expect(compileTempo([{ tick: BAR, bpm: 90 }], 120)).toEqual([{ tick: BAR, bpm: 90 }]);
    // 120 → 140 over one beat: 4 steps of 5 bpm, the last at the target.
    const ramp = compileTempo([{ tick: BAR, bpm: 140, ramp: PPQ }], 120);
    expect(ramp).toEqual([0, 1, 2, 3].map((k) => ({ tick: BAR + k * TICKS_PER_STEP, bpm: 125 + 5 * k })));
    // A ramp from the tempo in effect before it (here a jump to 100), cut by the next point.
    const cut = compileTempo([{ tick: 0, bpm: 100 }, { tick: BAR, bpm: 200, ramp: BAR }, { tick: BAR + 2 * TICKS_PER_STEP, bpm: 50 }], 120);
    expect(cut).toEqual([{ tick: 0, bpm: 100 }, { tick: BAR, bpm: 106.25 }, { tick: BAR + 240, bpm: 112.5 }, { tick: BAR + 480, bpm: 50 }]);
    expect(compileTempo([{ tick: 0, bpm: 999 }], 120)[0]!.bpm).toBe(300);
    expect(tempoAt(cut, 120, BAR - 1)).toBe(100);
    expect(tempoAt(cut, 120, BAR + 300)).toBe(112.5);
    expect(tempoAt([], 120, 5)).toBe(120);
    expect(nextTempoStep(cut, BAR)).toBe(BAR + 240);
    expect(nextTempoStep(cut, BAR + 480)).toBe(Infinity);
    // songFrame: constant tempo is frameAt; a jump adds the slower bar.
    expect(songFrame([], 120, 4 * BAR, SR, 100)).toBe(100 + at(4 * BAR));
    expect(songFrame([{ tick: BAR, bpm: 60 }], 120, 2 * BAR, SR, 0)).toBe(at(BAR) + at(BAR, 60));
  });
});

describe('tempo in the scheduler', () => {
  const tempoRun = (tempo: TempoPoint[], bars: number) => {
    const p = project({ slots: { 0: beats(bars) }, regionBars: bars, arr: { tempo } });
    const s = new Scheduler(p, SR, B);
    s.play(0);
    const ps = plans(s, blocksFor(bars, 60));
    return { s, ps, steps: compileTempo(tempo, BPM) };
  };

  it('a tempo jump lands at the exact frame, and every note after it where songFrame says', () => {
    const { ps, steps } = tempoRun([{ tick: 5 * PPQ, bpm: 60 }], 4); // mid-block: 120000 frames
    const got = ons(track0(ps));
    expect(got).toEqual(Array.from({ length: 16 }, (_, i) => [songFrame(steps, BPM, i * PPQ, SR, 0), 60 + i]));
    // Beats follow the map too, and the block reports the new tempo.
    const bt = ps.flatMap((p) => p.beats.map((b) => b.frame));
    expect(bt.slice(0, 16)).toEqual(Array.from({ length: 16 }, (_, i) => songFrame(steps, BPM, i * PPQ, SR, 0)));
    expect(ps.at(-1)!.bpm).toBe(60);
  });

  it('a ramp steps every 1/16 to its target; notes follow the steps', () => {
    const { s, ps, steps } = tempoRun([{ tick: BAR, bpm: 180, ramp: BAR }], 4);
    expect(steps.length).toBe(16);
    expect(steps.at(-1)).toEqual({ tick: 2 * BAR - TICKS_PER_STEP, bpm: 180 });
    expect(ons(track0(ps))).toEqual(Array.from({ length: 16 }, (_, i) => [songFrame(steps, BPM, i * PPQ, SR, 0), 60 + i]));
    expect(s.bpm).toBe(180);
    // The audible tick query sees the switched segments.
    expect(s.tickAtFrame(songFrame(steps, BPM, BAR + 7 * TICKS_PER_STEP, SR, 0))).toBe(BAR + 7 * TICKS_PER_STEP);
  });

  it('a loop wrap returns to the tempo in effect at the loop start', () => {
    const tempo = [{ tick: BAR, bpm: 60 }];
    const p = project({ slots: { 0: beats(2) }, regionBars: 2, arr: { tempo, loop: { startTick: 0, endTick: 2 * BAR, on: true } } });
    const s = new Scheduler(p, SR, B);
    s.play(0);
    const steps = compileTempo(tempo, BPM);
    const pass = songFrame(steps, BPM, 2 * BAR, SR, 0);
    const got = ons(track0(plans(s, Math.ceil((2 * pass) / B))));
    const one = Array.from({ length: 8 }, (_, i) => songFrame(steps, BPM, i * PPQ, SR, 0));
    expect(got.slice(0, 16)).toEqual([...one, ...one.map((f) => f + pass)].map((f, i) => [f, 60 + (i % 8)]));
  });

  it('no tempo points: plans are identical to a constant-tempo run (also a point at the project tempo)', () => {
    const snap = (arr: Partial<Arrangement>) => {
      const s = new Scheduler(project({ slots: { 0: beats(2) }, regionBars: 4, arr: { ...arr, loop: { startTick: 0, endTick: 3 * BAR, on: true } } }), SR, B);
      s.play(0);
      return JSON.stringify(plans(s, 900).map((p) => [p.t0, p.bpm, p.notes, p.beats]));
    };
    const plain = snap({});
    expect(snap({ tempo: [], automation: [] })).toBe(plain);
    expect(snap({ tempo: [{ tick: 0, bpm: BPM }] })).toBe(plain);
  });

  it('the tempo map only applies while the timeline plays: a launched clip plays at the project tempo', () => {
    const p = project({ slots: { 0: beats(2) }, arr: { tempo: [{ tick: 0, bpm: 60 }] } });
    const q = new Scheduler(p, SR, B);
    q.launchScene(0); // every track follows the scene: nothing left on the timeline
    expect(ons(track0(plans(q, blocksFor(2, BPM))))).toEqual(Array.from({ length: 8 }, (_, i) => [at(i * PPQ), 60 + i]));
  });

  it('export length: songFrame of the song end matches the scheduler', () => {
    const tempo = [{ tick: BAR, bpm: 90, ramp: 2 * BAR }, { tick: 5 * BAR, bpm: 150 }];
    const { s, steps } = tempoRun(tempo, 8);
    const end = songFrame(steps, BPM, 6 * BAR, SR, 0);
    expect(s.tickAtFrame(end)).toBe(6 * BAR);
    expect(s.tickAtFrame(end - 1)).toBe(6 * BAR - 1);
  });
});

describe('automation', () => {
  const lane: AutoLane = { device: 'inst', param: 'cut', points: [{ tick: 0, value: 0 }, { tick: BAR, value: 1 }] };

  it('sends values at point frames and ramps in between, only changes, merged into plan.params sorted', () => {
    const s = new Scheduler(project({ slots: { 0: beats(1) }, regionBars: 4, arr: { automation: [lane] } }), SR, B);
    s.play(0);
    s.param('inst', 'res', 0.5);
    const ps = plans(s, blocksFor(2, BPM));
    const ev = params(ps);
    expect(ev[0]).toEqual({ t: 0, kind: 'param', id: 'res', value: 0.5 });
    const cut = ev.filter((e) => e.id === 'cut');
    // Every 1/64 (and each block start) from 0 to the bar, rising; then held: nothing after the last point.
    for (let k = 0; k <= 64; k++) expect(cut.find((e) => e.t === at(k * 60))?.value).toBeCloseTo(k / 64, 12);
    for (let k = 1; k < cut.length; k++) expect(cut[k]!.value).toBeGreaterThan(cut[k - 1]!.value);
    expect(cut.at(-1)).toEqual({ t: at(BAR), kind: 'param', id: 'cut', value: 1 });
    for (const p of ps) {
      const l = p.params.get('inst') ?? [];
      for (let k = 1; k < l.length; k++) expect(l[k]!.t).toBeGreaterThanOrEqual(l[k - 1]!.t);
      for (const e of l) { expect(e.t).toBeGreaterThanOrEqual(p.t0); expect(e.t).toBeLessThan(p.t0 + p.frames); }
    }
  });

  it('point ticks are sampled exactly, and effects get their own lists', () => {
    const p0 = project({ regionBars: 2, arr: { automation: [{ device: 'fx1', param: 'mix', points: [{ tick: 100, value: 2 }, { tick: 101, value: 4 }] }] } });
    const p = { ...p0, tracks: p0.tracks.map((t, i) => (i === 0 ? { ...t, effects: [{ id: 'fx1', kind: 'delay', params: {} }] } : t)) };
    const s = new Scheduler(p, SR, B);
    s.play(0);
    const ev = params(plans(s, 20), 'fx1');
    expect(ev.map((e) => [e.t, e.value])).toEqual([[0, 2], [at(101), 4]]);
  });

  it('only on the timeline: a launched clip silences the lane', () => {
    const s = new Scheduler(project({ slots: { 0: beats(1) }, regionBars: 4, arr: { automation: [lane] } }), SR, B);
    s.launch(0, 0);
    expect(params(plans(s, 40))).toEqual([]);
  });

  it('stop restores the base value; a p-lock released mid-lane restores the automation value', () => {
    const lock: Note = { ...note(0, 70, 240), fx: [{ id: 'p:cut', value: 9 }] };
    const c: Clip = { id: 'c-l', name: 'L', lengthTicks: BAR, notes: [lock] };
    const s = new Scheduler(project({ slots: { 0: c }, regionBars: 4, arr: { automation: [{ device: 'inst', param: 'cut', points: [{ tick: 0, value: 0.75 }] }] } }), SR, B);
    s.baseParam = (d, id) => (d === 'inst' && id === 'cut' ? 0.25 : undefined);
    s.play(0);
    const ps = plans(s, 20);
    const notes = track0(ps).filter((e) => e.kind === 'param');
    // The lock at the note-on, then back to the automation's 0.75 (not the knob's 0.25) at its off.
    expect(notes.map((e) => (e as { value: number }).value)).toEqual([9, 0.75]);
    s.stop();
    expect(s.next().params.get('inst')).toEqual([{ t: 20 * B, kind: 'param', id: 'cut', value: 0.25 }]);
  });
});

describe('scene follow actions', () => {
  const two = { 0: beats(1, 60, 'A'), 1: beats(1, 80, 'B'), 3: beats(1, 100, 'D') };

  it('NEXT after N bars launches the next non-empty scene exactly on the bar, wrapping', () => {
    const s = new Scheduler(project({ slots: two, follow: { 0: { bars: 2, action: 'next' }, 1: { bars: 1, action: 'next' }, 3: { bars: 1, action: 'next' } } }), SR, B);
    s.launchScene(0);
    const got = ons(track0(plans(s, blocksFor(6, BPM))));
    const firstOf = (pitch: number) => got.find((e) => e[1] === pitch)?.[0];
    expect(firstOf(80)).toBe(at(2 * BAR)); // A for 2 bars, then B
    expect(firstOf(100)).toBe(at(3 * BAR)); // row 2 is empty: skipped
    expect(got.filter((e) => e[1] === 60).map((e) => e[0])).toContain(at(4 * BAR)); // wraps to A
    expect(got.filter((e) => e[0] >= at(2 * BAR) && e[0] < at(3 * BAR)).every((e) => e[1]! >= 80 && e[1]! < 84)).toBe(true);
  });

  it('PREV, FIRST and AGAIN', () => {
    const run = (row: number, f: SceneFollow) => {
      const s = new Scheduler(project({ slots: two, follow: { [row]: f } }), SR, B);
      s.launchScene(row);
      return ons(track0(plans(s, blocksFor(2, BPM)))).filter((e) => e[0] === at(BAR)).map((e) => e[1]);
    };
    expect(run(0, { bars: 1, action: 'prev' })).toEqual([100]);
    expect(run(3, { bars: 1, action: 'first' })).toEqual([60]);
    expect(run(1, { bars: 1, action: 'again' })).toEqual([80]);
  });

  it('ANY with a chance is deterministic across runs, and changes scene', () => {
    const follow = { bars: 1, action: 'any', chance: 0.5 } as const;
    const run = () => {
      const s = new Scheduler(project({ slots: two, follow: { 0: follow, 1: follow, 3: follow } }), SR, B);
      s.launchScene(0);
      return JSON.stringify(plans(s, blocksFor(24, BPM)).map((p) => p.notes[0]));
    };
    const a = run();
    expect(run()).toBe(a);
    const firsts = ons(JSON.parse(a).flat()).filter((e) => [60, 80, 100].includes(e[1]!));
    expect(new Set(firsts.map((e) => e[1])).size).toBe(3);
  });

  it('a scene or a stop launched by hand on the due bar wins over the follow action', () => {
    const s = new Scheduler(project({ slots: two, follow: { 0: { bars: 1, action: 'again' } } }), SR, B);
    s.launchScene(0);
    let ps = plans(s, Math.ceil(at(BAR / 2) / B));
    s.launchScene(1);
    ps = [...ps, ...plans(s, blocksFor(2, BPM) - ps.length)];
    expect(ons(track0(ps)).filter((e) => e[0] === at(BAR)).map((e) => e[1])).toEqual([80]);

    const q = new Scheduler(project({ slots: two, follow: { 0: { bars: 1, action: 'next' } } }), SR, B);
    q.launchScene(0);
    plans(q, Math.ceil(at(BAR / 2) / B));
    q.launch(0, null);
    expect(ons(track0(plans(q, blocksFor(2, BPM)))).every((e) => e[0]! < at(BAR))).toBe(true);
  });

  it('chance 0 never fires; STOP stops every track on the bar', () => {
    const never = new Scheduler(project({ slots: two, follow: { 0: { bars: 1, action: 'next', chance: 0 } } }), SR, B);
    never.launchScene(0);
    expect(ons(track0(plans(never, blocksFor(4, BPM)))).every((e) => e[1]! < 64)).toBe(true);

    const s = new Scheduler(project({ slots: two, follow: { 0: { bars: 1, action: 'stop' } } }), SR, B);
    s.launchScene(0);
    const ev = track0(plans(s, blocksFor(3, BPM)));
    expect(ons(ev).every((e) => e[0]! < at(BAR))).toBe(true);
    expect(s.trackAt(0, at(BAR) + 1).slot).toBeNull();
  });
});

describe('save and load', () => {
  it('an old project round-trips unchanged (no tempo, automation or follow fields appear)', () => {
    const p = normalizeProject(checkProject(JSON.parse(JSON.stringify(project({ regionBars: 2 })))) as Project);
    expect(Object.keys(p.arrangement!).sort()).toEqual(['lanes', 'loop', 'markers']);
    expect(p.scenes.every((s) => !('follow' in s))).toBe(true);
    const again = normalizeProject(checkProject(JSON.parse(JSON.stringify(p))) as Project);
    expect(JSON.stringify(again)).toBe(JSON.stringify(p));
  });

  it('keeps good tempo, automation and follow; drops malformed entries', () => {
    const arr = {
      ...emptyArrangement(),
      tempo: [{ tick: BAR, bpm: 90 }, { tick: 0, bpm: 500, ramp: 960 }, { tick: BAR, bpm: 100, ramp: 0 }, { tick: -1, bpm: 90 }, { tick: 5, bpm: NaN }, null],
      automation: [
        { device: 'inst', param: 'cut', points: [{ tick: BAR, value: 1 }, { tick: 0, value: 0 }, { tick: 0, value: 0.5 }, { tick: 3, value: Infinity }] },
        { device: 'gone', param: 'cut', points: [{ tick: 0, value: 1 }] },
        { device: 'inst', param: 'empty', points: [] },
        { device: '', param: 'x', points: [{ tick: 0, value: 1 }] },
      ],
    } as unknown as Arrangement;
    const n = normalizeArrangement(arr)!;
    expect(n.tempo).toEqual([{ tick: 0, bpm: 300, ramp: 960 }, { tick: BAR, bpm: 100 }]);
    expect(n.automation).toEqual([
      { device: 'inst', param: 'cut', points: [{ tick: 0, value: 0.5 }, { tick: BAR, value: 1 }] },
      { device: 'gone', param: 'cut', points: [{ tick: 0, value: 1 }] },
    ]);
    const p = normalizeProject({ ...project({ follow: { 2: { bars: 4, action: 'any', chance: 0.75 } } }), arrangement: arr });
    // A lane whose device is on no track goes.
    expect(p.arrangement!.automation!.map((l) => l.device)).toEqual(['inst']);
    expect(p.scenes[2]!.follow).toEqual({ bars: 4, action: 'any', chance: 0.75 });
    expect(normalizeArrangement({ ...emptyArrangement(), tempo: [null], automation: 'x' } as unknown as Arrangement)).toEqual(emptyArrangement());
  });

  it('rejects malformed follow and tempo/automation types; normalize drops a bad follow', () => {
    const base = JSON.parse(JSON.stringify(project()));
    for (const follow of [{ bars: 0, action: 'next' }, { bars: 4, action: 'jump' }, { bars: 2.5, action: 'next' }, { bars: 4, action: 'next', chance: 2 }, 'next']) {
      base.scenes[0].follow = follow;
      expect(checkProject(base)).toBe('bad scene follow');
    }
    base.scenes[0].follow = { bars: 64, action: 'stop' };
    expect(typeof checkProject(base)).toBe('object');
    expect(checkArrangement({ ...emptyArrangement(), tempo: {} })).toBe('bad tempo');
    expect(checkArrangement({ ...emptyArrangement(), automation: 3 })).toBe('bad automation');
    const p = normalizeProject({ ...project(), scenes: project().scenes.map((s, i) => (i === 0 ? { ...s, follow: { bars: 99, action: 'x' } as unknown as SceneFollow } : s)) });
    expect('follow' in p.scenes[0]!).toBe(false);
  });
});
