import { describe, expect, it } from 'vitest';
import { emptyClip, emptyProject, Scheduler, TICKS_PER_BAR as BAR, type Note } from '@wubl/engine';
import { applyNoteFx, type FxTarget } from '../src/music/notefx.ts';
import { compilePattern, MAX_BARS } from '../src/music/pattern.ts';
import { movement, noteNumber, parseChord, parseKey, placePitchClasses, romanChord, scaleDegree, snapToKey, voice } from '../src/music/theory.ts';

function playback(notes: readonly Note[], bars: number) {
  const project = emptyProject();
  const clip = { ...emptyClip(), notes, lengthTicks: bars * BAR };
  const first = project.tracks[0]!;
  const track = { ...first, slots: [clip, ...first.slots.slice(1)] };
  const scheduler = new Scheduler({ ...project, bpm: 120, swing: 0, tracks: [track] }, 48000, 512);
  scheduler.launch(0, 0);
  return scheduler;
}

describe('written patterns through the Rust scheduler', () => {
  it('schedules dense repeats on exact frames with a clipped velocity curve that restarts on every bar', () => {
    const result = compilePattern({ grid: 32, bars: MAX_BARS, pattern: { 60: 'x' }, velocity_curve: [0, 0.5, 1, 2] });
    expect(result.notes).toHaveLength(MAX_BARS * 32);
    expect(result.notes.at(-1)).toEqual({ pitch: 60, tick: MAX_BARS * BAR - 120, dur: 120, vel: 1 });
    const scheduler = playback(result.notes, result.bars);
    const events = Array.from({ length: 375 }, () => scheduler.next().notes[0]!).flat();
    const on = events.filter(e => e.kind === 'on');
    expect(on).toHaveLength(64);
    expect(on.map(e => e.t)).toEqual(Array.from({ length: 64 }, (_, step) => step * 3000));
    expect(on.map(e => e.vel)).toEqual(Array.from({ length: 64 }, (_, i) => [0.01, 0.4, 0.8, 1][Math.floor(i / 8) % 4]));
    expect(events.filter(e => e.kind === 'off').map(e => e.t)).toEqual(on.slice(1).map(e => e.t));
  });

  it('reports orphan ties only once per row and keeps valid holds in a seven-step bar', () => {
    const result = compilePattern({ grid: 7, pattern: { 42: '__x_.__' }, velocity_curve: [0.5, 1] }, { barTicks: 3360 });
    expect(result.notes).toEqual([{ pitch: 42, tick: 960, dur: 960, vel: 0.4 }]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/tie has no hit/);
  });

  it('resolves repeated pitch rows by loudness, breaking equal-velocity ties by duration', () => {
    const pattern = { 36: 'R.x.', C2: 'X.x_', 38: '.o..' };
    const velocity = { normal: 0.65, accent: 0.95, ghost: 0.12 };
    const result = compilePattern({ pattern, grid: 4, velocity });
    expect(result.notes.map(n => [n.tick, n.dur, n.vel])).toEqual([
      [0, 960, 0.95], [320, 320, 0.65], [640, 320, 0.65], [960, 960, 0.12], [1920, 1920, 0.65],
    ]);
    const rotated = compilePattern({ grid: 4, euclid: { 36: [1, 4, -1] }, velocity: {} });
    expect(rotated.notes).toEqual([{ tick: 2880, pitch: 36, dur: 960, vel: 0.8 }]);
    expect(() => compilePattern({ pattern: { missing: 'x' } })).toThrow(/No drum voices/);
  });

  it('applies the curve at the signed humanised position, then clips early hits and drops late hits', () => {
    const early = compilePattern({ pattern: { 60: 'x...' }, grid: 4, velocity_curve: [1, 0.5], humanise: { timing_ms: 100, seed: 7 } }, { bpm: 120 });
    expect(early.notes).toEqual([{ tick: 0, pitch: 60, dur: 960, vel: 0.4 }]);
    const late = compilePattern({ grid: 32, pattern: { 60: '.'.repeat(31) + 'x' }, humanise: { timing_ms: 100, seed: 4 } }, { bpm: 120 });
    expect(late.notes).toEqual([]);
    expect(late.warnings).toEqual(['1 note(s) fell past the end of the clip and were dropped.']);
  });

  it('keeps the edges of MIDI and reports only pitches beyond them after transposition', () => {
    const pattern = { 0: 'x...', 1: 'x...', 126: 'x...', 127: 'x...' };
    for (const transpose of [-1, 1]) {
      const { notes, warnings } = compilePattern({ grid: 4, pattern, transpose });
      expect(notes.map(n => n.pitch)).toEqual(transpose < 0 ? [0, 125, 126] : [1, 2, 127]);
      expect(warnings).toEqual(['1 note(s) were outside MIDI 0–127 after transposing and were dropped.']);
    }
    for (const velocity_curve of [[], '1 0.5', [1, 2.01], [-0.01]]) {
      expect(() => compilePattern({ grid: 4, pattern, velocity_curve })).toThrow(/velocity_curve/);
    }
  });

  it('holds a separate bass under descending or repeated upper voices and ignores strum timing for both', () => {
    const progression = { chords: ['C'], bass: true, strum_ms: 12 };
    const arp = { rate: 4, gate: 0.5 };
    const down = compilePattern({ ...progression, arp: { ...arp, mode: 'down' } }, { bpm: 120 });
    expect(down.warnings).toEqual(['strum_ms is ignored with arp.']);
    expect(down.notes.map(n => [n.tick, n.pitch, n.dur])).toEqual([
      [0, 48, BAR], [0, 67, 480], [960, 64, 480], [1920, 60, 480], [2880, 67, 480],
    ]);
    const chord = compilePattern({ ...progression, arp: { ...arp, mode: 'chord' } }, { bpm: 120 });
    expect(chord.notes.filter(n => n.pitch === 48)).toEqual([down.notes[0]]);
    for (const tick of [0, 960, 1920, 2880]) {
      expect(chord.notes.filter(n => n.tick === tick && n.pitch !== 48).map(n => n.pitch)).toEqual([60, 64, 67]);
    }
  });

  it('reports a truncated final repeat separately for drum rows, melody tokens and progressions', () => {
    const kit = compilePattern({ grid: 4, pattern: { 36: 'x..' }, euclid: { 37: [4, 4] } });
    expect(kit.notes.filter(n => n.pitch === 37)).toHaveLength(4);
    expect(kit.notes.filter(n => n.pitch === 36).map(n => n.tick)).toEqual([0, 2880]);
    expect(kit.warnings[0]).toMatch(/last repeat is cut short/);
    const tune = compilePattern({ grid: 4, notes: 'C4 D4 E4' });
    expect(tune.notes.map(n => n.pitch)).toEqual([60, 62, 64, 60]);
    expect(tune.warnings[0]).toMatch(/last repeat is cut short/);
    const chords = compilePattern({ chords: ['C', 'D'], duration: 3, bars: 1 });
    expect(chords.notes.filter(n => n.tick === 2880).map(n => n.dur)).toEqual([960, 960, 960]);
    expect(chords.warnings[0]).toMatch(/past the end are cut/);
  });

  it('maps fraction-of-bar durations and arpeggio subdivisions onto the supplied meter', () => {
    const meter = { barTicks: 3360 };
    const chords = compilePattern({ chords: ['C', 'G'], duration: '1/2 bar', voicing: 'drop2', arp: { rate: 7, octaves: 2 } }, meter);
    expect(chords.notes.map(n => n.tick)).toEqual([0, 480, 960, 1440, 1680, 2160, 2640, 3120]);
    expect(chords.notes[3]!.dur).toBe(240);
    expect(chords.notes.at(-1)!.dur).toBe(240);
    const single = compilePattern({ chords: ['Cno3no5'], arp: { mode: 'updown' } }, meter);
    expect(single.notes).toHaveLength(14);
    expect(new Set(single.notes.map(n => n.pitch)).size).toBe(1);
  });

  it.each([
    ['missing spec', null, /JSON object/],
    ['missing part', {}, /needs one of/],
    ['missing drum rows', { pattern: {} }, /no rows/],
    ['non-object pattern', { pattern: [] }, /object of rows/],
    ['non-string hits', { pattern: { 36: 1 } }, /must be a string/],
    ['empty hits', { pattern: { 36: ' | ' } }, /is empty/],
    ['drum pitch', { pattern: { 128: 'x' } }, /MIDI numbers/],
    ['drum velocity', { pattern: { 36: 'x' }, velocity: 0.9 }, /must be an object/],
    ['Euclidean rows', { euclid: [] }, /must be an object/],
    ['Euclidean length', { euclid: { 36: [4] } }, /hits, steps/],
    ['humanise settings', { notes: 'C4', humanise: 4 }, /must be an object/],
    ['mixed harmony syntax', { chords: ['C'], roman: ['I'] }, /chords or roman/],
    ['empty numerals', { key: 'G', roman: [] }, /roman must be a list/],
    ['empty chords', { chords: [] }, /chords must be a list/],
    ['mixed duration syntax', { chords: ['E'], duration: 1, durations: [2] }, /duration.*durations/],
    ['empty durations', { chords: ['E'], durations: [] }, /durations must be a list/],
    ['malformed register', { chords: ['E'], register: [48] }, /register must be/],
    ['too narrow register', { chords: ['E'], register: [48, 59] }, /at least an octave/],
    ['bass switch', { chords: ['E'], bass: 'yes' }, /bass must be true or false/],
    ['conflicting repetition', { chords: ['E'], rhythm: 'x', arp: {} }, /rhythm.*arp/],
    ['ratcheted harmony', { chords: ['E'], rhythm: 'xr' }, /no ratchets/],
    ['arpeggio settings', { chords: ['E'], arp: 'up' }, /arp must be an object/],
    ['mixed melody syntax', { notes: 'C4', melody: '1' }, /melody.*notes/],
    ['malformed note', { notes: '1' }, /must be a note name/],
    ['malformed degree', { melody: 'banana' }, /scale degree/],
    ['empty tune', { notes: '|' }, /is empty/],
    ['too many notes', { notes: 'C4 D4 E4 F4 G4', grid: 4, bars: 1 }, /5 steps/],
    ['pitch overflow', { key: 'C', melody: '8', octave: 9 }, /outside 0–127/],
    ['too many bars', { pattern: { 60: 'x'.repeat(4 * MAX_BARS + 1) }, grid: 4 }, /Split it into several clips/],
  ] as const)('rejects %s before scheduling', (_label, spec, reason) => {
    expect(() => compilePattern(spec)).toThrow(reason);
  });
});

describe('per-note effects and locks at an onset', () => {
  const target: FxTarget = {
    name: 'Strings', articulationFx: 'art',
    params: [{ id: 'pan', name: 'Pan', min: -1, max: 1, default: 0 }],
    noteFx: [
      { id: 'art', name: 'ART', min: 0, max: 1, default: 0, options: ['bow', 'pluck'] },
      { id: 'vib', name: 'VIB', min: 0, max: 1, default: 0, step: 0.01 },
    ],
  };
  const notes = [60, 67, 69, 72].map((pitch, i) => ({ tick: Math.max(0, i - 1) * 120, pitch, dur: 60, vel: 0.7 }));

  it('converts numeric text and option indices, with rests per onset and effects before note-on', () => {
    const result = applyNoteFx(notes, { articulation: '1 . BOW', fx: { 'p:pan': '-1 | 0.25', VIB: '0.5 _ 1' } }, target);
    expect(result.set).toEqual({ 'p:pan': 4, vib: 3, art: 3 });
    expect(result.notes[0]!.fx).toEqual(result.notes[1]!.fx);
    expect(result.notes[2]!.fx).toEqual([{ id: 'p:pan', value: 0.25 }]);
    const events = playback(result.notes, 1).next().notes[0]!;
    for (const note of [60, 67]) {
      const owned = events.filter(e => 'note' in e && e.note === note);
      expect(owned.at(-1)).toMatchObject({ kind: 'on', note, t: 0 });
      expect(owned).toContainEqual({ kind: 'fx', note, t: 0, id: 'art', value: 1 });
      expect(owned).toContainEqual({ kind: 'fx', note, t: 0, id: 'vib', value: 0.5 });
    }
  });

  it('explains invalid values, unknown shapes and ambiguous articulation writes', () => {
    for (const v of ['wide', [false], ['0.3', 'wide']]) {
      expect(() => applyNoteFx(notes, { fx: { vib: v } }, target)).toThrow(/is not a number/);
    }
    expect(() => applyNoteFx(notes, { fx: { vib: {} } }, target)).toThrow(/number, a string of values/);
    expect(() => applyNoteFx(notes, { articulation: [false] }, target)).toThrow(/one of bow, pluck/);
    expect(() => applyNoteFx(notes, { articulation: '0.5' }, target)).toThrow(/option index/);
    expect(() => applyNoteFx(notes, { articulation: 'bow', fx: { art: 0 } }, target)).toThrow(/set the same note fx/);
    expect(() => applyNoteFx(notes, { fx: { vib: Array(1025).fill(0) } }, target)).toThrow(/1–1024 values/);
    expect(() => applyNoteFx(notes, { fx: { vib: ' | ' } }, target)).toThrow(/is empty/);
    for (const fx of [[], false, null]) expect(() => applyNoteFx(notes, { fx }, target)).toThrow(/fx is an object/);
    const tooMany = Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['v' + i, 1]));
    expect(() => applyNoteFx(notes, { fx: tooMany }, target)).toThrow(/at most 32/);
    const untouched = applyNoteFx(notes, {}, target);
    expect(untouched.notes).toEqual(notes);
    expect(untouched.notes).not.toBe(notes);
    expect(untouched.set).toEqual({});
  });

  it('replaces just the requested enum lock on an existing note and preserves all other effects', () => {
    const params = [{ id: 'mode', name: 'Mode', min: 0, max: 1, default: 0, options: ['low', 'high'] }];
    const existing = { ...notes[0]!, fx: [{ id: 'p:mode', value: 0 }, { id: 'vib', value: 0.5 }] };
    const next = applyNoteFx([existing], { fx: { 'p:mode': 'HIGH' } }, { ...target, params });
    expect(next.notes[0]!.fx).toEqual([{ id: 'vib', value: 0.5 }, { id: 'p:mode', value: 1 }]);
    expect(existing.fx[0]!.value).toBe(0);
    expect(() => applyNoteFx(notes, { fx: { vib: 0 } }, { ...target, noteFx: [] })).toThrow(/takes none/);
  });
});

describe('harmonic compatibility', () => {
  it('keeps chromatic sevenths, altered tones, half diminished aliases and extension syntax distinct', () => {
    expect(parseChord('Bø').intervals).toEqual([0, 3, 6, 10]);
    expect(parseChord('BØ7').intervals).toEqual(parseChord('Bm7b5').intervals);
    expect(parseChord('Calt').intervals).toEqual([0, 4, 10, 13, 15, 20]);
    expect(parseChord('Cmaj7alt').intervals).toEqual([0, 4, 11, 13, 15, 20]);
    expect(parseChord('C7/13').intervals).toEqual(parseChord('C13').intervals);
    expect(parseChord('Cm(9)').intervals).toEqual([0, 3, 7, 10, 14]);
    expect(romanChord('bVII7', 'C major')).toMatchObject({ root: 10, intervals: [0, 4, 7, 10] });
    expect(romanChord('bVIImaj7', 'C major').intervals).toEqual([0, 4, 7, 11]);
  });

  it('resolves ties by direction and leaves a pitch between semitones untouched when no scale step matches', () => {
    expect(snapToKey(61, 'C major')).toBe(60);
    expect(snapToKey(61, 'C major', 'up')).toBe(62);
    expect(snapToKey(63, 'C major pentatonic', 'down')).toBe(62);
    expect(snapToKey(61.5, 'C major')).toBe(61.5);
  });

  it('spells omissions, suspensions, altered fifths and major versus minor extensions', () => {
    expect(parseChord('C(no3,no5)').intervals).toEqual([0]);
    expect(parseChord('Csus2(maj7)').intervals).toEqual([0, 2, 7, 11]);
    expect(parseChord('C(+5,b9)').intervals).toEqual([0, 4, 8, 10, 13]);
    expect(parseChord('C11').intervals).toEqual([0, 7, 10, 14, 17]);
    expect(parseChord('Cm13').intervals).toEqual([0, 3, 7, 10, 14, 17, 21]);
    expect(romanChord('III+', 'A minor').intervals).toEqual([0, 4, 8]);
    expect(romanChord('I6/9', 'C').intervals).toEqual(parseChord('C6/9').intervals);
    expect(romanChord('I6', 'C').intervals).toEqual(parseChord('C6').intervals);
    expect(romanChord('viiø', 'C').intervals).toEqual(parseChord('Bø').intervals);
    expect(romanChord('V7/ii', 'C M')).toMatchObject({ root: 9, intervals: [0, 4, 7, 10] });
  });

  it('validates the MIDI edges, the scale size for Roman harmony and the quality of power chords', () => {
    expect([noteNumber('C-1'), noteNumber('G9')]).toEqual([0, 127]);
    expect(noteNumber('Fx4')).toBe(noteNumber('G4'));
    expect(() => noteNumber('G#9')).toThrow(/outside 0–127/);
    expect(() => parseKey('H minor')).toThrow(/must start with a note/);
    expect(() => scaleDegree('C', 'b')).toThrow(/must be a number/);
    expect(() => scaleDegree('C', 1.5)).toThrow(/whole number/);
    expect(() => romanChord('XII', 'C')).toThrow(/Roman numeral/);
    expect(() => romanChord('I', 'C blues')).toThrow(/seven-note key/);
    expect(() => parseChord('Cm5')).toThrow(/power chord/);
    expect(() => parseChord('CmMaj8')).toThrow(/minor-major/);
  });

  it('drops only unavailable pitch classes in a narrow register and keeps slash bass below the remaining notes', () => {
    expect(placePitchClasses([0, 4, 7, 11, 2], [60, 64], 'spread')).toEqual([60, 62, 64]);
    expect(placePitchClasses([0, 4, 7], [61, 63])).toEqual([]);
    expect(voice(parseChord('C/E'), { bass: true, register: [60, 72] })).toEqual([64, 67, 72]);
    expect(voice(parseChord('C'), { bass: true, prev: [67, 48, 64, 60] })).toEqual([48, 60, 64, 67]);
    expect(placePitchClasses([0, 7], [60, 67], 'drop2')).toEqual([60, 67]);
    expect(movement([], [60, 64])).toBe(0);
    expect(() => placePitchClasses([0], [60, 59])).toThrow(/register/);
  });
});
