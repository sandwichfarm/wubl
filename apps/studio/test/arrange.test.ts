import { describe, expect, it } from 'vitest';
import { emptyArrangement, emptyProject, normalizeProject, TICKS_PER_BAR, type Arrangement, type AutoPoint, type Project, type SceneFollow } from '@wubl/engine';
import * as A from '../src/arrange.ts';
import { describeChange } from '../src/history.ts';
import { ARRANGE_TOOLS } from '../src/agent/tools-arrange.ts';
import { ToolError } from '../src/agent/args.ts';

const BAR = TICKS_PER_BAR;
const base = (): Project => {
  const p = emptyProject('t');
  return { ...p, bpm: 120, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, name: 'KIT', instrument: { id: 'd1', kind: 'drums', params: {} }, effects: [{ id: 'f1', kind: 'fx-tape', params: {} }] } : t)) };
};
const withArr = (p: Project, a: Arrangement): Project => ({ ...p, arrangement: a });

describe('tempo edits', () => {
  it('add, move, set, ramp, remove; no-ops return the same arrangement', () => {
    let a = emptyArrangement();
    a = A.addTempo(a, 4 * BAR, 132);
    expect(a.tempo).toEqual([{ tick: 4 * BAR, bpm: 132 }]);
    expect(A.addTempo(a, 4 * BAR, 132)).toBe(a);
    a = A.addTempo(a, 0, 999);
    expect(a.tempo![0]).toEqual({ tick: 0, bpm: 300 });
    a = A.moveTempo(a, 4 * BAR, 8 * BAR);
    expect(a.tempo!.map((p) => p.tick)).toEqual([0, 8 * BAR]);
    a = A.setTempoRamp(a, 8 * BAR, 4 * BAR);
    expect(a.tempo![1]).toEqual({ tick: 8 * BAR, bpm: 132, ramp: 4 * BAR });
    expect(A.tempoAtTick(a, 120, 12 * BAR)).toBe(132);
    a = A.setTempoRamp(a, 8 * BAR, 0);
    expect('ramp' in a.tempo![1]!).toBe(false);
    a = A.setTempo(a, 8 * BAR, 90);
    expect(A.tempoAtTick(a, 120, 9 * BAR)).toBe(90);
    expect(A.moveTempo(a, 3, 5)).toBe(a);
    a = A.removeTempo(A.removeTempo(a, 0), 8 * BAR);
    expect('tempo' in a).toBe(false);
    expect(a).toEqual(emptyArrangement());
  });
});

describe('automation edits', () => {
  it('points stay sorted and unique, an empty lane goes', () => {
    let a = emptyArrangement();
    a = A.addAutoPoint(a, 'd1', 'tone', { tick: 2 * BAR, value: 0.5 });
    a = A.addAutoPoint(a, 'd1', 'tone', { tick: 0, value: 0.2 });
    a = A.addAutoPoint(a, 'd1', 'tone', { tick: 0, value: 0.3 });
    expect(A.autoLane(a, 'd1', 'tone')!.points).toEqual([{ tick: 0, value: 0.3 }, { tick: 2 * BAR, value: 0.5 }]);
    a = A.moveAutoPoint(a, 'd1', 'tone', 2 * BAR, { tick: BAR, value: 0.9 });
    expect(A.autoLane(a, 'd1', 'tone')!.points).toEqual([{ tick: 0, value: 0.3 }, { tick: BAR, value: 0.9 }]);
    expect(A.setAutomation(a, 'd1', 'tone', [{ tick: BAR, value: 0.9 }, { tick: 0, value: 0.3 }])).toBe(a);
    a = A.removeAutoPoint(a, 'd1', 'tone', 0);
    a = A.clearAutomation(a, 'd1', 'tone');
    expect('automation' in a).toBe(false);
  });

  it('a project with tempo and automation survives normalize', () => {
    let a = A.setTempoRamp(A.addTempo(emptyArrangement(), BAR, 140), BAR, 2 * BAR);
    a = A.setAutomation(a, 'd1', 'tone', [{ tick: 0, value: 0.1 }, { tick: BAR, value: 0.8 }]);
    const p = withArr(base(), a);
    expect(normalizeProject(JSON.parse(JSON.stringify(p))).arrangement).toEqual(a);
  });
});

describe('scene follow', () => {
  it('sets, drops chance 100%, clears', () => {
    let p = base();
    p = A.setSceneFollow(p, 1, { bars: 4, action: 'next', chance: 1 });
    expect(p.scenes[1]!.follow).toEqual({ bars: 4, action: 'next' });
    expect(A.setSceneFollow(p, 1, { bars: 4, action: 'next' })).toBe(p);
    expect(A.setSceneFollow(p, 1, { bars: 0, action: 'next' })).toBe(p);
    expect(A.followBadge(p.scenes[1]!.follow)).toBe('→4');
    p = A.setSceneFollow(p, 1, null);
    expect('follow' in p.scenes[1]!).toBe(false);
  });
});

describe('history labels', () => {
  it('names tempo, automation and follow changes', () => {
    const p = base();
    const a1 = A.addTempo(emptyArrangement(), 4 * BAR, 132);
    const p1 = withArr(p, a1);
    expect(describeChange(p, p1)).toBe('tempo point bar 5 · 132 BPM');
    const p2 = withArr(p, A.setTempoRamp(a1, 4 * BAR, 4 * BAR));
    expect(describeChange(p1, p2)).toBe('tempo ramp 4 bars · bar 5');
    expect(describeChange(p2, withArr(p, A.setTempoRamp(p2.arrangement!, 4 * BAR, 0)))).toBe('tempo jump · bar 5');
    expect(describeChange(p1, withArr(p, A.moveTempo(a1, 4 * BAR, 8 * BAR)))).toBe('move tempo point bar 5 → 9');
    expect(describeChange(p1, withArr(p, A.removeTempo(a1, 4 * BAR)))).toBe('remove tempo point bar 5');
    const q1 = withArr(p, A.addAutoPoint(emptyArrangement(), 'd1', 'tone', { tick: 0, value: 0.5 }));
    expect(describeChange(p, q1)).toBe('automation drums · TONE · add point');
    expect(describeChange(q1, withArr(p, emptyArrangement()))).toBe('clear automation drums · TONE');
    const f = A.setSceneFollow(p, 1, { bars: 4, action: 'next' });
    expect(describeChange(p, f)).toBe(`follow scene ${p.scenes[1]!.name} · 4 bars → next`);
    expect(describeChange(f, A.setSceneFollow(f, 1, null))).toBe(`follow off · scene ${p.scenes[1]!.name}`);
  });
});

/** A stand-in store: the real pure edits on a plain project. */
function stub(): any {
  const s: any = {
    project: base(), autoShown: {},
    get arrangement() { return s.project.arrangement ?? emptyArrangement(); },
    editA(fn: (a: Arrangement) => Arrangement) { s.project = { ...s.project, arrangement: fn(s.arrangement) }; },
    tempoAt: (t: number) => A.tempoAtTick(s.project.arrangement, s.project.bpm, t),
    addTempo: (t: number, b: number) => s.editA((a: Arrangement) => A.addTempo(a, t, b)),
    moveTempo: (f: number, t: number) => s.editA((a: Arrangement) => A.moveTempo(a, f, t)),
    setTempo: (t: number, b: number) => s.editA((a: Arrangement) => A.setTempo(a, t, b)),
    setTempoRamp: (t: number, r: number) => s.editA((a: Arrangement) => A.setTempoRamp(a, t, r)),
    removeTempo: (t: number) => s.editA((a: Arrangement) => A.removeTempo(a, t)),
    setAutomation: (d: string, p: string, pts: AutoPoint[]) => s.editA((a: Arrangement) => A.setAutomation(a, d, p, pts)),
    clearAutomation: (d: string, p: string) => s.editA((a: Arrangement) => A.clearAutomation(a, d, p)),
    showAutomation: (i: number, _on: boolean, pick: { device: string; param: string }) => { const id = s.project.tracks[i].id; s.autoShown = { ...s.autoShown, [id]: [...(s.autoShown[id] ?? []), pick] }; },
    hideAutoLane: (i: number, sel: { device: string; param: string }) => { const id = s.project.tracks[i].id; const rest = (s.autoShown[id] ?? []).filter((l: any) => !(l.device === sel.device && l.param === sel.param)); const { [id]: _, ...o } = s.autoShown; s.autoShown = rest.length ? { ...o, [id]: rest } : o; },
    showAutomated: () => {},
    setSceneFollow: (r: number, f: SceneFollow | null) => { s.project = A.setSceneFollow(s.project, r, f); },
    automatable: (i: number) => (i === 0 ? [{ device: 'd1', param: 'tone', module: 'drums', name: 'TONE', min: 0, max: 1, def: 0.5 }, { device: 'f1', param: 'drive', module: 'tape', name: 'DRIVE', min: 0, max: 1, def: 0 }] : []),
  };
  return s;
}
const tool = (n: string) => ARRANGE_TOOLS.find((t) => t.name === n)!;

describe('arrange tools', () => {
  it('tempo: bars from 1, every action, bad input refused', () => {
    const s = stub();
    tool('tempo').run(s, { action: 'add', bar: 5, bpm: 132 });
    tool('tempo').run(s, { action: 'ramp', bar: 5, ramp_bars: 4 });
    expect(tool('tempo').run(s, { action: 'list' })).toEqual({ base_bpm: 120, points: [{ bar: 5, bpm: 132, ramp_bars: 4 }] });
    tool('tempo').run(s, { action: 'move', bar: 5, to_bar: 9 });
    tool('tempo').run(s, { action: 'set', bar: 9, bpm: 100 });
    expect(s.arrangement.tempo).toEqual([{ tick: 8 * BAR, bpm: 100, ramp: 4 * BAR }]);
    expect(() => tool('tempo').run(s, { action: 'set', bar: 2, bpm: 100 })).toThrow(ToolError);
    expect(() => tool('tempo').run(s, { action: 'add', bar: 2, bpm: 900 })).toThrow(/bpm/);
    tool('tempo').run(s, { action: 'remove', bar: 9 });
    expect(s.arrangement.tempo).toBeUndefined();
  });

  it('automation: lanes by track + chain, values inside the param range', () => {
    const s = stub();
    tool('automation').run(s, { action: 'add_lane', track: 1, chain: 1, param: 'drive' });
    expect(s.autoShown[s.project.tracks[0].id]).toEqual([{ device: 'f1', param: 'drive' }]);
    tool('automation').run(s, { action: 'add_lane', track: 1, chain: 0, param: 'tone' });
    expect(s.autoShown[s.project.tracks[0].id]).toEqual([{ device: 'f1', param: 'drive' }, { device: 'd1', param: 'tone' }]);
    tool('automation').run(s, { action: 'hide_lane', track: 1, chain: 1, param: 'drive' });
    expect(s.autoShown[s.project.tracks[0].id]).toEqual([{ device: 'd1', param: 'tone' }]);
    expect(() => tool('automation').run(s, { action: 'hide_track' })).toThrow(/needs a track/);
    const r: any = tool('automation').run(s, { action: 'set_points', track: 1, param: 'tone', points: [{ bar: 3, value: 1 }, { bar: 1, value: 0 }] });
    expect(r.lane).toMatchObject({ track: 1, chain: 0, module: 'drums', param: 'tone', points: [{ bar: 1, value: 0 }, { bar: 3, value: 1 }] });
    expect(() => tool('automation').run(s, { action: 'set_points', track: 1, param: 'tone', points: [{ bar: 1, value: 2 }] })).toThrow(/TONE/);
    expect(() => tool('automation').run(s, { action: 'clear', track: 1, param: 'nope' })).toThrow(/no param/);
    expect(() => tool('automation').run(s, { action: 'clear', track: 2, param: 'tone' })).toThrow(/no module/);
    const l: any = tool('automation').run(s, { action: 'list', track: 1 });
    expect(l.lanes).toHaveLength(1);
    expect(l.params.map((x: any) => `${x.chain}:${x.param}`)).toEqual(['0:tone', '1:drive']);
    tool('automation').run(s, { action: 'clear', track: 1, param: 'tone' });
    expect(s.arrangement.automation).toBeUndefined();
  });

  it('scene_follow: set and clear', () => {
    const s = stub();
    expect(tool('scene_follow').run(s, { action: 'set', scene: 2, bars: 4, then: 'any', chance_percent: 75 })).toMatchObject({ scene: 2, follow: { bars: 4, then: 'any', chance_percent: 75 } });
    expect(s.project.scenes[1].follow).toEqual({ bars: 4, action: 'any', chance: 0.75 });
    expect(() => tool('scene_follow').run(s, { action: 'set', scene: 2, bars: 4, then: 'sideways' })).toThrow(ToolError);
    tool('scene_follow').run(s, { action: 'clear', scene: 2 });
    expect(s.project.scenes[1].follow).toBeUndefined();
  });
});
