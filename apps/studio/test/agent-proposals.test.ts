import { describe, expect, it } from 'vitest';
import { emptyProject, type Project } from '@wubl/engine';
import { decisionsNote, MAX_PENDING, proposalView, revert, touched, tryRevert, type Proposal } from '../src/agent/proposals.ts';
import { autopilotNudge, stepBudget } from '../src/agent/modes.ts';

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
