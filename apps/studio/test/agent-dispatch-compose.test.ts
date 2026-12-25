import { expect, it } from 'vitest';
import { emptyClip, PPQ } from '@wubl/engine';
import { dispatch, editingSong, runTool } from './agent-dispatch.ts';

function phrase() {
  const s = editingSong();
  const notes = [0, 500, 1500].map(tick => ({ tick, pitch: 60, dur: 100, vel: .8 }));
  s.setClip(0, 0, { ...emptyClip('Lead'), lengthTicks: 3 * PPQ, meter: { beats: 3, unit: 4 }, notes });
  return s;
}

it('extends a waltz by a whole bar when merging a repeating row and undoes both edits together', async () => {
  const s = phrase();
  const before = s.selectedClip!;
  const result = await dispatch(s, 'write_pattern', {
    track: 1, slot: 1, mode: 'merge', grid: 3, bars: 2, pattern: { 67: '.x.' },
  });
  expect(result.result).toMatchObject({ ok: true, clip: before.name, bars: 2, notes: before.notes.length + 2 });
  const after = s.selectedClip!;
  expect(after.lengthTicks).toBe(6 * PPQ);
  expect(after.meter).toEqual(before.meter);
  expect(after.notes.filter(n => n.pitch === 60)).toEqual(before.notes);
  expect(after.notes.filter(n => n.pitch === 67).map(n => n.tick)).toEqual([PPQ, 4 * PPQ]);
  s.undo();
  expect(s.selectedClip).toBe(before);
});

it('uses a reference groove for a variation and preserves its meter through an in-place transpose', async () => {
  const s = phrase();
  const slot = (i: number) => s.project.tracks[0]!.slots[i]!;
  const source = slot(0);
  const match = (reference?: object) => runTool(s, 'transform_notes', {
    track: 1, slot: 1, to_slot: 2, ops: [{ op: 'groove_match', reference }],
  });
  const ref = { track: 2, slot: 1 };
  expect(await match()).toMatchObject({ ok: false, error: 'groove_match.reference is { track, slot }' });
  expect(await match(ref)).toMatchObject({ ok: false, error: 'groove_match.reference is an empty slot' });
  expect(slot(1)).toBeNull();
  s.setClip(1, 0, { ...emptyClip('Beat'), notes: [0, 560].map(tick => ({ tick, pitch: 36, dur: 10, vel: .7 })) });
  expect(await match(ref)).toMatchObject({ ok: true, result: { from_slot: 1, slot: 2, notes: 3 } });
  expect(slot(1)).toMatchObject({ meter: source.meter, lengthTicks: source.lengthTicks });
  expect(slot(1).notes.map(n => n.tick)).toEqual([0, 560, 1500]);
  await dispatch(s, 'transform_notes', { track: 1, slot: 2, name: ' Answer ', ops: [{ op: 'transpose', semitones: 7 }] });
  expect(slot(1).name).toBe('Answer');
  expect(slot(1).notes.map(n => n.pitch)).toEqual([67, 67, 67]);
  expect(slot(0)).toBe(source);
});

it('expands nested loop fields and arithmetic into two variations with a single undo', async () => {
  const s = phrase();
  const before = s.project;
  const semitones = { $calc: ['%', { $calc: ['/', { $calc: ['-', { $var: 'part.pitch' }, 60] }, 2] }, 12] };
  const input = { track: 1, slot: 1, to_slot: { $var: 'part.to.slot' }, ops: [{ op: 'transpose', semitones }] };
  const parts = [{ pitch: 70, to: { slot: 2 } }, { pitch: 98, to: { slot: 3 } }];
  await dispatch(s, 'composition_script', { program: [
    { each: 'part', in: parts, do: [{ tool: 'transform_notes', input }] },
  ] });
  expect(s.project.tracks[0]!.slots.slice(0, 3).map(c => c!.notes[0]!.pitch)).toEqual([60, 65, 67]);
  s.undo();
  expect(s.project).toBe(before);
});

it('rejects unknown composition operators and expressions before the first script edit', async () => {
  const s = phrase();
  const before = s.project;
  const compile = (slot: object) => runTool(s, 'composition_script', { program: [
    { tool: 'clip', input: { action: 'rename', track: 1, slot: 1, name: 'Changed' } },
    { tool: 'read_clip', input: { track: 1, slot } },
  ] });
  expect(await compile({ $calc: ['^', 2, 1] })).toMatchObject({ ok: false, error: expect.stringContaining('$calc operators') });
  expect(await compile({ $sqrt: 4 })).toMatchObject({ ok: false, error: 'unknown expression "$sqrt"' });
  expect(s.project).toBe(before);
});
