import { expect, it, vi } from 'vitest';
import * as engine from '@wubl/engine';
import { guardViolation } from '../src/agent/guard.ts';

it('fails closed if a mismatched host asks the clip reader for a track-only field', () => {
  const song = engine.emptyProject();
  const clip = engine.emptyClip();
  const project = {
    ...song, tracks: [{ ...song.tracks[0]!, slots: [clip] }], context: { locks: [clip.id] },
  };
  const authorize = engine.authorizeEdit;
  const bridge = vi.spyOn(engine, 'authorizeEdit').mockImplementationOnce((mode, changed, locks, scoped, inspect) =>
    authorize(mode, changed, locks, scoped, (field: engine.EditField, index: number) =>
      inspect(field === engine.EditField.Value ? engine.EditField.Lane : field, index)));
  try {
    expect(() => guardViolation(project, { ...project, name: 'new' }, { mode: 'autopilot', scope: [] }))
      .toThrow(/Missing comparison/);
  } finally {
    bridge.mockRestore();
  }
});

it('does not serialize unrelated opaque module state during an ASSIST edit', () => {
  const song = engine.emptyProject();
  const toJSON = vi.fn(() => 'sample bank');
  const instrument = { id: 'guest', kind: 'test', params: {}, state: { toJSON } };
  const kept = { ...song.tracks[0]!, instrument };
  const picked = song.tracks[1]!;
  const before = { ...song, tracks: [kept, picked] };
  const after = { ...before, tracks: [kept, { ...picked, mute: true }] };
  expect(guardViolation(before, after, { mode: 'assist', scope: [picked.id] })).toBeNull();
  expect(toJSON).not.toHaveBeenCalled();
});
