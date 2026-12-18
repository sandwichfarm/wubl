import { describe, expect, it } from 'vitest';
import { emptyArrangement, emptyProject, MAX_RETURNS, MAX_TRACKS, mixDevice, outputChoices, returnsOf, sendParam, withContext, type Arrangement, type AutoPoint, type Project } from '@wubl/engine';
import { bindProject, dry, ToolError } from '../src/agent/args.ts';
import { bindReturns } from '../src/agent/routing.ts';
import { outputLabel, RETURN_TOOLS, stripLane, trackStructure, tracksBrief } from '../src/agent/tools-structure.ts';
import { ARRANGE_TOOLS } from '../src/agent/tools-arrange.ts';
import { STUDIO_TOOLS } from '../src/agent/tools-studio.ts';
import { TOOLS } from '../src/agent/tools.ts';
import { guardViolation } from '../src/agent/guard.ts';
import * as edit from '../src/edit.ts';
import * as arr from '../src/arrange.ts';

/** The store's structure, return, freeze and automation methods over a plain project, via the pure edits. */
function standIn(p: Project = { ...emptyProject('t'), arrangement: emptyArrangement(emptyProject('t').tracks.length) }) {
  const apply = (r: Project | string) => { if (typeof r === 'string') { s.status = r; return false; } s.project = r; return true; };
  const s = {
    project: p,
    status: '',
    autoShown: {} as Record<string, { device: string; param: string }[]>,
    get arrangement(): Arrangement { return s.project.arrangement ?? emptyArrangement(s.project.tracks.length); },
    addTrack(o: { group?: boolean; at?: number; name?: string } = {}) { const at = o.at ?? s.project.tracks.length; return apply(edit.addTrack(s.project, at, o)) ? at : null; },
    deleteTrack: (i: number) => apply(edit.deleteTrack(s.project, i)),
    groupTracks(idx: readonly number[], name?: string) {
      const before = new Set(s.project.tracks.map((t) => t.id));
      return apply(edit.groupTracks(s.project, idx, name)) ? s.project.tracks.findIndex((t) => !before.has(t.id)) : null;
    },
    ungroup: (g: number) => apply(edit.deleteTrack(s.project, g)),
    setOutput: (i: number, id: string | null) => apply(edit.setOutput(s.project, i, id)),
    outputChoices: (i: number) => outputChoices(s.project, i),
    addReturn: () => (apply(edit.addReturn(s.project)) ? returnsOf(s.project).length - 1 : null),
    removeReturn: (r: number) => apply(edit.removeReturn(s.project, r)),
    freezeAnswer: { ok: false, reason: 'KIT has no instrument to freeze' } as { ok: true; frames: number } | { ok: false; reason: string },
    freezes: 0,
    blocker: null as string | null,
    async freeze(_i: number) { s.freezes++; return s.freezeAnswer; },
    freezeBlocker: (_i: number) => s.blocker,
    chainLatency: (_chain: number) => 0,
    unfreeze: (i: number) => !!s.project.tracks[i]?.frozen,
    automatable: () => [],
    setAutomation(device: string, param: string, pts: readonly AutoPoint[]) { s.project = { ...s.project, arrangement: arr.setAutomation(s.arrangement, device, param, pts) }; },
    clearAutomation(device: string, param: string) { s.project = { ...s.project, arrangement: arr.setAutomation(s.arrangement, device, param, []) }; },
    showAutomation(i: number, _on: boolean, sel: { device: string; param: string }) { const id = s.project.tracks[i]!.id; s.autoShown = { ...s.autoShown, [id]: [...(s.autoShown[id] ?? []), sel] }; },
    hideAutoLane() {},
  };
  bindProject(() => s.project);
  bindReturns(() => returnsOf(s.project).length);
  return s;
}
type S = ReturnType<typeof standIn>;
const struct = (s: S, act: Parameters<typeof trackStructure>[1], a: Record<string, unknown> = {}) => trackStructure(s as never, act, a);
const tool = (name: string) => [...TOOLS, ...STUDIO_TOOLS, ...ARRANGE_TOOLS].find((t) => t.name === name)!;
const auto = (s: S, a: Record<string, unknown>) => tool('automation').run(s as never, a) as { lane: { points: { bar: number; value: number }[]; param: string; track: number | string; chain: string } };

describe('agent tracks and groups', () => {
  it('adds a track and a group, at a position, named', async () => {
    const s = standIn();
    const n = s.project.tracks.length;
    const r = await struct(s, 'add', { at: 2, name: 'BASS' }) as { track: number };
    expect(r.track).toBe(2);
    expect(s.project.tracks[1]!.name).toBe('BASS');
    const g = await struct(s, 'add_group', { name: 'DRUMS' }) as { track: number; tracks: { group?: boolean }[] };
    expect(s.project.tracks.length).toBe(n + 2);
    expect(g.tracks[g.track - 1]!.group).toBe(true);
    expect(s.project.arrangement!.lanes.length).toBe(s.project.tracks.length);
  });

  it('refuses past the limit and bad positions', async () => {
    const s = standIn();
    await expect(struct(s, 'add', { at: 99 })).rejects.toThrow(ToolError);
    while (s.project.tracks.length < MAX_TRACKS) await struct(s, 'add');
    await expect(struct(s, 'add')).rejects.toThrow(`${MAX_TRACKS} tracks`);
    await expect(struct(s, 'group', { tracks: [1, 2] })).rejects.toThrow(`${MAX_TRACKS} tracks`);
  });

  it('groups, routes, ungroups and deletes', async () => {
    const s = standIn();
    const r = await struct(s, 'group', { tracks: [2, 3], name: 'DRUMS' }) as { group: number };
    expect(s.project.tracks[r.group - 1]!.group).toBe(true);
    const members = s.project.tracks.flatMap((_, i) => (outputLabel(s.project, i) === r.group ? [i + 1] : []));
    expect(members.length).toBe(2);
    // Route the first track into the group, then back to the master.
    const first = s.project.tracks.findIndex((t) => !t.group) + 1;
    await struct(s, 'output', { track: first, output: r.group });
    expect(outputLabel(s.project, first - 1)).toBe(r.group);
    await struct(s, 'output', { track: first, output: 'master' });
    expect(outputLabel(s.project, first - 1)).toBe('master');
    await expect(struct(s, 'output', { track: first, output: 4 })).rejects.toThrow(/output must be one of "master"/);
    await expect(struct(s, 'ungroup', { track: first })).rejects.toThrow(/not a group/);
    const n = s.project.tracks.length;
    await struct(s, 'ungroup', { track: r.group });
    expect(s.project.tracks.length).toBe(n - 1);
    expect(s.project.tracks.every((t) => !t.group && !t.output)).toBe(true);
    await struct(s, 'delete', { track: 1 });
    expect(s.project.tracks.length).toBe(n - 2);
    await expect(struct(s, 'delete', { track: 99 })).rejects.toThrow(ToolError);
  });

  it('the track tool takes the structure actions', async () => {
    const s = standIn();
    const n = s.project.tracks.length;
    await tool('track').run(s as never, { action: 'add_group' });
    expect(s.project.tracks.length).toBe(n + 1);
    expect(tracksBrief(s.project).some((t) => t.group)).toBe(true);
  });

  it('freeze answers the store\'s refusal; unfreeze needs a frozen track', async () => {
    const s = standIn();
    await expect(struct(s, 'freeze', { track: 1 })).rejects.toThrow(/could not freeze track 1: KIT has no instrument/);
    s.freezeAnswer = { ok: false, reason: 'KIT has nothing on the timeline to freeze' };
    await expect(struct(s, 'freeze', { track: 1 })).rejects.toThrow(/nothing on the timeline/);
    s.freezeAnswer = { ok: true, frames: 480 };
    expect(await struct(s, 'freeze', { track: 1 })).toMatchObject({ ok: true, frozen: true, frames: 480 });
    await expect(struct(s, 'unfreeze', { track: 1 })).rejects.toThrow(/not frozen/);
  });

  it('in a dry run, freeze and flatten only check: nothing renders and the running studio is left alone (#75)', async () => {
    const s = standIn();
    s.freezeAnswer = { ok: true, frames: 480 };
    const r = await dry.run(async () => {
      const f = await struct(s, 'freeze', { track: 1 });
      const fl = await struct(s, 'flatten', { track: 1 });
      return { f, fl };
    });
    expect(r.f).toMatchObject({ ok: true, checked_only: true });
    expect(r.fl).toMatchObject({ ok: true, checked_only: true });
    expect(s.freezes).toBe(0);
    s.blocker = 'busy rendering';
    await expect(dry.run(() => struct(s, 'freeze', { track: 1 }))).rejects.toThrow(/could not freeze track 1: busy rendering/);
    expect(s.freezes).toBe(0);
    // Outside a dry run, flatten still needs a frozen track (the dry run's "frozen" tracks are forgotten).
    expect(dry.active).toBe(false);
    await expect(struct(s, 'flatten', { track: 1 })).rejects.toThrow(/not frozen/);
  });
});

describe('agent returns and sends', () => {
  const returns = RETURN_TOOLS.find((t) => t.name === 'returns')!;
  it('adds returns up to the limit and removes them', async () => {
    const s = standIn();
    const start = returnsOf(s.project).length;
    const r = returns.run(s as never, { action: 'add' }) as { added: string };
    expect(r.added).toBe('ABCDEFGH'[start]);
    while (returnsOf(s.project).length < MAX_RETURNS) returns.run(s as never, { action: 'add' });
    expect(() => returns.run(s as never, { action: 'add' })).toThrow(/8 returns/);
    returns.run(s as never, { action: 'remove', return: 'H' });
    expect(returnsOf(s.project).length).toBe(MAX_RETURNS - 1);
    expect(() => returns.run(s as never, { action: 'remove', return: 'H' })).toThrow(/no return H/);
  });

  it('set_track sends to return C once it exists', async () => {
    const s = standIn();
    while (returnsOf(s.project).length < 3) returns.run(s as never, { action: 'add' });
    const set = tool('set_track');
    const store = { ...s, renameTrack() {}, setMix() {}, setReturn() {}, setSend(i: number, r: number, m: { db?: number }) { s.project = { ...s.project, tracks: s.project.tracks.map((t, j) => (j === i ? { ...t, sends: Object.assign([...(t.sends ?? [])], { [r]: { db: m.db ?? -12 } }) } : t)) }; } };
    Object.defineProperty(store, 'project', { get: () => s.project });
    const out = set.run(store as never, { track: 1, sends: { C: { db: -6 } } }) as { sends: Record<string, { db: number } | null> };
    expect(out.sends.C).toMatchObject({ db: -6 });
    expect(Object.keys(out.sends)).toEqual(['A', 'B', 'C'].slice(0, returnsOf(s.project).length));
  });
});

describe('agent strip automation', () => {
  it('resolves strip lanes to the mix device and stored params', () => {
    const s = standIn();
    const t = s.project.tracks[0]!;
    const rA = returnsOf(s.project)[0]!;
    expect(stripLane(s.project, 1, 'volume')).toMatchObject({ device: mixDevice(t.id), param: 'volume', min: -70, max: 6 });
    expect(stripLane(s.project, 1, 'pan')).toMatchObject({ param: 'pan', min: -1, max: 1 });
    expect(stripLane(s.project, 1, 'send:A')).toMatchObject({ param: sendParam(rA.id) });
    expect(stripLane(s.project, 'A', 'volume')).toMatchObject({ device: mixDevice(rA.id) });
    expect(() => stripLane(s.project, 'A', 'send:B')).toThrow(/no sends/);
    expect(() => stripLane(s.project, 1, 'send:H')).toThrow(/no return H/);
    expect(() => stripLane(s.project, 1, 'cutoff')).toThrow(ToolError);
  });

  it('set_points, curve, list and clear on track and return strips; values clamp', () => {
    const s = standIn();
    const t = s.project.tracks[1]!;
    const r = auto(s, { action: 'set_points', track: 2, chain: 'mix', param: 'volume', points: [{ bar: 1, value: -100 }, { bar: 5, value: 12 }] });
    expect(r.lane).toMatchObject({ track: 2, chain: 'mix', param: 'volume' });
    expect(r.lane.points.map((p) => p.value)).toEqual([-70, 6]);
    const lane = s.project.arrangement!.automation!.find((l) => l.device === mixDevice(t.id))!;
    expect(lane.param).toBe('volume');
    auto(s, { action: 'curve', track: 2, chain: 'mix', param: 'pan', from_bar: 1, to_bar: 3, from: -2, to: 1 });
    const pan = s.project.arrangement!.automation!.find((l) => l.device === mixDevice(t.id) && l.param === 'pan')!;
    expect(Math.min(...pan.points.map((p) => p.value))).toBe(-1);
    const send = auto(s, { action: 'set_points', track: 2, chain: 'mix', param: 'send:B', points: [{ bar: 1, value: -12 }] });
    expect(send.lane.param).toBe('send:B');
    expect(s.project.arrangement!.automation!.some((l) => l.param === sendParam(returnsOf(s.project)[1]!.id))).toBe(true);
    const ret = auto(s, { action: 'set_points', track: 'A', chain: 'mix', param: 'volume', points: [{ bar: 2, value: -3 }] });
    expect(ret.lane.track).toBe('A');
    expect(() => auto(s, { action: 'add_lane', track: 'A', chain: 'mix', param: 'volume' })).toThrow(/no row on the timeline/);
    auto(s, { action: 'add_lane', track: 2, chain: 'mix', param: 'volume' });
    expect(s.autoShown[t.id]).toEqual([{ device: mixDevice(t.id), param: 'volume' }]);
    const list = tool('automation').run(s as never, { action: 'list', track: 2 }) as { lanes: { param: string }[]; strip_params: { chain: string; param: string }[] };
    expect(list.lanes.map((l) => l.param).sort()).toEqual(['pan', 'send:B', 'volume']);
    expect(list.strip_params.map((x) => x.param)).toEqual(['volume', 'pan', ...returnsOf(s.project).map((b) => `send:${b.name}`)]);
    auto(s, { action: 'clear', track: 2, chain: 'mix', param: 'volume' });
    expect(s.project.arrangement!.automation!.some((l) => l.device === mixDevice(t.id) && l.param === 'volume')).toBe(false);
  });

  it('a track lock covers its strip lanes; ASSIST scope lets a picked track automate its strip', () => {
    const s = standIn();
    const id = s.project.tracks[0]!.id;
    const before = s.project;
    auto(s, { action: 'set_points', track: 1, chain: 'mix', param: 'volume', points: [{ bar: 1, value: -6 }] });
    const after = s.project;
    const locked = (p: Project) => withContext(p, (c) => ({ ...c, locks: [id] }));
    expect(guardViolation(locked(before), locked(after), { mode: 'autopilot', scope: [] })).toMatch(/locked/);
    expect(guardViolation(before, after, { mode: 'assist', scope: [id] })).toBeNull();
    expect(guardViolation(before, after, { mode: 'assist', scope: [before.tracks[1]!.id] })).toMatch(/ASSIST/);
  });
});

describe('agent get_session', () => {
  it('reports groups, outputs, frozen tracks, every send and every return', async () => {
    const s = standIn();
    await struct(s, 'group', { tracks: [1, 2] });
    RETURN_TOOLS[0]!.run(s as never, { action: 'add' });
    s.project = { ...s.project, tracks: s.project.tracks.map((t, i) => (i === 2 ? { ...t, frozen: { sample: 'x', frames: 10, at: 0 } } : t)) };
    const store = { project: s.project, playing: false, track: 0, scene: 0, tracks: [], devices: [], loaded: [], hello: () => null, chainLatency: () => 0, studio: { helloOfKind: () => null, mixLatency: 0 } };
    const out = tool('get_session').run(store as never, {}) as { tracks: Record<string, unknown>[]; returns: { track: string }[] };
    expect(out.tracks[0]).toMatchObject({ track: 1, group: true, members: [2, 3], output: 'master' });
    expect(out.tracks[1]).toMatchObject({ output: 1 });
    expect(out.tracks[2]).toMatchObject({ frozen: { frames: 10 } });
    expect(Object.keys(out.tracks[1]!.sends as object)).toEqual(returnsOf(s.project).map((b) => b.name));
    expect(out.returns.map((r) => r.track)).toEqual(returnsOf(s.project).map((b) => b.name));
  });
});
