import { describe, expect, it } from 'vitest';
import { emptyArrangement, emptyProject, TICKS_PER_BAR, type Clip, type Note, type Project, type Region, type Track } from '@wubl/engine';
import { analyseMusic, flattenScope } from '../src/music/diagnose.ts';

const BAR = TICKS_PER_BAR;
const Q = BAR / 4;
const note = (tick: number, dur: number, pitch: number, vel = 0.8): Note => ({ tick, dur, pitch, vel });
const clip = (notes: Note[], bars = 1, extra: Partial<Clip> = {}): Clip => ({ id: `c${Math.random()}`, name: 'C', lengthTicks: bars * BAR, notes, ...extra });
const DRUMS = { id: 'd', kind: 'drums', params: {} };
const POLY = { id: 'p', kind: 'poly', params: {} };

/** A project whose track i gets `edit[i]` merged in. */
function project(edit: Record<number, Partial<Track>>, regions?: Record<number, Region[]>): Project {
  const p = emptyProject('t');
  const tracks = p.tracks.map((t, i) => (edit[i] ? { ...t, ...edit[i] } : t));
  let arrangement = undefined;
  if (regions) {
    const a = emptyArrangement();
    arrangement = { ...a, lanes: a.lanes.map((l, i) => regions[i] ?? l) };
  }
  return { ...p, tracks, ...(arrangement ? { arrangement } : {}) };
}
const slots = (...cs: (Clip | null)[]): (Clip | null)[] => Array.from({ length: 8 }, (_, i) => cs[i] ?? null);
const region = (slot: number, startTick: number, lengthTicks: number, offsetTicks = 0): Region => ({ id: `r${Math.random()}`, slot, startTick, lengthTicks, offsetTicks });
const block = (pitches: number[], tick = 0, dur = BAR): Note[] => pitches.map((p) => note(tick, dur, p));

function chordOf(pitches: number[]): string | undefined {
  const p = project({ 0: { instrument: POLY, slots: slots(clip(block(pitches))) } });
  return analyseMusic(p, { scope: { kind: 'clip', track: 0, slot: 0 } }).chords?.[0];
}

describe('chords', () => {
  it.each([
    ['Am9', [45, 60, 64, 67, 71]],
    ['Fmaj7', [41, 57, 60, 64]],
    ['Cmaj7', [48, 64, 67, 71]],
    ['G6', [43, 59, 62, 64]],
    ['C/E', [52, 60, 67]],
    ['Bm7b5', [47, 62, 65, 69]],
    ['Gsus4', [43, 60, 62]],
    ['Am', [45, 60, 64]],
    ['N.C.', []],
  ])('%s', (name, pitches) => {
    if (!pitches.length) expect(chordOf([60])).toBeUndefined();
    else expect(chordOf(pitches)).toBe(name);
  });

  it('splits a bar when the harmony changes at the half bar, and reports the cycle', () => {
    const notes = [...block([48, 64, 67], 0, BAR / 2), ...block([43, 62, 71], BAR / 2, BAR / 2), ...block([45, 60, 64], BAR, BAR)];
    const r = analyseMusic(project({ 0: { slots: slots(clip(notes, 2)) } }), { scope: { kind: 'clip', track: 0, slot: 0 } });
    expect(r.chords).toEqual(['C,G', 'Am']);
    expect(r.harmonic_tension).toHaveLength(2);
  });
});

describe('key', () => {
  it('a C major scale melody', () => {
    const scale = [60, 62, 64, 65, 67, 69, 71, 72];
    const p = project({ 0: { slots: slots(clip(scale.map((x, i) => note(i * Q, Q, x)), 2)) } });
    const r = analyseMusic(p, { scope: { kind: 'clip', track: 0, slot: 0 } });
    expect(r.estimated_key).toBe('C major');
    expect(r.key_confidence).toBeGreaterThan(0.5);
  });

  it('an A minor progression (Am9 | Fmaj7 | Cmaj7 | G6)', () => {
    const notes = [[45, 60, 64, 67, 71], [41, 57, 60, 64], [48, 64, 67, 71], [43, 59, 62, 64]].flatMap((c, b) => block(c, b * BAR));
    const r = analyseMusic(project({ 0: { slots: slots(clip(notes, 4)) } }), { scope: { kind: 'clip', track: 0, slot: 0 } });
    expect(r.estimated_key).toBe('A minor');
    expect(r.chords).toEqual(['Am9', 'Fmaj7', 'Cmaj7', 'G6']);
    expect(r.progression).toBe('Am9 | Fmaj7 | Cmaj7 | G6');
  });
});

describe('grooves and tracks', () => {
  it('kick and bass co-occurrence', () => {
    const kit = clip([0, 1, 2, 3].map((b) => note(b * Q, 240, 36)));
    const bass = clip([note(0, 400, 33), note(Q + 5, 400, 33), note(2 * Q + 50, 400, 36), note(3 * Q - 8, 400, 31)]);
    const p = project({ 0: { instrument: DRUMS, slots: slots(kit) }, 1: { instrument: POLY, slots: slots(bass) } });
    const r = analyseMusic(p, { scope: { kind: 'scene', row: 0 } });
    expect(r.kick_bass).toEqual({ kicks: 4, together: 3, share: 0.75, bass_track: 2 });
    expect(r.observations).toContain('Bass (track 2) and kick start together on 75% of kick hits (3 of 4).');
    expect(r.tracks[0]).toMatchObject({ track: 1, role_guess: 'drums', voices: { KICK: 4 } });
    expect(r.tracks[1]).toMatchObject({ track: 2, role_guess: 'bass', range: ['G1', 'C2'], polyphony: 1 });
  });

  it('a looped bar repeats fully; flat velocity is noticed', () => {
    const bar = clip([0, 1, 2, 3, 4, 5, 6, 7].map((i) => note(i * 480, 240, 60 + (i % 3))));
    const p = project({ 0: { slots: slots(bar) } }, { 0: [region(0, 0, 4 * BAR)] });
    const r = analyseMusic(p, { scope: { kind: 'timeline' } });
    expect(r.bars).toBe(4);
    expect(r.tracks[0]!.repetition).toBe(1);
    expect(r.tracks[0]!.timing).toMatchObject({ on_grid: 1, mean_offset_ticks: 0 });
    expect(r.observations).toContain('Velocity is flat on track 1 (all 0.8).');
  });

  it('same-pitch overlaps', () => {
    const c = clip([note(0, 960, 60), note(480, 960, 60), note(480, 100, 60), note(2000, 300, 62), note(2100, 100, 62), note(3000, 100, 64)]);
    const r = analyseMusic(project({ 2: { slots: slots(c) } }), { scope: { kind: 'clip', track: 2, slot: 0 } });
    expect(r.observations).toContain('Stuck or overlapping notes: track 3 has 3 same-pitch overlaps.');
  });

  it('a gap between regions is a static span; arrangement blocks report energy', () => {
    const bar = clip([0, 1, 2, 3].map((i) => note(i * Q, Q, 60 + i)));
    const p = project({ 0: { slots: slots(bar) } }, { 0: [region(0, 0, 4 * BAR), region(0, 12 * BAR, 4 * BAR)] });
    const r = analyseMusic(p, { scope: { kind: 'timeline' } });
    expect(r.bars).toBe(16);
    expect(r.observations).toContain('No new note starts in bars 5–12 (8 bars).');
    expect(r.arrangement!.map((s) => s.bars)).toEqual(['1-8', '9-16']);
    expect(r.arrangement![0]!.energy).toBe(1);
  });
});

describe('timeline observations', () => {
  it('a looped lead, a repeating progression, melody and bass crossing', () => {
    const pad = clip([...block([45, 60, 64], 0), ...block([41, 57, 60], BAR)], 2);
    const lead = clip([note(0, Q, 72), note(Q, Q, 74), note(2 * Q, Q, 76), note(3 * Q, Q, 74)]);
    // The bass climbs above the lead in its second slot (bars 5–6).
    const bassLow = clip([note(0, BAR, 45)]);
    const bassHigh = clip([note(0, BAR, 76), note(BAR, BAR, 77)], 2);
    const p = project(
      { 0: { slots: slots(pad) }, 1: { slots: slots(bassLow, bassHigh) }, 2: { slots: slots(lead) } },
      { 0: [region(0, 0, 8 * BAR)], 1: [region(0, 0, 4 * BAR), region(1, 4 * BAR, 2 * BAR), region(0, 6 * BAR, 2 * BAR)], 2: [region(0, 0, 8 * BAR)] },
    );
    const r = analyseMusic(p, { scope: { kind: 'timeline' }, roles: { 1: 'bass', 2: 'lead' } });
    expect(r.progression).toBe('(Am | F) x4');
    expect(r.observations).toContain('Lead melody (track 3) repeats the same bar unchanged for 8 bars (bars 1–8).');
    expect(r.observations).toContain('Melody (track 3) and bass (track 2) cross register in bars 5–6.');
  });
});

describe('flattenScope', () => {
  it('loops a 1-bar clip across a 4-bar region with an offset', () => {
    const c = clip([note(0, 480, 60), note(BAR / 2, 3000, 64)]);
    const p = project({ 0: { slots: slots(c) } }, { 0: [region(0, BAR, 4 * BAR, BAR / 2)] });
    const f = flattenScope(p, { scope: { kind: 'timeline' } });
    expect(f.lengthTicks).toBe(5 * BAR);
    expect(f).toHaveLength(1);
    const ns = f[0]!.notes;
    expect(ns.map((n) => n.tick)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((i) => BAR + i * (BAR / 2)));
    expect(ns.map((n) => n.pitch)).toEqual([64, 60, 64, 60, 64, 60, 64, 60]);
    // The last note is cut at the region's end.
    expect(ns[7]!.dur).toBe(480);
    expect(ns[6]!.dur).toBe(3000);
  });

  it('a timeline window keeps song ticks', () => {
    const c = clip([note(0, 480, 60)]);
    const p = project({ 0: { slots: slots(c) } }, { 0: [region(0, 0, 8 * BAR)] });
    const f = flattenScope(p, { scope: { kind: 'timeline', startTick: 2 * BAR, endTick: 4 * BAR } });
    expect(f[0]!.notes.map((n) => n.tick)).toEqual([2 * BAR, 3 * BAR]);
    const r = analyseMusic(p, { scope: { kind: 'timeline', startTick: 2 * BAR, endTick: 4 * BAR } });
    expect(r).toMatchObject({ bars: 2, first_bar: 3, scope: 'timeline bars 3-4' });
  });
});

describe('robustness', () => {
  it('empty project, empty clips, audio-only and missing slots give small valid reports', () => {
    const p = emptyProject('e');
    expect(analyseMusic(p, { scope: { kind: 'timeline' } })).toEqual({ scope: 'timeline bars 1-1', bars: 0, bpm: 124, tracks: [], observations: ['No clip or region in scope.'] });
    expect(analyseMusic(p, { scope: { kind: 'clip', track: 9, slot: 3 } }).observations).toEqual(['No clip or region in scope.']);
    const q = project({ 0: { slots: slots(clip([])) } });
    expect(analyseMusic(q, { scope: { kind: 'scene', row: 0 } }).observations).toEqual(['No notes in scope.']);
    const audio = clip([note(0, BAR, 60)], 1, { audio: {} as Clip['audio'] });
    const r = analyseMusic(project({ 0: { slots: slots(audio) } }), { scope: { kind: 'scene', row: 0 } });
    expect(r.tracks[0]).toMatchObject({ role_guess: 'audio', notes: 1 });
    expect(r.chords).toBeUndefined();
    expect(r.estimated_key).toBeUndefined();
    expect(r.observations).toEqual(['Only drums or audio in scope: no pitched material.']);
  });

  it('roles override guesses; notes outside the key are counted', () => {
    const scale = [60, 62, 64, 65, 67, 69, 71, 72, 60, 64, 67, 72];
    const lead = clip([...scale.map((x, i) => note(i * 240, 240, x)), note(3000, 100, 66), note(3200, 100, 61)]);
    const r = analyseMusic(project({ 3: { slots: slots(lead) } }), { scope: { kind: 'clip', track: 3, slot: 0 }, roles: { 3: 'lead' } });
    expect(r.estimated_key).toBe('C major');
    expect(r.tracks[0]!.role_guess).toBe('lead');
    expect(r.observations).toContain('Notes outside the estimated key: track 4, 2 notes (C#, F#).');
  });
});
