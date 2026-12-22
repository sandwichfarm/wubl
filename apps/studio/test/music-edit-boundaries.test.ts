import { expect, it } from 'vitest';
import { PPQ, TICKS_PER_BAR as BAR, type Note } from '@wubl/engine';
import { extractMotifs, selectNotes, transformNotes } from '../src/music/transform.ts';

const note = (tick: number, pitch: number): Note => ({ tick, pitch, dur: 1, vel: 0.75 });
const ctx = { bpm: 120, lengthTicks: BAR };

it('intersects inclusive pitch and bar ranges before counting every second onset in time order', () => {
  const notes = [
    note(3 * BAR, 64), note(BAR - 1, 60), note(2 * BAR, 59), note(BAR, 65),
    note(3 * BAR - 1, 60), note(2 * BAR + 10, 66), note(BAR + PPQ, 62),
  ];
  const range = { pitch_range: [60, 65], bars: [2, 3] } as const;
  expect(selectNotes(notes, range)).toEqual([false, false, false, true, true, false, true]);
  expect(selectNotes(notes, { ...range, every: 2 })).toEqual([false, false, false, false, false, false, true]);
  expect(selectNotes(notes, { ...range, every: 2, offset: 1 })).toEqual([false, false, false, true, true, false, false]);
  expect(() => selectNotes(notes, { pitch_range: [60, 59] })).toThrow(/from ≤ to/);
  expect(() => selectNotes(notes, { bars: [0, 1] })).toThrow(/bars from/);
});

it('preserves identity and note effects when shifting against either end of the clip changes nothing', () => {
  const first = { ...note(0, 60), fx: [{ id: 'vib', value: 0.75 }] };
  const last = note(BAR - 1, 72);
  for (const [pitch, ticks] of [[60, -120], [72, 120]] as const) {
    const result = transformNotes([first, last], { select: { pitch }, ops: [{ op: 'shift', ticks }] }, { bpm: 120, lengthTicks: BAR });
    expect(result.changed).toBe(0);
    expect(result.notes[0]).toBe(first);
    expect(result.notes[1]).toBe(last);
    expect(result.notes[0]!.fx).toBe(first.fx);
  }
});

it('selects chord bottoms per onset, restricting legato by pitch when requested', () => {
  const notes = [note(0, 60), note(0, 64), note(PPQ, 62), note(2 * PPQ, 60), note(2 * PPQ, 67)];
  expect(selectNotes(notes, { bottom_note: true })).toEqual([true, false, true, true, false]);
  expect(selectNotes(notes, { top_note: true, bottom_note: true })).toEqual([false, false, true, false, false]);
  const extend = (legato: boolean | string) => transformNotes(notes, {
    select: { pitch: 60 }, ops: [{ op: 'length', legato, set_beats: 0.25 }],
  }, ctx);
  expect(extend('pitch').notes[0]!.dur).toBe(2 * PPQ);
  expect(extend('any').notes[0]!.dur).toBe(PPQ);
  expect(extend(false).notes[0]!.dur).toBe(PPQ / 4);
  expect(extend(true).notes[1]).toBe(notes[1]);
  expect(() => extend('sustain')).toThrow(/length.legato/);
});

it('respects a requested voice-leading register and preserves a line when the selection has no chords', () => {
  const notes = [note(0, 60), note(0, 64), note(0, 67), note(PPQ, 84), note(PPQ, 88), note(PPQ, 91)];
  const ops = [{ op: 'voice_lead', register: [60, 67] }];
  const result = transformNotes(notes, { ops }, ctx);
  expect(result.notes.map(n => n.pitch)).toEqual([60, 64, 67, 60, 64, 67]);
  expect(result.changed).toBe(3);
  const line = transformNotes(notes, { select: { top_note: true }, ops }, ctx);
  expect(line.changed).toBe(0);
  const empty = transformNotes(notes, { select: { pitch: 0 }, ops: [{ op: 'invert' }, { op: 'retrograde' }] }, ctx);
  expect(empty.notes).toEqual(notes);
  expect(empty.changed).toBe(0);
});

it('folds a transposition by octaves only after crossing the MIDI boundary', () => {
  const notes = [note(0, 0), note(PPQ, 127)];
  const transpose = (semitones: number) => transformNotes(notes, { ops: [{ op: 'transpose', semitones }] }, ctx).notes.map(n => n.pitch);
  expect(transpose(-1)).toEqual([11, 126]);
  expect(transpose(1)).toEqual([1, 116]);
  expect(transpose(-25)).toEqual([11, 102]);
  expect(transpose(25)).toEqual([25, 116]);
});

it('keeps the final triplet inside the clip and orders tied notes deterministically before seeded filtering', () => {
  const notes = [note(81, 60), note(81, 60), note(319, 62), note(BAR - 1, 64)];
  const selected = selectNotes(notes, { pitch: [60, 62], chance: 1, every: 2 });
  expect(selected).toEqual([false, true, false, false]);
  const result = transformNotes(notes, { ops: [{ op: 'quantise', triplet: true }] }, ctx);
  expect(result.notes.map(n => n.tick)).toEqual([160, 160, 320, BAR - 160]);
  expect(result.summary).toContain('1/16T');
});

it('composes bounded velocity, beat shifting and directional scale fitting on the selected notes only', () => {
  const notes = [{ ...note(0, 61), vel: 0.05 }, note(PPQ, 63), note(2 * PPQ, 72)];
  const result = transformNotes(notes, {
    select: { pitch: [61, 63] },
    ops: [
      { op: 'velocity', add: 0.1, min: 0.25, max: 0.8 },
      { op: 'shift', beats: 0.5 }, { op: 'fit_scale', key: 'C', mode: 'up' },
    ],
  }, ctx);
  expect(result.notes.map(n => [n.tick, n.pitch, n.vel])).toEqual([[480, 62, 0.25], [1440, 64, 0.8], [1920, 72, 0.75]]);
  expect(result.notes[2]).toBe(notes[2]);
});

it('rejects broken references and invalid edit contexts before changing selected notes', () => {
  const notes = [note(0, 64), note(0, 67)];
  const cases = [
    [{ op: 'velocity' }, /velocity needs/],
    [{ op: 'variation', amount: 0.5, keep_rhythm: 1 }, /true or false/],
    [{ op: 'fit_scale', key: 12 }, /must be a key/],
    [{ op: 'groove_match', reference: [] }, /non-empty list/],
    [{ op: 'groove_match', reference: [{ tick: 'later' }] }, /numeric tick/],
    [{ op: 'voice_lead', register: [60] }, /from, to/],
  ] as const;
  for (const [op, reason] of cases) expect(() => transformNotes(notes, { ops: [op] }, ctx), op.op).toThrow(reason);
  expect(() => selectNotes(notes, { step_of_bar: [] })).toThrow(/list of 16th/);
  expect(() => selectNotes(notes, { offset: 2 })).toThrow(/only works with every/);
  expect(() => transformNotes(notes, { ops: [] }, ctx)).toThrow(/non-empty list/);
  for (const invalid of [{ ...ctx, bpm: 0 }, { ...ctx, lengthTicks: 0 }]) {
    expect(() => transformNotes(notes, { ops: [{ op: 'delete' }] }, invalid)).toThrow(/clip context/);
  }
  expect(notes).toEqual([note(0, 64), note(0, 67)]);
});

it('applies seeded variation to a dense pattern without inventing pitches or moving kept onsets', () => {
  const pool = [36, 41, 49, 61, 72, 76];
  const notes = Array.from({ length: 2048 }, (_, i) => note(i * 15, pool[i % pool.length]!));
  const before = structuredClone(notes);
  const vary = (seed: number) => transformNotes(notes, {
    ops: [{ op: 'variation', amount: 1, keep_rhythm: true, seed }],
  }, { bpm: 123.45, lengthTicks: 8 * BAR });
  const result = vary(0x9acf);
  expect(result.notes).toEqual(vary(0x9acf).notes);
  expect(result.notes).not.toEqual(vary(0x9ace).notes);
  expect(result.notes.map(n => n.tick)).toEqual(notes.map(n => n.tick));
  expect(result.notes.every(n => pool.includes(n.pitch))).toBe(true);
  expect(result.changed).toBe(result.notes.filter((n, i) => n.pitch !== notes[i]!.pitch).length);
  expect(result.changed).toBeGreaterThan(0);
  expect(notes).toEqual(before);
});

it('ranks transposed motifs by frequency and removes fragments contained in a longer equal-frequency phrase', () => {
  const top = [60, 62, 64, 67, 65, 67, 69, 72, 76, 78, 80];
  const notes = top.flatMap((pitch, beat) => [note(beat * PPQ, pitch), note(beat * PPQ, 36)]);
  const phrases = extractMotifs(notes, { min_len: 3, max_len: 4 });
  expect(phrases).toEqual([
    { notes: '+2 +2 @ 1 1', length: 3, occurrences: [{ bar: 1, beat: 1 }, { bar: 2, beat: 1 }, { bar: 3, beat: 1 }] },
    { notes: '+2 +2 +3 @ 1 1 1', length: 4, occurrences: [{ bar: 1, beat: 1 }, { bar: 2, beat: 1 }] },
  ]);
  expect(extractMotifs(notes, { min_len: 3, max_len: 3 })[1]).toMatchObject({
    notes: '+2 +3 @ 1 1', occurrences: [{ bar: 1, beat: 2 }, { bar: 2, beat: 2 }],
  });
});
