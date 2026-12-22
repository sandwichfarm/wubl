import { expect, it, vi } from 'vitest';
import { authorizeEdit, EditDecision, EditField, ProjectHistory } from '../src/edits.ts';
import { EditHistory, EditWriter, scene_destinations, track_sources } from '../src/generated/engine.js';
import { emptyProject, type Project } from '../src/project.ts';

it('rejects a stale in-flight commit and preserves the original references and labels', () => {
  const authorize = vi.fn();
  const project = emptyProject();
  const history = new ProjectHistory(project, {
    authorize, describe: () => 'edited', stale: () => new Error('moved'),
  });
  const pending = history.begin(true);
  const title = 'SYNTH\ud800';
  const next = { ...project, name: title };
  expect(history.commit(next, { label: title })).toBe(next);
  expect(history.goto(0)).toBe(project);
  expect(() => history.checkPosition(pending)).toThrow('moved');
  expect(() => history.commit(next, {}, pending)).toThrow('moved');
  expect(authorize).not.toHaveBeenCalled();
  expect(history.summaries()[0]!.label).toBe(title);
  expect(history.goto(1)).toBe(next);
  expect(history.commit(next, {})).toBeUndefined();
});

it('propagates host exceptions without changing the branch or a merged step', () => {
  const initial = emptyProject();
  const error = new Error('unknown label');
  const history = new ProjectHistory(initial, {
    authorize: () => { throw error; },
    describe: () => { throw error; },
    stale: () => new Error('moved'),
  });
  const first = { ...initial, name: 'first' };
  const writer = history.begin(false);
  history.commit(first, { label: 'name' }, writer);
  expect(() => history.commit(initial, {}, writer)).toThrow(error);
  expect(history.projects()[1]).toBe(first);
  expect(() => history.goto(0, history.begin(true))).toThrow(error);
  expect(history.past).toBe(1);
  expect(history.goto(0)).toBe(initial);
  expect(() => history.commit(first, {})).toThrow(error);
  expect(history.future).toBe(1);
});

it('refreshes only edited display rows after a late label and isolates independent histories', () => {
  const host = { authorize: vi.fn(), describe: () => 'change', stale: () => new Error('moved') };
  const first = emptyProject();
  const history = new ProjectHistory(first, host);
  const draft = new ProjectHistory(first, host);
  history.commit({ ...first }, { label: 'start' });
  const session = history.begin(true);
  expect(() => draft.checkPosition(session)).toThrow('moved');
  const second = { ...first, name: 'owned' };
  history.commit(second, { label: 'batch' }, session);
  history.commit(first, { label: 'interleaved' });
  const row = history.summaries()[0];
  expect(history.relabel(session, 'revised')).toBe(true);
  expect(history.summaries()[0]).toBe(row);
  expect(history.summaries().map(item => item.label)).toEqual(['start', 'revised', 'interleaved']);
  session.close();
  expect(history.relabel(session, 'closed')).toBe(false);
  expect(history.summaries()[1]!.label).toBe('revised');
  expect(history.projects()[2]).toBe(second);
});

function timeline(initial: Project) {
  return new ProjectHistory(initial, {
    authorize: vi.fn(), describe: () => 'edited', stale: () => new Error('moved'),
  });
}

it('never marks an unapplied redo step as a project replacement', () => {
  const first = emptyProject();
  const next = { ...first, name: 'first revision' };
  const history = timeline(first);
  history.commit(next, {});
  history.goto(0);
  history.markReplacement();
  expect(history.goto(1)).toBe(next);
  expect(history.crossedReplacement).toBe(false);
  history.markReplacement();
  expect(history.goto(0)).toBe(first);
  expect(history.crossedReplacement).toBe(true);
});

it('matches sparse unsigned IDs at the Wasm boundary without indexing memory by the largest ID', () => {
  const big = 0xffff_ffff;
  const before = new Uint32Array([big, 17, big, 91]);
  const after = new Uint32Array([17, big, 23]);
  expect(track_sources(before, after)).toEqual(new Int32Array([1, 0, -1]));
  expect(scene_destinations(before, after)).toEqual(new Int32Array([1, 0, 1, -1]));
  expect(scene_destinations([big, 17], [23, 17])).toBeUndefined();
});

it.each(['Locks', 'IsTrack', 'IsClip', 'IsDevice', 'IsParameter', 'Parameter', 'OutsideScope'] as const)(
  'stops at a failed %s permission read and propagates the host error',
  key => {
    const field = EditField[key];
    const error = new Error(`unavailable ${key}`);
    const queried: EditField[] = [];
    function inspect(item: EditField) {
      queried.push(item);
      if (item === field) throw error;
      return item === EditField.IsDevice || item === EditField.IsParameter;
    }
    const check = (reader: (item: EditField) => boolean) => authorizeEdit('assist', true, ['synth:cutoff'], true, reader);
    expect(() => check(inspect)).toThrow(error);
    expect(queried.at(-1)).toBe(field);
    expect(check(item => item === EditField.IsDevice || item === EditField.IsParameter)).toBe(EditDecision.Allow);
  },
);

it('retries an interrupted history display without duplicating already formatted rows', () => {
  const first = emptyProject();
  const history = new EditHistory(first);
  const writer = EditWriter.musician();
  try {
    const error = new Error('label unavailable');
    const render = vi.fn((label: string) => label);
    const authorize = vi.fn();
    history.commit(writer, { ...first, name: 'lead' }, undefined, 0, authorize, 'rename');
    history.commit(writer, { ...first, name: 'lead', bpm: 142 }, undefined, 0, authorize, 'tempo');
    render.mockImplementationOnce(label => label).mockImplementationOnce(() => { throw error; });
    expect(() => history.summaries(render)).toThrow(error);
    expect(history.summaries(render)).toEqual(['rename', 'tempo']);
    expect(render.mock.calls.map(([label]) => label)).toEqual(['rename', 'tempo', 'tempo']);
  } finally {
    writer.free();
    history.free();
  }
});

it('leaves both branches intact when a conflict reader fails and permits a complete retry', () => {
  const first = emptyProject(), history = timeline(first);
  const agent = history.begin(true);
  const rename = { ...first, name: 'agent' };
  const live = { ...rename, bpm: 142 };
  const future = { ...live, swing: .2 };
  history.commit(rename, {}, agent);
  history.commit(live, { label: 'tempo' });
  history.commit(future, { label: 'swing' });
  history.goto(2);
  const prior = history.projects();
  const error = new Error('extension unavailable');
  const restore = (current: Project, before: Project) => ({ ...current, name: before.name });
  expect(() => history.before(agent, () => { throw error; })).toThrow(error);
  for (const unreadable of [live, rename, future]) {
    expect(() => history.rollback(agent, (current, before) => {
      if (current === unreadable) throw error;
      return restore(current, before);
    })).toThrow(error);
    expect([history.past, history.future]).toEqual([2, 1]);
    expect(history.projects()).toHaveLength(prior.length);
    history.projects().forEach((project, index) => expect(project).toBe(prior[index]));
  }
  expect(history.rollback(agent, restore)).toEqual({ ...first, bpm: 142 });
  expect(history.summaries().map(row => row.label)).toEqual(['tempo', 'swing']);
  expect(history.goto(2)).toEqual({ ...first, bpm: 142, swing: .2 });
});

it('keeps the cursor stable when rollback cannot reconstruct an agent undo', () => {
  const first = emptyProject(), history = timeline(first);
  const agent = history.begin(true);
  const change = { ...first, name: 'agent' };
  history.commit(change, {}, agent);
  expect(history.goto(0, agent)).toBe(first);
  const error = new Error('extension unavailable');
  const read = vi.fn(() => { throw error; });
  expect(() => history.rollback(agent, read)).toThrow(error);
  expect(read).toHaveBeenCalledWith(first, change, first, true);
  expect([history.past, history.future]).toEqual([0, 1]);
  expect(history.goto(1)).toBe(change);
});
