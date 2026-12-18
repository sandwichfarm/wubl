import { describe, expect, it } from 'vitest';
import { compilePattern, euclid, MAX_BARS } from '../src/music/pattern.ts';
import { rng } from '../src/music/rng.ts';
import { movement, noteName, noteNumber, parseChord, parseKey, PatternError, romanChord, scaleDegree, voice } from '../src/music/theory.ts';

const VOICES = ['KICK', 'SNARE', 'CH', 'OH', 'CLAP', 'RIM', 'TOM', 'PERC'];
const n = (tick: number, dur: number, pitch: number, vel: number) => ({ tick, dur, pitch, vel });
const pcs = (ps: readonly number[]) => [...new Set(ps.map((p) => ((p % 12) + 12) % 12))].sort((a, b) => a - b);

describe('theory', () => {
  it('names notes', () => {
    expect(noteNumber('C4')).toBe(60);
    expect(noteNumber('C#4')).toBe(61);
    expect(noteNumber('Db4')).toBe(61);
    expect(noteNumber('D♭4')).toBe(61);
    expect(noteNumber('C♯4')).toBe(61);
    expect(noteNumber('Bb3')).toBe(58);
    expect(noteName(61)).toBe('C#4');
    expect(noteName(36)).toBe('C2');
    expect(() => noteNumber('H2')).toThrow(PatternError);
  });

  it('parses keys and scale degrees', () => {
    expect(parseKey('F# minor')).toMatchObject({ root: 6, mode: 'minor' });
    expect(parseKey('F#m')).toMatchObject({ root: 6, mode: 'minor' });
    expect(parseKey('Eb major')).toMatchObject({ root: 3, mode: 'major' });
    expect(parseKey('D dorian').intervals).toEqual([0, 2, 3, 5, 7, 9, 10]);
    expect(parseKey('A minor pentatonic').intervals).toEqual([0, 3, 5, 7, 10]);
    expect(() => parseKey('C wobbly')).toThrow(/Use one of: major, minor/);
    expect(scaleDegree('D minor', 1)).toBe(62);
    expect(scaleDegree('D minor', 3)).toBe(65);
    expect(scaleDegree('D minor', 8)).toBe(74);
    expect(scaleDegree('D minor', 0)).toBe(60);
    expect(scaleDegree('C major', 'b3')).toBe(63);
    expect(scaleDegree('C major', '#4')).toBe(66);
    expect(scaleDegree('C minor pentatonic', 6)).toBe(72);
  });

  it('parses chord symbols', () => {
    const cases: [string, number, number[], number?][] = [
      ['F#m9', 6, [0, 3, 7, 10, 14]],
      ['Dmaj7', 2, [0, 4, 7, 11]],
      ['Aadd9', 9, [0, 4, 7, 14]],
      ['E6', 4, [0, 4, 7, 9]],
      ['C7b9', 0, [0, 4, 7, 10, 13]],
      ['Gsus4', 7, [0, 5, 7]],
      ['Bbm7b5', 10, [0, 3, 6, 10]],
      ['Cdim7', 0, [0, 3, 6, 9]],
      ['Cdim', 0, [0, 3, 6]],
      ['Caug', 0, [0, 4, 8]],
      ['C/E', 0, [0, 4, 7], 4],
      ['C5', 0, [0, 7]],
      ['Cmaj9#11', 0, [0, 4, 7, 11, 14, 18]],
      ['C13', 0, [0, 4, 7, 10, 14, 21]],
      ['Cm', 0, [0, 3, 7]],
      ['CM7', 0, [0, 4, 7, 11]],
      ['Cm7', 0, [0, 3, 7, 10]],
      ['C6/9', 0, [0, 4, 7, 9, 14]],
      ['CmMaj7', 0, [0, 3, 7, 11]],
      ['C7sus4', 0, [0, 5, 7, 10]],
      ['C7#9', 0, [0, 4, 7, 10, 15]],
    ];
    for (const [sym, root, intervals, bass] of cases) {
      const c = parseChord(sym);
      expect([sym, c.root, c.intervals]).toEqual([sym, root, intervals]);
      expect(c.bass).toBe(bass);
    }
    expect(() => parseChord('Cxyz')).toThrow(/didn't understand "xyz"/);
  });

  it('reads roman numerals from the key', () => {
    const c = 'C major';
    expect(romanChord('ii7', c)).toMatchObject({ root: 2, intervals: [0, 3, 7, 10] });
    expect(romanChord('V7', c)).toMatchObject({ root: 7, intervals: [0, 4, 7, 10] });
    expect(romanChord('Imaj7', c)).toMatchObject({ root: 0, intervals: [0, 4, 7, 11] });
    expect(romanChord('bVII', c)).toMatchObject({ root: 10, intervals: [0, 4, 7] });
    expect(romanChord('iv', c)).toMatchObject({ root: 5, intervals: [0, 3, 7] });
    expect(romanChord('vii°7', c)).toMatchObject({ root: 11, intervals: [0, 3, 6, 9] });
    expect(romanChord('viiø7', c)).toMatchObject({ root: 11, intervals: [0, 3, 6, 10] });
    expect(romanChord('V7/V', c)).toMatchObject({ root: 2, intervals: [0, 4, 7, 10] });
    expect(romanChord('i9', 'F# minor')).toMatchObject({ root: 6, intervals: [0, 3, 7, 10, 14] });
    expect(romanChord('VI7', 'F# minor')).toMatchObject({ root: 2, intervals: [0, 4, 7, 11] });
  });

  it('voices inside the register, with bass and slash bass', () => {
    expect(voice(parseChord('C'))).toEqual([60, 64, 67]);
    expect(voice(parseChord('C/E'))).toEqual([64, 67, 72]);
    expect(voice(parseChord('C'), { bass: true })).toEqual([48, 60, 64, 67]);
    for (const v of ['close', 'open', 'drop2', 'spread'] as const) {
      const ps = voice(parseChord('Cmaj9'), { voicing: v, register: [48, 76] });
      expect(ps.every((p) => p >= 48 && p <= 76)).toBe(true);
      expect(pcs(ps)).toEqual([0, 2, 4, 7, 11]);
    }
  });
});

describe('drum grid', () => {
  it('compiles the house groove', () => {
    const r = compilePattern({ grid: 16, pattern: { KICK: 'X... ..x. X... ..x.', snare: '.... X... .... X...', CH: 'x.x. x.x. x.x. x.x.', OH: '..o. ..o. ..o. ..o.' } }, { voices: VOICES });
    expect(r.bars).toBe(1);
    expect(r.warnings).toEqual([]);
    expect(r.notes).toEqual([
      n(0, 240, 36, 1), n(0, 240, 38, 0.8),
      n(480, 240, 38, 0.8), n(480, 240, 39, 0.35),
      n(960, 240, 37, 1), n(960, 240, 38, 0.8),
      n(1440, 240, 36, 0.8), n(1440, 240, 38, 0.8), n(1440, 240, 39, 0.35),
      n(1920, 240, 36, 1), n(1920, 240, 38, 0.8),
      n(2400, 240, 38, 0.8), n(2400, 240, 39, 0.35),
      n(2880, 240, 37, 1), n(2880, 240, 38, 0.8),
      n(3360, 240, 36, 0.8), n(3360, 240, 38, 0.8), n(3360, 240, 39, 0.35),
    ]);
  });

  it('handles ghosts, ties, ratchets, flams, digits and MIDI/note-name rows', () => {
    const r = compilePattern({ grid: 4, pattern: { '42': 'o_r5', C2: 'f...' } }, {});
    expect(r.notes).toEqual([
      n(0, 960, 36, 0.8),
      n(0, 1920, 42, 0.35),
      n(1920, 480, 42, 0.8),
      n(2400, 480, 42, 0.8),
      n(2880, 960, 42, 0.5),
    ]);
    // A flam's grace note sits ~30 ticks (or 15 ms) before its hit.
    const f = compilePattern({ grid: 4, pattern: { KICK: '.f..' } }, { voices: VOICES });
    expect(f.notes).toEqual([n(930, 30, 36, 0.35), n(960, 960, 36, 0.8)]);
  });

  it('repeats short rows and errors on long ones', () => {
    const r = compilePattern({ grid: 4, bars: 2, pattern: { KICK: 'x.' } }, { voices: VOICES });
    expect(r.notes.map((x) => x.tick)).toEqual([0, 1920, 3840, 5760]);
    expect(() => compilePattern({ grid: 4, bars: 1, pattern: { KICK: 'x....' } }, { voices: VOICES })).toThrow(/has 5 steps but 1 bar\(s\) at grid 4 is 4 steps/);
  });

  it('lists the valid voices for an unknown one', () => {
    expect(() => compilePattern({ pattern: { KIK: 'x...' } }, { voices: VOICES })).toThrow(/Unknown voice "KIK"\. This drum module's voices are: KICK, SNARE, CH, OH, CLAP, RIM, TOM, PERC/);
  });

  it('uses the clip meter for pattern subdivisions and leaves numeric quarter-note lengths intact', () => {
    const drum = compilePattern({ grid: 7, pattern: { KICK: 'x.....x' }, bars: 2 }, { voices: VOICES, barTicks: 3360 });
    expect(drum.notes.map(x => x.tick)).toEqual([0, 2880, 3360, 6240]);
    const chords = compilePattern({ chords: ['C', 'G'], durations: ['1 bar', 1] }, { barTicks: 2880 });
    expect(chords.notes.filter(x => x.tick === 0).every(x => x.dur === 2880)).toBe(true);
    expect(chords.notes.filter(x => x.tick === 2880).every(x => x.dur === 960)).toBe(true);
  });

  it('rejects unknown fields, bad characters, and mixed kinds', () => {
    expect(() => compilePattern({ pattern: { KICK: 'x' }, tempo: 120 }, { voices: VOICES })).toThrow(/Unknown field "tempo".*Allowed fields: grid, pattern/);
    expect(() => compilePattern({ pattern: { KICK: 'x*' } }, { voices: VOICES })).toThrow(/"\*", which isn't a step/);
    expect(() => compilePattern({ pattern: { KICK: 'x' }, chords: ['C'] }, { voices: VOICES })).toThrow(/mixes drums and chords/);
    expect(() => compilePattern({ grid: 10, pattern: { KICK: 'x' } }, { voices: VOICES })).toThrow(/grid \(steps per bar\) must be one of 4, 8, 12, 16, 24, 32/);
    expect(() => compilePattern({ pattern: { KICK: 'x' }, bars: MAX_BARS + 1 }, { voices: VOICES })).toThrow(`from 1 to ${MAX_BARS}`);
    expect(() => compilePattern({ pattern: { KICK: 'x' }, velocity: { loud: 1 } }, { voices: VOICES })).toThrow(/Unknown field "loud" in velocity/);
  });

  it('is deterministic per seed for ? steps and probability', () => {
    const spec = { grid: 16, pattern: { CH: '????????????????' }, seed: 1 };
    const a = compilePattern(spec, { voices: VOICES });
    expect(compilePattern(spec, { voices: VOICES })).toEqual(a);
    expect(compilePattern({ ...spec, seed: 2 }, { voices: VOICES }).notes).not.toEqual(a.notes);
    const p = { grid: 16, pattern: { CH: 'xxxxxxxxxxxxxxxx' }, probability: 0.5, seed: 7 };
    expect(compilePattern(p, { voices: VOICES })).toEqual(compilePattern(p, { voices: VOICES }));
    expect(compilePattern({ ...p, seed: 8 }, { voices: VOICES }).notes).not.toEqual(compilePattern(p, { voices: VOICES }).notes);
  });

  it('bakes swing into odd 16ths only', () => {
    const r = compilePattern({ pattern: { CH: 'xxxx' }, swing: 66 }, { voices: VOICES, bars: 1 });
    // 66%: the off 16th sits at 0.66 of the 480-tick pair = 240 + 76.8.
    expect(r.notes.slice(0, 4).map((x) => x.tick)).toEqual([0, 317, 480, 797]);
  });

  it('swings a melody on its own 8th grid', () => {
    const r = compilePattern({ melody: '1 2 3 4', key: 'C major', swing: 66 });
    expect(r.notes.map((x) => x.tick)).toEqual([0, 634, 960, 1594, 1920, 2554, 2880, 3514]);
  });
});

describe('euclid', () => {
  const s = (k: number, m: number, r = 0) => euclid(k, m, r).map((h) => (h ? 'x' : '.')).join('');
  it('spreads hits like Bjorklund', () => {
    expect(s(3, 8)).toBe('x..x..x.');
    expect(s(5, 8)).toBe('x.xx.xx.');
    expect(s(4, 16)).toBe('x...x...x...x...');
    expect(s(2, 5)).toBe('x.x..');
    expect(s(0, 4)).toBe('....');
    expect(s(3, 8, 1)).toBe('.x..x..x');
  });

  it('compiles with a pattern in one spec', () => {
    const r = compilePattern({ grid: 8, euclid: { KICK: [3, 8] }, pattern: { SNARE: '..x...x.' } }, { voices: VOICES });
    expect(r.notes).toEqual([n(0, 480, 36, 0.8), n(960, 480, 37, 0.8), n(1440, 480, 36, 0.8), n(2880, 480, 36, 0.8), n(2880, 480, 37, 0.8)]);
  });
});

describe('chords', () => {
  const prog = ['F#m9', 'Dmaj7', 'Aadd9', 'E6'];
  const byChord = (notes: { tick: number; pitch: number }[]) => [0, 1, 2, 3].map((i) => notes.filter((x) => x.tick === i * 3840).map((x) => x.pitch));

  it('voices a progression inside the register, smooth moving less than none', () => {
    const smooth = compilePattern({ chords: prog, register: [48, 76] });
    const none = compilePattern({ chords: prog, register: [48, 76], voice_leading: 'none' });
    expect(smooth.bars).toBe(4);
    for (const x of [...smooth.notes, ...none.notes]) expect(x.pitch >= 48 && x.pitch <= 76).toBe(true);
    const s = byChord(smooth.notes);
    const z = byChord(none.notes);
    prog.forEach((c, i) => expect(pcs(s[i]!)).toEqual(pcs(voice(parseChord(c)))));
    const total = (cs: number[][]) => cs.slice(1).reduce((t, c, i) => t + movement(c, cs[i]!), 0);
    expect(total(s)).toBeLessThan(total(z));
    expect(smooth.notes.every((x) => x.dur === 3840 && x.vel === 0.8)).toBe(true);
  });

  it('reads roman ii-V-I in C as Dm7 G7 Cmaj7', () => {
    const r = compilePattern({ roman: ['ii7', 'V7', 'Imaj7'], key: 'C major', duration: '2 beats' });
    expect(r.bars).toBe(2);
    const at = (t: number) => r.notes.filter((x) => x.tick === t).map((x) => x.pitch);
    expect(pcs(at(0))).toEqual([0, 2, 5, 9]);
    expect(pcs(at(1920))).toEqual([2, 5, 7, 11]);
    expect(pcs(at(3840))).toEqual([0, 4, 7, 11]);
    // The progression repeats to fill the clip: Dm7 again at bar 2 beat 3.
    expect(pcs(at(5760))).toEqual([0, 2, 5, 9]);
  });

  it('strums with bpm', () => {
    const r = compilePattern({ chords: ['C'], strum_ms: 10 }, { bpm: 120 });
    // 10 ms at 120 bpm = 19.2 ticks per string.
    expect(r.notes).toEqual([n(0, 3840, 60, 0.8), n(19, 3821, 64, 0.8), n(38, 3802, 67, 0.8)]);
    expect(() => compilePattern({ chords: ['C'], strum_ms: 10 })).toThrow(/needs the tempo: pass bpm/);
  });

  it('re-triggers on a rhythm and adds a bass', () => {
    const r = compilePattern({ chords: ['C'], rhythm: 'x_.. X...', bass: true, velocity: 0.8 });
    expect(r.notes.filter((x) => x.tick === 0).map((x) => [x.pitch, x.dur])).toEqual([[48, 480], [60, 480], [64, 480], [67, 480]]);
    expect(r.notes.filter((x) => x.tick === 960).map((x) => x.vel)).toEqual([1, 1, 1, 1]);
    expect(r.notes.length).toBe(4 * 4);
  });

  it('arpeggiates', () => {
    const r = compilePattern({ chords: ['C'], arp: { mode: 'updown', rate: 8, gate: 0.5 } });
    expect(r.notes.map((x) => x.pitch)).toEqual([60, 64, 67, 64, 60, 64, 67, 64]);
    expect(r.notes.map((x) => x.tick)).toEqual([0, 480, 960, 1440, 1920, 2400, 2880, 3360]);
    expect(r.notes.every((x) => x.dur === 240)).toBe(true);
    const a = compilePattern({ chords: ['Am7'], arp: { mode: 'random', rate: 16 }, seed: 3 });
    expect(compilePattern({ chords: ['Am7'], arp: { mode: 'random', rate: 16 }, seed: 3 })).toEqual(a);
    expect(compilePattern({ chords: ['Am7'], arp: { mode: 'random', rate: 16 }, seed: 4 }).notes).not.toEqual(a.notes);
    expect(() => compilePattern({ chords: ['C'], arp: { mode: 'up', speed: 8 } })).toThrow(/Unknown field "speed" in arp/);
  });

  it('errors usefully', () => {
    expect(() => compilePattern({ roman: ['ii'] })).toThrow(/need a key/);
    expect(() => compilePattern({ chords: ['H7'] })).toThrow(/capital root letter/);
    expect(() => compilePattern({ chords: ['C'], duration: 'forever' })).toThrow(/"1 bar", "2 bars"/);
  });
});

describe('melody', () => {
  it('reads degrees in D minor', () => {
    const r = compilePattern({ melody: '1 2 3 5 | 6 - 5 3', key: 'D minor' });
    expect(r.bars).toBe(1);
    expect(r.notes).toEqual([n(0, 480, 62, 0.8), n(480, 480, 64, 0.8), n(960, 480, 65, 0.8), n(1440, 480, 69, 0.8), n(1920, 960, 70, 0.8), n(2880, 480, 69, 0.8), n(3360, 480, 65, 0.8)]);
  });

  it("reads octave marks, accidentals, accents, rests and note names", () => {
    const r = compilePattern({ melody: "1' 5, b3! 3? . A4 - .", key: 'D minor', grid: 8 });
    expect(r.notes).toEqual([n(0, 480, 74, 0.8), n(480, 480, 57, 0.8), n(960, 480, 64, 1), n(1440, 480, 65, 0.35), n(2400, 960, 69, 0.8)]);
    const m = compilePattern({ notes: 'C4 E4 G4 -', grid: 4 });
    expect(m.notes).toEqual([n(0, 960, 60, 0.8), n(960, 960, 64, 0.8), n(1920, 1920, 67, 0.8)]);
    expect(() => compilePattern({ melody: '1 2 3' })).toThrow(/need a key/);
  });

  it('transposes and humanises deterministically', () => {
    const spec = { melody: '1 2 3 4 5 6 7 8', key: 'C major', transpose: 2, humanise: { timing_ms: 10, velocity: 0.2, seed: 5 } };
    const a = compilePattern(spec, { bpm: 120 });
    expect(compilePattern(spec, { bpm: 120 })).toEqual(a);
    expect(a.notes.map((x) => x.pitch)).toEqual([62, 64, 66, 67, 69, 71, 73, 74]);
    expect(a.notes.some((x) => x.tick % 480 !== 0)).toBe(true);
    expect(compilePattern({ ...spec, humanise: { ...spec.humanise, seed: 6 } }, { bpm: 120 }).notes).not.toEqual(a.notes);
    expect(() => compilePattern(spec)).toThrow(/bpm/);
  });
});

describe('rng', () => {
  it('repeats per seed', () => {
    const a = rng(42);
    const b = rng(42);
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(rng(43)()).not.toBe(xs[0]);
  });
});
