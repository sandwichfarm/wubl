import { describe, expect, it, vi } from 'vitest';
import { emptyProject, type Project } from '@wubl/engine';
import { sceneRemap, trackRemap } from '../src/project-change.ts';
import { song } from './agent-session.ts';
import { ToolError } from '../src/agent/args.ts';
import type { Store } from '../src/state.svelte.ts';

describe('studio history contract', () => {
  it('distinguishes no-op identity from equal data and retains the actual snapshots', () => {
    const s = song(), initial = s.project;
    s.edit(p => p);
    expect(s.studio.setProject).not.toHaveBeenCalled();
    const state = Object.freeze({ z: new Float32Array([0.123456, -0]), a: undefined });
    const first = { ...initial.tracks[0]!, instrument: { id: 'guest', kind: 'test', params: {}, state } };
    const installed = { ...initial, tracks: [first, ...initial.tracks.slice(1)] };
    s.edit(() => installed);
    s.edit(p => ({ ...p }));
    const clone = s.project;
    expect(clone).not.toBe(installed);
    expect([s.undoCount, s.redoCount]).toEqual([2, 0]);
    s.undo();
    expect(s.project).toBe(installed);
    s.edit(p => p);
    expect([s.undoCount, s.redoCount]).toEqual([1, 1]);
    s.redo();
    expect(s.project).toBe(clone);
    expect(s.project.tracks[0]!.instrument!.state).toBe(state);
    expect(Object.keys(state)).toEqual(['z', 'a']);
    expect(s.historyProjects()).toEqual([initial, installed, clone]);
    expect(window.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 400);
  });

  it('uses a strict 800 ms gap, preserves the first wall time and tracks gestures until release', () => {
    const s = song();
    const clock = vi.spyOn(performance, 'now');
    const wall = vi.spyOn(Date, 'now');
    function tempo(at: number, bpm: number, coalesce = 'tempo') {
      clock.mockReturnValue(at);
      wall.mockReturnValue(10_000 + at);
      s.edit(p => ({ ...p, bpm }), { coalesce });
    }
    tempo(5, 120);
    tempo(804, 121);
    tempo(1604, 122);
    tempo(1605, 123, 'gesture:5');
    tempo(90_000, 124, 'gesture:5');
    tempo(90_001, 125, 'gesture:6');
    expect(s.history.map(row => [row.label, row.at])).toEqual([
      ['tempo 121 BPM', 10_005], ['tempo 122 BPM', 11_604],
      ['tempo 124 BPM', 11_605], ['tempo 125 BPM', 100_001],
    ]);
    s.goto(1.5);
    expect(s.project.bpm).toBe(122);
    expect(s.history.map(row => row.state)).toEqual(['past', 'current', 'future', 'future']);
    tempo(90_005, 126, 'gesture:6');
    expect([s.undoCount, s.redoCount]).toEqual([3, 0]);
  });

  it('keeps label ownership across nested calls, interruptions and an escaped handle', async () => {
    const s = song();
    let closed!: Store;
    await s.transact(async writer => {
      closed = writer;
      writer.labelStep('β');
      writer.renameTrack(0, 'ONE');
      await writer.transact(inner => {
        expect(inner).toBe(writer);
        inner.renameTrack(1, 'TWO');
      }, { actor: 'you', label: 'ignored' });
      s.renameTrack(3, 'FOUR');
      writer.labelStep('Δ');
      writer.renameTrack(2, 'THREE');
    }, { actor: 'agent' });
    closed.labelStep('too late');
    closed.renameTrack(4, 'FIVE');
    expect(s.history.map(r => [r.actor, r.label])).toEqual([
      ['agent', 'Δ'], ['you', 'rename track 4 → FOUR'], ['agent', 'Δ'], ['agent', 'Δ'],
    ]);
    s.agentMode = 'suggest';
    expect(() => closed.renameTrack(0, 'late')).toThrow(/SUGGEST/);
    s.goto(0);
    expect(s.project.tracks[0]!.name).toBe('1');
  });

  it('restores a detached redo branch and a step evicted by the 200 step limit', async () => {
    const s = song();
    const change = (i: number) => s.edit(p => ({ ...p, name: String(i) }));
    for (let i = 1; i <= 201; i++) change(i);
    const original = s.history;
    const fail = () => s.transact(writer => {
      writer.edit(p => ({ ...p, name: 'discard' }));
      throw new ToolError('cancel');
    }, { atomic: true, actor: 'agent' });
    await expect(fail()).rejects.toThrow('cancel');
    expect(s.history).toEqual(original);
    s.goto(-1);
    expect(s.project.name).toBe('1');
    await expect(fail()).rejects.toThrow('cancel');
    expect([s.undoCount, s.redoCount]).toEqual([0, 200]);
    s.goto(Infinity);
    expect(s.project.name).toBe('201');
    expect(s.history).toEqual(original);
  });

  it('validates agent navigation before crossing a project load and resets the epoch only on crossing', async () => {
    const s = song();
    Object.assign(s.studio.scheduler, { stop: vi.fn(), backToTimeline: vi.fn(), seek: vi.fn() });
    s.replaceProject(emptyProject('new'));
    s.setLock('tempo', true);
    expect(s.projectEpoch).toBe(1);
    await expect(s.transact(writer => writer.goto(0), { actor: 'agent' }))
      .rejects.toThrow(/that undo would locks are the musician/);
    expect([s.undoCount, s.redoCount, s.projectEpoch]).toEqual([2, 0, 1]);
    s.undo();
    expect(s.projectEpoch).toBe(1);
    s.undo();
    expect(s.projectEpoch).toBe(2);
    s.goto(2);
    expect(s.projectEpoch).toBe(3);
    const invalidated = vi.fn((p: Project) => p);
    await expect(s.transact(writer => {
      s.clearHistory();
      writer.edit(invalidated);
    })).rejects.toThrow(/History moved/);
    expect(invalidated).not.toHaveBeenCalled();
    expect(s.history).toEqual([]);
  });

  it('uses the tool name when navigation alone creates a proposal', async () => {
    const s = song(), initial = s.project;
    s.renameTrack(0, 'lead');
    const changed = s.project;
    await s.transact(writer => {
      writer.undo();
      const proposal = writer.recordProposal('history', {});
      expect(proposal?.label).toBe('history');
      expect(proposal?.before).toBe(changed);
      expect(proposal?.after).toBe(initial);
    }, { actor: 'agent' });
    expect([s.undoCount, s.redoCount]).toEqual([0, 1]);
  });

  it('remaps by imported track ID and scene identity before delivering the new snapshot', () => {
    const s = song();
    const events: unknown[] = [];
    vi.mocked(s.studio.scheduler.reorderTracks).mockImplementation(from => { events.push(from); });
    Object.assign(s.studio.scheduler, { remapRows: (to: number[]) => events.push(to) });
    vi.mocked(s.studio.setProject).mockImplementation(p => { events.push(p.name); });
    const [a, b] = s.project.tracks;
    const [x, y] = s.project.scenes;
    s.edit(p => ({ ...p, tracks: [a!, { ...b!, id: a!.id }, b!], scenes: [x!, y!] }), { label: 'import' });
    events.length = 0;
    s.edit(p => ({ ...p, tracks: [b!, a!], scenes: [y!, x!], name: 'moved' }));
    expect(events).toEqual([[2, 0], [1, 0], 'moved']);
    events.length = 0;
    s.undo();
    expect(events).toEqual([[1, 1, 0], [1, 0], 'untitled']);
  });
});

it('reuses track identity only while IDs retain their order and first occurrence', () => {
  const { tracks } = emptyProject();
  const edited = tracks.map(t => ({ ...t, mute: true }));
  expect(trackRemap(tracks, tracks)).toBeNull();
  expect(trackRemap(tracks, edited)).toBeNull();
  expect(trackRemap(edited, [...edited])).toBeNull();
  const repeated = [edited[0]!, edited[0]!, ...edited.slice(2)];
  const origins = tracks.map((_, i) => i === 1 ? 0 : i);
  const first = trackRemap(edited, repeated);
  expect(first).toEqual(origins);
  first!.fill(-1);
  expect(trackRemap(edited, repeated)).toEqual(origins);
  expect(trackRemap(edited, [])).toEqual([]);
  expect(trackRemap(repeated, [...repeated])).toEqual(origins);
  expect(trackRemap(repeated, [])).toEqual([]);
});

it('preserves the first matching scene and drops missing, moved-away or empty replacements', () => {
  const [x, y] = emptyProject().scenes;
  const before = [x!, y!];
  const sparse = Array<Project['scenes'][number]>(2);
  sparse[0] = x!;
  const first = sceneRemap(before, sparse);
  expect(first).toEqual([0, -1]);
  first!.fill(-1);
  expect(sceneRemap(before, sparse)).toEqual([0, -1]);
  expect(sceneRemap(sparse, before)).toBeNull();
  expect(sceneRemap(before, [y!, y!])).toEqual([-1, 0]);
  expect(sceneRemap([x!, x!, y!], [y!, x!, x!])).toEqual([1, 1, 0]);
  expect(sceneRemap(before, [{ ...x! }, y!, x!])).toEqual([2, 1]);
});

it('drops only identical proposal data, preserving ordered keys and changes outside tracks', async () => {
  const s = song();
  const propose = (change: (p: Project) => Project) => s.transact(writer => {
    writer.edit(change);
    return writer.recordProposal('edit', {});
  }, { actor: 'agent' });
  expect(await propose(p => ({ ...p }))).toBeNull();
  const order = await propose(({ name, ...rest }) => ({ ...rest, name }));
  expect(order?.tracks).toEqual([]);
  expect(order?.parts).toEqual([]);
  const tempo = await propose(p => ({ ...p, bpm: 139 }));
  expect(tempo?.parts).toEqual(['tempo']);
});

it('a nonnumeric history position refreshes the current snapshot without jumping to the start', () => {
  const s = song();
  expect(() => s.goto(NaN)).toThrow(TypeError);
  s.renameTrack(0, 'LEAD');
  const current = s.project;
  s.renameTrack(1, 'BASS');
  s.undo();
  s.edit(p => ({ ...p, name: 'audition' }), { history: false });
  s.goto(NaN);
  expect(s.project).toBe(current);
  expect([s.undoCount, s.redoCount]).toEqual([1, 1]);
  s.goto(0);
  s.goto(NaN);
  expect([s.undoCount, s.redoCount]).toEqual([0, 2]);
});

it('a late agent label and rollback leave the musician’s replacement branch intact', async () => {
  const s = song(), initial = s.project;
  const pending = s.transact(async writer => {
    writer.renameTrack(0, 'AGENT');
    await Promise.resolve();
    writer.labelStep('discarded');
    throw new ToolError('cancel');
  }, { actor: 'agent', atomic: true });
  s.undo();
  s.renameTrack(1, 'BASS');
  const branch = s.project;
  const displayed = s.history;
  expect(displayed.map(step => step.label)).toEqual(['rename track 2 → BASS']);
  await expect(pending).rejects.toThrow('cancel');
  expect(s.history).toEqual(displayed);
  expect(s.project).toBe(branch);
  expect([s.undoCount, s.redoCount]).toEqual([1, 0]);
  s.undo();
  expect(s.project).toBe(initial);
  s.redo();
  expect(s.project).toBe(branch);
});
