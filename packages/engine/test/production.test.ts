import { describe, expect, it } from 'vitest';
import { mixDevice, newRegion, sendParam } from '../src/arrangement.ts';
import { emptyProject, newTrack, normalizeProject, type Project } from '../src/project.ts';
import { Scheduler, type BlockPlan } from '../src/scheduler.ts';
import { songFrame } from '../src/tempo.ts';
import { TICKS_PER_BAR } from '../src/time.ts';

const SR = 48000;
const B = 512;
const BAR = TICKS_PER_BAR;

function song(extra: (p: Project) => Project = (p) => p): Project {
  const p = emptyProject();
  const clip = { id: 'c', name: 'C', lengthTicks: BAR, notes: [{ tick: 0, dur: 120, pitch: 60, vel: 0.8 }] };
  const tracks = p.tracks.map((t, i) => (i === 0 ? { ...t, instrument: { id: 'i0', kind: 'poly', params: {} }, slots: t.slots.map((c, j) => (j === 0 ? clip : c)) } : t));
  const lanes = tracks.map((_, i) => (i === 0 ? [newRegion(0, 0, 4 * BAR)] : []));
  return extra(normalizeProject({ ...p, tracks, arrangement: { lanes, loop: { startTick: BAR, endTick: 2 * BAR, on: false }, markers: [] } }));
}

function blocks(s: Scheduler, n: number): BlockPlan[] {
  return Array.from({ length: n }, () => s.next());
}

describe('song anchors (frozen tracks play from them)', () => {
  it('anchor the song at tick 0 when play starts, and follow the song frame by frame', () => {
    const p = song();
    const s = new Scheduler(p, SR, B);
    s.play(0);
    const plans = blocks(s, 200);
    expect(plans[0]!.song[0]).toEqual({ frame: 0, tick: 0 });
    expect(plans[0]!.timeline[0]).toBe(true);
    // Without a loop or seek, every later anchor lies on the same straight line: frame = songFrame(tick).
    for (const pl of plans) for (const a of pl.song) expect(Math.abs(a.frame - songFrame([], p.bpm, a.tick, SR, 0))).toBeLessThanOrEqual(1);
  });

  it('jump with the loop brace: the anchor after the wrap is the loop start', () => {
    const p = song((q) => ({ ...q, arrangement: { ...q.arrangement!, loop: { startTick: BAR, endTick: 2 * BAR, on: true } } }));
    const s = new Scheduler(p, SR, B);
    s.play(BAR);
    const plans = blocks(s, Math.ceil(songFrame([], p.bpm, BAR, SR, 0) / B) + 4);
    const all = plans.flatMap((pl) => pl.song);
    expect(all[0]!.tick).toBe(BAR);
    expect(all.filter((a) => a.tick === BAR).length).toBeGreaterThanOrEqual(2);
  });

  it('have no anchors while stopped, and mark a track playing a GROOVE clip as off its timeline', () => {
    const s = new Scheduler(song(), SR, B);
    expect(s.next().song).toEqual([]);
    s.play(0);
    s.launch(0, 0);
    const plans = blocks(s, Math.ceil(songFrame([], 124, BAR, SR, 0) / B) + 2);
    expect(plans.at(-1)!.timeline[0]).toBe(false);
  });
});

describe('strip automation', () => {
  it('plays volume, pan and send lanes as param events on the strip, while its track plays its timeline', () => {
    const p = song((q) => {
      const t = q.tracks[0]!;
      const ret = q.returns![0]!;
      return { ...q, arrangement: { ...q.arrangement!, automation: [
        { device: mixDevice(t.id), param: 'volume', points: [{ tick: 0, value: -20 }, { tick: BAR, value: 0 }] },
        { device: mixDevice(t.id), param: sendParam(ret.id), points: [{ tick: 0, value: -6 }] },
        { device: mixDevice(ret.id), param: 'pan', points: [{ tick: 0, value: -1 }] },
      ] } };
    });
    // The lanes survive loading.
    expect(normalizeProject(JSON.parse(JSON.stringify(p))).arrangement!.automation).toHaveLength(3);
    const s = new Scheduler(p, SR, B);
    s.play(0);
    const plans = blocks(s, 200);
    const vol = plans.flatMap((pl) => pl.params.get(mixDevice(p.tracks[0]!.id)) ?? []).filter((e) => e.kind === 'param' && e.id === 'volume');
    expect(vol[0]).toMatchObject({ value: -20 });
    expect(vol.at(-1)).toMatchObject({ value: 0 });
    expect(vol.length).toBeGreaterThan(10);
    expect(plans.flatMap((pl) => pl.params.get(mixDevice(p.returns![0]!.id)) ?? []).length).toBeGreaterThan(0);
  });

  it('drop lanes whose strip or return is gone when the project loads', () => {
    const p = song((q) => ({ ...q, arrangement: { ...q.arrangement!, automation: [
      { device: mixDevice('nope'), param: 'volume', points: [{ tick: 0, value: -3 }] },
      { device: mixDevice(q.tracks[0]!.id), param: sendParam('ret-z'), points: [{ tick: 0, value: -3 }] },
      { device: mixDevice(q.tracks[0]!.id), param: 'pan', points: [{ tick: 0, value: 0.5 }] },
    ] } }));
    expect(normalizeProject(JSON.parse(JSON.stringify(p))).arrangement!.automation!.map((l) => l.param)).toEqual(['pan']);
  });
});

describe('more tracks', () => {
  it('a scheduler follows tracks being added and removed', () => {
    const p = song();
    const s = new Scheduler(p, SR, B);
    s.play(0);
    s.project = { ...p, tracks: [...p.tracks, newTrack(8), newTrack(9)], arrangement: { ...p.arrangement!, lanes: [...p.arrangement!.lanes, [], []] } };
    expect(s.next().notes).toHaveLength(10);
    s.project = p;
    expect(s.next().notes).toHaveLength(8);
  });
});
