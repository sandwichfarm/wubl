import { expect, it, vi } from 'vitest';
import { ProjectHistory } from '../src/edits.ts';
import { emptyProject } from '../src/project.ts';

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
