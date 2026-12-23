import { describe, expect, it, vi } from 'vitest';
import { emptyArrangement, emptyClip, emptyProject, newRegion, type Project } from '@wubl/engine';
import { decisionsNote, MAX_PENDING, proposalView, removeChange, revert, touched, tryRevert, type Proposal } from '../src/agent/proposals.ts';
import { autopilotNudge, stepBudget } from '../src/agent/modes.ts';
import * as equality from '../src/agent/project-equality.ts';

const base = (): Project => {
  const p = emptyProject();
  return { ...p, bpm: 120, tracks: p.tracks.slice(0, 3) };
};
const rename = (p: Project, i: number, name: string): Project => ({ ...p, tracks: p.tracks.map((t, j) => (j === i ? { ...t, name } : t)) });
const prop = (id: number, before: Project, after: Project, status: Proposal['status'] = 'pending'): Proposal => ({
  id, tool: 'track', input: {}, label: `change ${id}`, before, after, ...touched(before, after), status,
});

describe('proposals: taking one change out', () => {
  it('reverts the newest change', () => {
    const a = base(), b = rename(a, 0, 'Bass');
    expect(revert(b, a, b)).toEqual(a);
  });

  it('takes out an earlier change and keeps a later one on another track', () => {
    const p0 = base();
    const p1 = rename(p0, 0, 'Bass');
    const p2 = rename(p1, 1, 'Drums');
    const out = revert(p2, p0, p1);
    expect(out.tracks.map((t) => t.name)).toEqual([p0.tracks[0]!.name, 'Drums', p0.tracks[2]!.name]);
  });

  it('keeps a later tempo change when an earlier track change is rejected', () => {
    const p0 = base();
    const p1 = rename(p0, 2, 'Pad');
    const p2 = { ...p1, bpm: 90 };
    const out = revert(p2, p0, p1);
    expect(out.bpm).toBe(90);
    expect(out.tracks[2]!.name).toBe(p0.tracks[2]!.name);
  });

  it('refuses when a later change built on the same value', () => {
    const p0 = base();
    const p1 = rename(p0, 0, 'Bass');
    const p2 = rename(p1, 0, 'Sub bass');
    const r = tryRevert(p2, { before: p0, after: p1 });
    expect('conflict' in r && r.conflict).toMatch(/changed again/);
  });

  it('removes a track the change added and puts back one it removed, by id', () => {
    const p0 = base();
    const added = { ...p0.tracks[0]!, id: 'new-track', name: 'New' };
    const p1 = { ...p0, tracks: [...p0.tracks, added] };
    const p2 = rename(p1, 1, 'Later');
    const out = revert(p2, p0, p1);
    expect(out.tracks.map((t) => t.id)).toEqual(p0.tracks.map((t) => t.id));
    expect(out.tracks[1]!.name).toBe('Later');
    const q1 = { ...p0, tracks: p0.tracks.filter((_, i) => i !== 1) };
    expect(revert(q1, p0, q1).tracks.map((t) => t.id)).toEqual(p0.tracks.map((t) => t.id));
  });

  it('a change that changed nothing leaves the project alone', () => {
    const p0 = base(), p1 = { ...p0, bpm: 100 };
    expect(revert(p1, p0, p0)).toBe(p1);
  });

  it('restores track order around a later insertion and keeps the new timeline lane with its track', () => {
    const before = { ...base(), arrangement: emptyArrangement(3) };
    const [a, b, c] = before.tracks;
    const after = { ...before, tracks: [c!, a!, b!] };
    const inserted = { ...a!, id: 'later', name: 'Percussion' };
    const hit = newRegion(0, 0, 960);
    const current = {
      ...after, tracks: [c!, inserted, a!, b!],
      arrangement: { ...emptyArrangement(4), lanes: [[], [hit], [], []] },
    };
    const restored = revert<Project>(current, before, after);
    expect(restored.tracks).toEqual([a, inserted, b, c]);
    expect(restored.arrangement?.lanes).toEqual([[], [hit], [], []]);
    const moved = { ...current, tracks: [b!, inserted, c!, a!] };
    expect(revert<Project>(moved, before, after).tracks).toEqual(moved.tracks);
  });

  it('keeps edited tags and a newly installed instrument the musician has since adjusted', () => {
    const before = { ...base(), meta: { tags: ['draft'] } };
    const mix = (tags: string[], cutoff: number): Project => ({
      ...before, meta: { tags }, tracks: before.tracks.map((track, i) => i ? track : {
        ...track, instrument: { id: 'pad', kind: 'poly', params: { cutoff } },
      }),
    });
    const after = mix(['ambient'], 1000), current = mix(['ambient', 'live'], 1800);
    const conflicts = new Set<string>();
    expect(removeChange(current, { before, after }, conflicts)).toBe(current);
    expect(conflicts).toEqual(new Set(['.meta.tags', `.tracks[${before.tracks[0]!.id}].instrument`]));
    expect(tryRevert(current, { before, after })).toHaveProperty('conflict');
  });

  it('propagates a comparison failure without blaming a later musician edit', () => {
    const before = base(), after = rename(before, 0, 'Bass');
    const failure = new Error('comparison failed');
    const compare = vi.spyOn(equality, 'sameProjectData').mockImplementationOnce(() => { throw failure; });
    try {
      expect(() => tryRevert({ ...after, bpm: 134 }, { before, after })).toThrow(failure);
    } finally { compare.mockRestore(); }
  });
});

describe('removing a failed call from the song and its history', () => {
  it('keeps a later value and reports its path while taking out independent fields', () => {
    const before = base();
    const after = { ...rename(before, 0, 'Bass'), bpm: 88 };
    const current = rename(after, 0, 'Musician');
    const conflicts = new Set<string>();
    const out = removeChange(current, { before, after }, conflicts);
    expect(out.bpm).toBe(before.bpm);
    expect(out.tracks).toBe(current.tracks);
    expect(conflicts).toEqual(new Set([`.tracks[${before.tracks[0]!.id}].name`]));
    expect(removeChange(current, { before: { ...before, bpm: 88 }, after })).toBe(current);
  });

  it('keeps a track somebody built on, and still takes out an untouched addition', () => {
    const before = base();
    const fresh = (id: string) => ({ ...before.tracks[0]!, id });
    const after = { ...before, tracks: [...before.tracks, fresh('extra'), fresh('untouched')] };
    const current = rename(after, 3, 'My new name');
    const conflicts = new Set<string>();
    const out = removeChange(current, { before, after }, conflicts);
    expect(out.tracks).toEqual(current.tracks.slice(0, 4));
    expect(conflicts).toEqual(new Set(['.tracks[extra]']));
    expect(tryRevert(current, { before, after })).toHaveProperty('conflict');
  });

  it('merges different slots of one track, including empty slots', () => {
    const before = base();
    const insert = (p: Project, slot: number, name: string) => ({
      ...p, tracks: p.tracks.map((t, i) => i ? t : { ...t, slots: t.slots.map((c, j) => j === slot ? emptyClip(name) : c) }),
    });
    const after = insert(before, 2, 'Agent');
    const current = insert(after, 0, 'You');
    const out = revert(current, before, after);
    expect(out.tracks[0]!.slots[0]).toBe(current.tracks[0]!.slots[0]);
    expect(out.tracks[0]!.slots[2]).toBeNull();
  });

  it('separates notes in the same clip and preserves a later change to a note', () => {
    const mine = { tick: 0, pitch: 60, dur: 80, vel: 0.8 };
    const agent = { ...mine, tick: 96 }, other = { ...mine, tick: 192 };
    const before = emptyClip();
    const after = { ...before, notes: [agent, other] };
    const current = { ...after, notes: [mine, agent, other] };
    expect(revert(current, before, after).notes).toEqual([mine]);
    const changed = { ...agent, vel: 0.4 };
    expect(() => revert({ ...after, notes: [changed, other] }, before, after)).toThrow(/changed again/);
  });

  it('keeps new locks while removing the first edit to the brief', () => {
    const before = base();
    const after = { ...before, context: { brief: { title: 'Demo' } } };
    const current = { ...after, context: { ...after.context, locks: ['tempo'] } };
    expect(removeChange(current, { before, after }).context).toEqual({ locks: ['tempo'] });
  });

  it('keeps timeline regions with their tracks when an added track is removed', () => {
    const before = { ...base(), arrangement: emptyArrangement(3) };
    const extra = { ...before.tracks[0]!, id: 'new-track' };
    const after = {
      ...before, tracks: [extra, ...before.tracks],
      arrangement: emptyArrangement(4),
    };
    const region = newRegion(1, 0, 96);
    const current = { ...after, arrangement: { ...after.arrangement, lanes: [[], [region], [], []] } };
    const out = removeChange(current, { before, after });
    expect(out.tracks).toEqual(before.tracks);
    expect(out.arrangement?.lanes).toEqual([[region], [], []]);
    const onNewTrack = { ...after, arrangement: { ...after.arrangement, lanes: [[region], [], [], []] } };
    expect(removeChange(onNewTrack, { before, after })).toEqual(onNewTrack);
  });

  it('restores a removed region in time order and never covers a newer one', () => {
    const song = base(), arr = emptyArrangement(3);
    const original = newRegion(0, 192, 96), earlier = newRegion(1, 0, 96), overlap = newRegion(2, 144, 96);
    const withRegion = (r: typeof original) => ({ ...song, arrangement: { ...arr, lanes: [[r], [], []] } });
    const change = { before: withRegion(original), after: { ...song, arrangement: arr } };
    expect(removeChange(withRegion(earlier), change).arrangement?.lanes[0]).toEqual([earlier, original]);
    expect(removeChange(withRegion(overlap), change).arrangement?.lanes[0]).toEqual([overlap]);
    expect(tryRevert(withRegion(overlap), change)).toHaveProperty('conflict');
  });

  it('can remove the first arrangement edit without losing later regions in either lane', () => {
    const before = base();
    const agent = newRegion(1, 0, 96), mine = newRegion(3, 96, 96), other = newRegion(2, 192, 96);
    const after = { ...before, arrangement: { ...emptyArrangement(3), lanes: [[agent], [], []] } };
    const current = { ...after, arrangement: { ...after.arrangement, lanes: [[agent, mine], [other], []] } };
    const out = removeChange(current, { before, after });
    expect(out.arrangement?.lanes).toEqual([[mine], [other], []]);
  });
});

describe('proposals: what a change touched', () => {
  it('names the tracks and the other parts', () => {
    const p0 = base();
    const p1 = { ...rename(p0, 1, 'Keys'), bpm: 128 };
    const t = touched(p0, p1);
    expect(t.tracks).toEqual([p0.tracks[1]!.id]);
    expect(t.parts).toEqual(['tempo']);
  });
});

describe('proposals: what the agent is told', () => {
  it('says what was accepted and rejected, once per decision', () => {
    const p0 = base(), p1 = rename(p0, 0, 'A');
    const list = [prop(1, p0, p1, 'accepted'), prop(2, p0, p1, 'rejected'), prop(3, p0, p1)];
    const note = decisionsNote(list)!;
    expect(note).toContain('accepted #1 change 1');
    expect(note).toContain('rejected (taken back out) #2 change 2');
    expect(note).toContain('1 still pending');
    expect(decisionsNote(list.map((p) => ({ ...p, told: p.status !== 'pending' })))).toBeNull();
  });

  it('lists proposals with track names and the pending limit', () => {
    const p0 = base(), p1 = rename(p0, 0, 'A');
    const v = proposalView([prop(1, p0, p1)], new Map([[p0.tracks[0]!.id, '1 A']])) as { pending: number; max_pending: number; proposals: { tracks: string[] }[] };
    expect(v.pending).toBe(1);
    expect(v.max_pending).toBe(MAX_PENDING);
    expect(v.proposals[0]!.tracks).toEqual(['1 A']);
  });
});

describe('modes: AUTOPILOT differs from COLLABORATE', () => {
  const reads = new Set(['get_session', 'proposals']);
  const turn = (...calls: string[]) => [
    { role: 'user' },
    { role: 'assistant', calls: calls.map((name) => ({ name })) },
    { role: 'tool', results: calls.map(() => ({})) },
    { role: 'assistant', calls: [] },
  ];

  it('autopilot gets a longer step budget', () => {
    expect(stepBudget('autopilot')).toBeGreaterThan(stepBudget('collaborate'));
    expect(stepBudget('collaborate')).toBe(stepBudget('assist'));
  });

  it('autopilot is sent back to listen when it changed the song after its last render', () => {
    expect(autopilotNudge('autopilot', turn('get_session', 'compose'), reads)).toMatch(/render_preview/);
    expect(autopilotNudge('autopilot', turn('compose', 'render_preview'), reads)).toBeNull();
    expect(autopilotNudge('autopilot', turn('render_preview', 'compose'), reads)).toMatch(/render_preview/);
    expect(autopilotNudge('autopilot', turn('get_session'), reads)).toBeNull();
  });

  it('a failed edit does not count as a change', () => {
    const h = [{ role: 'user' }, { role: 'assistant', calls: [{ name: 'compose' }] }, { role: 'tool', results: [{ error: true }] }, { role: 'assistant', calls: [] }];
    expect(autopilotNudge('autopilot', h, reads)).toBeNull();
  });

  it('collaborate (and the other modes) are never nudged', () => {
    for (const m of ['suggest', 'assist', 'collaborate'] as const) expect(autopilotNudge(m, turn('compose'), reads)).toBeNull();
  });
});
