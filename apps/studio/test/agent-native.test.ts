import { describe, expect, it } from 'vitest';
import { checkProject, emptyArrangement, emptyProject, newRegion, normalizeProject, TICKS_PER_BAR, withContext, type Project } from '@wubl/engine';
import { guardViolation } from '../src/agent/guard.ts';
import { copyTime, curvePoints, insertTime, layoutSections, removeTime } from '../src/music/sections.ts';
import { resolveRefs } from '../src/agent/tools-batch.ts';
import { projectDiff } from '../src/agent/tools-context.ts';

const BAR = TICKS_PER_BAR;
const dev = (id: string, kind = 'poly') => ({ id, kind, params: { cutoff: 1000 } });

function song(): Project {
  const p = emptyProject('t');
  const tracks = p.tracks.map((t, i) => (i < 2 ? { ...t, instrument: dev(`d${i}`), slots: t.slots.map((c, s) => (s === 0 ? { id: `c${i}`, name: 'C', lengthTicks: BAR, notes: [{ tick: 0, dur: 240, pitch: 60, vel: 0.8 }] } : c)) } : t));
  const arr = emptyArrangement();
  return {
    ...p, tracks,
    arrangement: { ...arr, lanes: arr.lanes.map((l, i) => (i === 0 ? [newRegion(0, 0, 8 * BAR)] : l)), markers: [{ tick: 4 * BAR, name: 'M' }], automation: [{ device: 'd0', param: 'cutoff', points: [{ tick: 0, value: 100 }, { tick: 6 * BAR, value: 900 }] }] },
  };
}

describe('guard', () => {
  const p = song();
  const edited = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, volume: -20 } : t)) };
  it('suggest refuses any change; collaborate allows it', () => {
    expect(guardViolation(p, edited, { mode: 'suggest', scope: [] })).toMatch(/SUGGEST/);
    expect(guardViolation(p, edited, { mode: 'collaborate', scope: [] })).toBeNull();
  });
  it('a locked track, clip, module or param refuses the agent; others pass', () => {
    const lock = (ids: string[]) => withContext(p, (c) => ({ ...c, locks: ids }));
    const after = (q: Project) => ({ ...edited, context: q.context });
    expect(guardViolation(lock([p.tracks[0]!.id]), after(lock([p.tracks[0]!.id])), { mode: 'autopilot', scope: [] })).toMatch(/locked/);
    expect(guardViolation(lock([p.tracks[1]!.id]), after(lock([p.tracks[1]!.id])), { mode: 'autopilot', scope: [] })).toBeNull();
    const q = lock(['d0:cutoff']);
    const turned = { ...q, tracks: q.tracks.map((t, i) => (i === 0 ? { ...t, instrument: { ...t.instrument!, params: { cutoff: 50 } } } : t)) };
    expect(guardViolation(q, turned, { mode: 'collaborate', scope: [] })).toMatch(/cutoff/);
    const c = lock(['c0']);
    const notes = { ...c, tracks: c.tracks.map((t, i) => (i === 0 ? { ...t, slots: t.slots.map((x, s) => (s === 0 ? { ...x!, notes: [] } : x)) } : t)) };
    expect(guardViolation(c, notes, { mode: 'collaborate', scope: [] })).toMatch(/clip/);
  });
  it('an agent cannot change the locks themselves', () => {
    expect(guardViolation(p, withContext(p, (c) => ({ ...c, locks: ['tempo'] })), { mode: 'autopilot', scope: [] })).toMatch(/locks/);
  });
  it('assist allows only the picked tracks', () => {
    expect(guardViolation(p, edited, { mode: 'assist', scope: [p.tracks[0]!.id] })).toBeNull();
    expect(guardViolation(p, edited, { mode: 'assist', scope: [p.tracks[1]!.id] })).toMatch(/ASSIST/);
    expect(guardViolation(p, { ...p, bpm: 99 }, { mode: 'assist', scope: [p.tracks[0]!.id] })).toMatch(/ASSIST/);
  });
});

describe('timeline surgery', () => {
  it('insertTime splits a region across the point and moves later material', () => {
    const q = insertTime(song(), 2 * BAR, 4 * BAR);
    const lane = q.arrangement!.lanes[0]!;
    expect(lane.map((r) => [r.startTick / BAR, r.lengthTicks / BAR, r.offsetTicks / BAR])).toEqual([[0, 2, 0], [6, 6, 2]]);
    expect(q.arrangement!.markers[0]!.tick).toBe(8 * BAR);
    expect(q.arrangement!.automation![0]!.points.map((x) => x.tick / BAR)).toEqual([0, 10]);
  });
  it('removeTime cuts and closes the gap', () => {
    const q = removeTime(song(), 2 * BAR, 4 * BAR);
    expect(q.arrangement!.lanes[0]!.map((r) => [r.startTick / BAR, r.lengthTicks / BAR, r.offsetTicks / BAR])).toEqual([[0, 2, 0], [2, 2, 6]]);
    expect(q.arrangement!.markers).toEqual([]);
  });
  it('copyTime duplicates a stretch after itself', () => {
    const q = copyTime(song(), 0, 2 * BAR, 8 * BAR, true);
    const lane = q.arrangement!.lanes[0]!;
    expect(lane.at(-1)!.startTick).toBe(8 * BAR);
    expect(lane.reduce((n, r) => n + r.lengthTicks, 0)).toBe(10 * BAR);
  });
  it('sections move with inserted bars and keep ids by name', () => {
    const secs = layoutSections(undefined, [{ name: 'Intro', bars: 4 }, { name: 'Drop', bars: 8, energy: 1 }], 0);
    const q = insertTime(withContext(song(), (c) => ({ ...c, sections: secs })), 4 * BAR, 2 * BAR);
    expect(q.context!.sections!.map((s) => s.startTick / BAR)).toEqual([0, 6]);
    expect(layoutSections(secs, [{ name: 'drop', bars: 2 }], 0)[0]!.id).toBe(secs[1]!.id);
  });
});

describe('automation curves', () => {
  it('shapes start and end where asked', () => {
    for (const shape of ['linear', 'exponential', 'logarithmic', 's_curve'] as const) {
      const pts = curvePoints({ from: 100, to: 1000, startTick: 0, endTick: 4 * BAR, shape });
      expect(pts[0]).toEqual({ tick: 0, value: 100 });
      expect(pts.at(-1)!.tick).toBe(4 * BAR);
      expect(pts.at(-1)!.value).toBeCloseTo(1000);
      for (let i = 1; i < pts.length; i++) expect(pts[i]!.tick).toBeGreaterThan(pts[i - 1]!.tick);
    }
    const exp = curvePoints({ from: 0, to: 1, startTick: 0, endTick: BAR, shape: 'exponential' });
    expect(exp[Math.floor(exp.length / 2)]!.value).toBeLessThan(0.4);
  });
  it('steps jump and an LFO swings between its bounds', () => {
    const st = curvePoints({ from: 0, to: 3, startTick: 0, endTick: 4 * BAR, shape: 'step', resolution: 4 });
    expect(new Set(st.map((x) => x.value))).toEqual(new Set([0, 1, 2, 3]));
    const lfo = curvePoints({ from: 200, to: 800, startTick: 0, endTick: 2 * BAR, shape: 'lfo', periodTicks: BAR / 2, wave: 'sine' });
    expect(Math.min(...lfo.map((x) => x.value))).toBeCloseTo(200, 0);
    expect(Math.max(...lfo.map((x) => x.value))).toBeGreaterThan(780);
  });
});

describe('batch references', () => {
  const r = new Map<string, unknown>([['bass', { track: 6, chain: 0, list: [{ pitch: 40 }] }], ['1', { ok: true, slot: 3 }]]);
  it('a whole-string ref keeps its type; embedded refs are text', () => {
    expect(resolveRefs({ track: '$bass.track', slot: '$1.slot', p: '$bass.list.0.pitch', name: 'T${bass.track}' }, r)).toEqual({ track: 6, slot: 3, p: 40, name: 'T6' });
  });
  it('unknown refs fail with a reason', () => {
    expect(() => resolveRefs({ t: '$nope.track' }, r)).toThrow(/no earlier operation/);
    expect(() => resolveRefs({ t: '$bass.missing' }, r)).toThrow(/has no missing/);
  });
});

describe('project context', () => {
  it('survives save and load, drops junk, and old files have none', () => {
    const p = withContext(song(), () => ({ brief: { title: 'After Midnight', mood: ['nocturnal'] }, locks: ['tempo'], notes: [{ id: 'n', at: 1, by: 'agent', kind: 'decision', text: 'x', why: 'y' }], variants: [{ id: 'v', name: 'A', at: 1, by: 'agent', project: song() }] }));
    const back = normalizeProject(checkProject(JSON.parse(JSON.stringify(p))) as Project);
    expect(back.context?.brief?.title).toBe('After Midnight');
    expect(back.context?.variants?.[0]?.project.tracks.length).toBe(8);
    expect(normalizeProject({ ...song(), context: { brief: 7, locks: [1, 'x'], variants: [{ id: 'v', name: 'bad', project: {} }] } } as never).context).toEqual({ locks: ['x'] });
    expect(normalizeProject(song()).context).toBeUndefined();
  });
  it('projectDiff names what changed', () => {
    const p = song();
    const q = { ...p, bpm: 128, tracks: p.tracks.map((t, i) => (i === 1 ? { ...t, volume: -3 } : t)) };
    expect(projectDiff(p, q)).toEqual([`tempo ${p.bpm} → 128`, `track 2 ${p.tracks[1]!.name}: mix`]);
  });
});
