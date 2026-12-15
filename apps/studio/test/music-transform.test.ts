import { describe, expect, it } from 'vitest';
import type { Note } from '@wubl/engine';
import { compilePattern } from '../src/music/pattern.ts';
import { movement, scalePitchClasses } from '../src/music/theory.ts';
import { extractMotifs, selectNotes, transformNotes } from '../src/music/transform.ts';

const VOICES = ['KICK', 'SNARE', 'CH', 'OH', 'CLAP', 'RIM', 'TOM', 'PERC'];
const ctx = { bpm: 120, lengthTicks: 3840, voices: VOICES };
const n = (tick: number, dur: number, pitch: number, vel = 0.8): Note => ({ tick, dur, pitch, vel });
const groove = compilePattern({ pattern: { KICK: 'X... ..x. X... ..x.', SNARE: '.... X... .... X...', CH: 'x.x. x.x. x.x. x.x.' } }, { voices: VOICES }).notes;

/** Every unselected note comes back as the same object. */
function untouched(before: readonly Note[], after: readonly Note[], mask: readonly boolean[]) {
  for (let i = 0; i < before.length; i++) if (!mask[i]) expect(after).toContain(before[i]);
}

describe('selectNotes', () => {
  it('combines criteria', () => {
    const hats = selectNotes(groove, { pitch: 'CH', every: 2 }, ctx);
    expect(groove.filter((_, i) => hats[i]).map((x) => x.tick)).toEqual([480, 1440, 2400, 3360]);
    expect(groove.filter((_, i) => selectNotes(groove, { pitch: 'ch', every: 2, offset: 1 }, ctx)[i]).map((x) => x.tick)).toEqual([0, 960, 1920, 2880]);
    expect(selectNotes(groove, { beats: [1, 1.5] }, ctx).filter(Boolean).length).toBe(3); // kick + hat at 0, hat at 480
    expect(selectNotes(groove, { beats: [2, 2] }, ctx).filter(Boolean).length).toBe(4); // beat 2: snare + hat at 960, kick + hat at 1440
    expect(groove.filter((_, i) => selectNotes(groove, { step_of_bar: [7, 15] }, ctx)[i]).map((x) => [x.tick, x.pitch])).toEqual([[1440, 36], [1440, 38], [3360, 36], [3360, 38]]);
    expect(groove.filter((_, i) => selectNotes(groove, { offbeat: true, pitch: 36 }, ctx)[i]).map((x) => x.tick)).toEqual([1440, 3360]);
    expect(groove.filter((_, i) => selectNotes(groove, { downbeat: true, velocity_range: [0.9, 1] }, ctx)[i]).length).toBe(4);
    expect(groove.filter((_, i) => selectNotes(groove, { top_note: true }, ctx)[i]).every((x) => x.pitch === 38)).toBe(true);
    expect(selectNotes(groove, undefined, ctx).every(Boolean)).toBe(true);
    const c1 = selectNotes(groove, { chance: 0.5, seed: 1 }, ctx);
    expect(selectNotes(groove, { chance: 0.5, seed: 1 }, ctx)).toEqual(c1);
    expect(selectNotes(groove, { chance: 0.5, seed: 2 }, ctx)).not.toEqual(c1);
    expect(() => selectNotes(groove, { pitch: 'COWBELL' }, ctx)).toThrow(/voices are: KICK, SNARE/);
    expect(() => selectNotes(groove, { colour: 'red' } as never, ctx)).toThrow(/Unknown field "colour" in select/);
  });

  it('aligns the mask with unsorted input', () => {
    const notes = [n(960, 10, 60), n(0, 10, 60), n(480, 10, 60)];
    expect(selectNotes(notes, { every: 2 }, ctx)).toEqual([false, false, true]);
  });
});

describe('transformNotes', () => {
  it('softens every second hi-hat and nothing else', () => {
    const r = transformNotes(groove, { select: { pitch: 'CH', every: 2 }, ops: [{ op: 'velocity', multiply: 0.75 }] }, ctx);
    expect(r.changed).toBe(4);
    expect(r.summary).toBe('4 notes: velocity ×0.75');
    const hats = r.notes.filter((x) => x.pitch === 38);
    expect(hats.map((x) => [x.tick, x.vel])).toEqual([[0, 0.8], [480, 0.6], [960, 0.8], [1440, 0.6], [1920, 0.8], [2400, 0.6], [2880, 0.8], [3360, 0.6]].map(([t, v]) => [t, expect.closeTo(v!, 9)]));
    untouched(groove, r.notes, selectNotes(groove, { pitch: 'CH', every: 2 }, ctx));
    expect(r.notes.length).toBe(groove.length);
  });

  it('shifts by ms and clamps inside the clip', () => {
    const r = transformNotes([n(0, 240, 60), n(3800, 240, 62)], { ops: [{ op: 'shift', ms: 25 }] }, ctx);
    // 25 ms at 120 bpm = 48 ticks.
    expect(r.notes).toEqual([n(48, 240, 60), n(3839, 1, 62)]);
    expect(r.summary).toBe('2 notes: shift +25 ms');
  });

  it('sets lengths and legato', () => {
    const notes = [n(0, 100, 60), n(480, 100, 62), n(1440, 100, 64)];
    expect(transformNotes(notes, { ops: [{ op: 'length', legato: true }] }, ctx).notes.map((x) => x.dur)).toEqual([480, 960, 100]);
    expect(transformNotes(notes, { ops: [{ op: 'length', set_beats: 0.5 }] }, ctx).notes.map((x) => x.dur)).toEqual([480, 480, 480]);
    expect(transformNotes(notes, { ops: [{ op: 'length', multiply: 2 }] }, ctx).notes.map((x) => x.dur)).toEqual([200, 200, 200]);
  });

  it('transposes by semitones and scale steps', () => {
    const notes = [n(0, 10, 60), n(10, 10, 62), n(20, 10, 64)];
    expect(transformNotes(notes, { ops: [{ op: 'transpose', octaves: 1, semitones: -1 }] }, ctx).notes.map((x) => x.pitch)).toEqual([71, 73, 75]);
    expect(transformNotes(notes, { ops: [{ op: 'transpose', scale_steps: 2, key: 'C major' }] }, ctx).notes.map((x) => x.pitch)).toEqual([64, 65, 67]);
    expect(() => transformNotes(notes, { ops: [{ op: 'transpose', scale_steps: 1 }] }, ctx)).toThrow(/needs a key/);
  });

  it('fits pitches to a scale', () => {
    const notes = Array.from({ length: 24 }, (_, i) => n(i * 100, 50, 48 + i));
    const r = transformNotes(notes, { ops: [{ op: 'fit_scale', key: 'F# minor' }] }, ctx);
    const pcs = new Set(scalePitchClasses('F# minor'));
    expect(r.notes.every((x) => pcs.has(x.pitch % 12))).toBe(true);
    expect(r.notes.every((x, i) => Math.abs(x.pitch - notes[i]!.pitch) <= 1)).toBe(true);
  });

  it('quantises and swings', () => {
    const q = transformNotes([n(250, 100, 60), n(470, 100, 60)], { ops: [{ op: 'quantise', grid: 16, strength: 0.5 }] }, ctx);
    expect(q.notes.map((x) => x.tick)).toEqual([245, 475]);
    const s = transformNotes([n(0, 100, 60), n(240, 100, 60), n(480, 100, 60)], { ops: [{ op: 'swing', amount: 75 }] }, ctx);
    expect(s.notes.map((x) => x.tick)).toEqual([0, 360, 480]);
    // Swinging again sets the position rather than adding: 60% then 66% lands at 317, not 365.
    const s60 = transformNotes([n(240, 100, 60)], { ops: [{ op: 'swing', amount: 60 }] }, ctx).notes;
    expect(s60.map((x) => x.tick)).toEqual([288]);
    expect(transformNotes(s60, { ops: [{ op: 'swing', amount: 66 }] }, ctx).notes.map((x) => x.tick)).toEqual([317]);
  });

  it('humanises deterministically', () => {
    const notes = Array.from({ length: 8 }, (_, i) => n(i * 480, 100, 60));
    const op = { op: 'humanise', timing_ms: 10, velocity: 0.2, seed: 9 };
    const a = transformNotes(notes, { ops: [op] }, ctx);
    expect(transformNotes(notes, { ops: [op] }, ctx)).toEqual(a);
    expect(transformNotes(notes, { ops: [{ ...op, seed: 10 }] }, ctx).notes).not.toEqual(a.notes);
    expect(a.notes.every((x, i) => Math.abs(x.tick - notes[i]!.tick) <= 20)).toBe(true);
  });

  it('inverts and reverses exactly', () => {
    const inv = transformNotes([n(0, 10, 60), n(10, 10, 64), n(20, 10, 67)], { ops: [{ op: 'invert' }] }, ctx);
    expect(inv.notes.map((x) => x.pitch)).toEqual([60, 56, 53]);
    expect(transformNotes([n(0, 10, 60), n(10, 10, 64)], { ops: [{ op: 'invert', axis: 'D4' }] }, ctx).notes.map((x) => x.pitch)).toEqual([64, 60]);
    const ret = transformNotes([n(0, 240, 60), n(480, 480, 62), n(1200, 240, 64)], { ops: [{ op: 'retrograde' }] }, ctx);
    expect(ret.notes).toEqual([n(0, 240, 64), n(480, 480, 62), n(1200, 240, 60)]);
  });

  it('strums simultaneous notes', () => {
    const chord = [n(0, 960, 60), n(0, 960, 64), n(0, 960, 67), n(960, 960, 60), n(960, 960, 64)];
    const up = transformNotes(chord, { ops: [{ op: 'strum', ms: 10 }] }, ctx);
    expect(up.notes.map((x) => [x.tick, x.pitch, x.dur])).toEqual([[0, 60, 960], [19, 64, 941], [38, 67, 922], [960, 60, 960], [979, 64, 941]]);
    const alt = transformNotes(chord, { ops: [{ op: 'strum', ms: 10, direction: 'alternate' }] }, ctx);
    expect(alt.notes.filter((x) => x.tick >= 960).map((x) => [x.tick, x.pitch])).toEqual([[960, 64], [979, 60]]);
  });

  it('thins, keeping accents', () => {
    const r = transformNotes(groove, { ops: [{ op: 'thin', keep: 0, protect_accents: true }] }, ctx);
    expect(r.notes).toEqual(groove.filter((x) => x.vel >= 0.85));
    const half = transformNotes(groove, { select: { pitch: 'CH' }, ops: [{ op: 'thin', keep: 0.5 }] }, ctx);
    // Strong beats go last: the quarter-note hats stay.
    expect(half.notes.filter((x) => x.pitch === 38).map((x) => x.tick)).toEqual([0, 960, 1920, 2880]);
  });

  it('ratchets, deletes and duplicates', () => {
    expect(transformNotes([n(0, 480, 60)], { ops: [{ op: 'ratchet', count: 3 }] }, ctx).notes).toEqual([n(0, 160, 60), n(160, 160, 60), n(320, 160, 60)]);
    const d = transformNotes(groove, { select: { pitch: 'SNARE' }, ops: [{ op: 'delete' }] }, ctx);
    expect(d.notes.length).toBe(groove.length - 2);
    expect(d.changed).toBe(2);
    const dup = transformNotes([n(0, 480, 60), n(2880, 480, 62)], { ops: [{ op: 'duplicate', beats: 2 }] }, ctx);
    expect(dup.notes).toEqual([n(0, 480, 60), n(1920, 480, 60), n(2880, 480, 62)]);
    expect(dup.changed).toBe(1);
  });

  it('varies deterministically and stays in the scale', () => {
    const line = compilePattern({ melody: '1 2 3 4 5 6 7 8 8 7 6 5 4 3 2 1', key: 'D minor', grid: 16 }).notes;
    const op = { op: 'variation', amount: 0.6, seed: 4, scale: 'D minor' };
    const a = transformNotes(line, { ops: [op] }, ctx);
    expect(transformNotes(line, { ops: [op] }, ctx)).toEqual(a);
    expect(a.changed).toBeGreaterThan(0);
    expect(transformNotes(line, { ops: [{ ...op, seed: 5 }] }, ctx).notes).not.toEqual(a.notes);
    const pcs = new Set(scalePitchClasses('D minor'));
    expect(a.notes.every((x) => pcs.has(x.pitch % 12))).toBe(true);
    const kept = transformNotes(line, { ops: [{ ...op, keep_rhythm: true }] }, ctx);
    expect(kept.notes.map((x) => [x.tick, x.dur])).toEqual(line.map((x) => [x.tick, x.dur]));
  });

  it('pulls starts toward a reference groove', () => {
    const ref = [n(0, 10, 36), n(560, 10, 36)];
    const notes = [n(0, 100, 60), n(500, 100, 60), n(1500, 100, 60)];
    expect(transformNotes(notes, { ops: [{ op: 'groove_match', reference: ref }] }, ctx).notes.map((x) => x.tick)).toEqual([0, 560, 1500]);
    expect(transformNotes(notes, { ops: [{ op: 'groove_match', reference: ref, strength: 0.5 }] }, ctx).notes.map((x) => x.tick)).toEqual([0, 530, 1500]);
  });

  it('re-voices chords with less movement, keeping pitch classes', () => {
    const notes = [
      ...[60, 64, 67].map((p) => n(0, 960, p)),
      ...[53, 57, 60].map((p) => n(960, 960, p)),
      ...[67, 71, 74].map((p) => n(1920, 960, p)),
    ];
    const r = transformNotes(notes, { ops: [{ op: 'voice_lead' }] }, ctx);
    const at = (ns: readonly Note[], t: number) => ns.filter((x) => x.tick === t).map((x) => x.pitch).sort((a, b) => a - b);
    const cost = (ns: readonly Note[]) => movement(at(ns, 0), at(ns, 960)) + movement(at(ns, 960), at(ns, 1920));
    expect(cost(r.notes)).toBeLessThan(cost(notes));
    for (const t of [0, 960, 1920]) expect(at(r.notes, t).map((p) => p % 12).sort()).toEqual(at(notes, t).map((p) => p % 12).sort());
    expect(at(r.notes, 0)).toEqual([60, 64, 67]);
  });

  it('chains ops and reports them', () => {
    const r = transformNotes(groove, { select: { pitch: 'KICK' }, ops: [{ op: 'velocity', set: 0.5 }, { op: 'shift', ticks: 12 }] }, ctx);
    expect(r.summary).toBe('4 notes: velocity =0.5, shift +12 ticks');
    expect(r.notes.filter((x) => x.pitch === 36).map((x) => [x.tick, x.vel])).toEqual([[12, 0.5], [1452, 0.5], [1932, 0.5], [3372, 0.5]]);
    untouched(groove, r.notes, selectNotes(groove, { pitch: 'KICK' }, ctx));
  });

  it('errors usefully', () => {
    expect(() => transformNotes(groove, { ops: [{ op: 'explode' }] }, ctx)).toThrow(/Unknown op "explode".*Ops: velocity, shift/);
    expect(() => transformNotes(groove, { ops: [{ op: 'velocity', times: 2 }] }, ctx)).toThrow(/Unknown field "times" in op "velocity"/);
    expect(() => transformNotes(groove, { ops: [{ op: 'swing', amount: 90 }] }, ctx)).toThrow(/from 50 to 75/);
  });
});

describe('extractMotifs', () => {
  it('finds a repeated phrase in any transposition', () => {
    const phrase = (t0: number, p0: number) => [n(t0, 240, p0), n(t0 + 240, 240, p0 + 2), n(t0 + 480, 480, p0 + 4)];
    const notes = [...phrase(0, 60), n(1200, 240, 50), ...phrase(1920, 65), ...phrase(3840, 62)];
    const m = extractMotifs(notes);
    expect(m[0]).toEqual({ notes: '+2 +2 @ 0.25 0.25', length: 3, occurrences: [{ bar: 1, beat: 1 }, { bar: 1, beat: 3 }, { bar: 2, beat: 1 }] });
  });
});
