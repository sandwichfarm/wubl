import {
  emptyArrangement, emptyProject, newId, newRegion, placeRegion,
  TICKS_PER_BAR as BAR, TICKS_PER_STEP as S,
  type Arrangement, type Clip, type DeviceRef, type Note, type Project, type Region, type Track,
} from '@wubl/engine';

/**
 * The demo song: "late tram home", a complete downtempo piece on the timeline.
 * Felt piano, tine keys and a dusty swung kit at 88 BPM in D minor, with lush
 * pads, a bell arp and a gliding lead for the lifts. Vinyl dust under it all.
 *
 * Every scene row is a section (INTRO, VERSE, LIFT, BREAK, …), so GROOVE jams
 * the same material the TIMELINE arranges. The harmony is defined once below
 * and every part is derived from it, so the parts can't drift out of key.
 */

// ─── harmony ────────────────────────────────────────────────────────────────

export interface Chord {
  readonly name: string;
  /** Bass root (MIDI, octave 1–2). */
  readonly root: number;
  /** Rootless voicing around C4, for keys, pad and arp. */
  readonly v: readonly number[];
}

const ch = (name: string, root: number, v: number[]): Chord => ({ name, root, v });
const BBMAJ9 = ch('B♭maj9', 34, [57, 60, 62, 65]);
const AM9 = ch('Am9', 33, [55, 59, 60, 64]);
const DM9 = ch('Dm9', 38, [57, 60, 64, 65]);
const C9SUS = ch('C9sus4', 36, [55, 58, 62, 65]);
const GM9 = ch('Gm9', 31, [58, 62, 65, 69]);
const AM7 = ch('Am7', 33, [60, 64, 67, 69]);
const BBMAJ7 = ch('B♭maj7', 34, [62, 65, 69, 72]);
const C9 = ch('C9', 36, [58, 62, 64, 67]);
const EBMAJ9 = ch('E♭maj9', 39, [58, 62, 65, 67]);
const EBMAJ7S11 = ch('E♭maj7♯11', 39, [58, 62, 67, 69]);

/** One chord per bar. */
export const PROG = {
  A: [BBMAJ9, AM9, DM9, C9SUS],
  B: [GM9, AM7, BBMAJ7, C9],
  BRIDGE: [EBMAJ9, DM9, EBMAJ7S11, C9SUS],
  OUTRO: [BBMAJ9, AM9, DM9, C9SUS, BBMAJ9, AM9, DM9, DM9],
} as const;

/** D natural minor, the key every melody is drawn from (E♭ joins in the bridge). */
export const KEY_PCS = [2, 4, 5, 7, 9, 10, 0];

// ─── building blocks ────────────────────────────────────────────────────────

type Prog = readonly Chord[];
const note = (tick: number, dur: number, pitch: number, vel: number): Note => ({ tick: Math.round(tick), dur: Math.max(1, Math.round(dur)), pitch, vel: Math.min(1, Math.max(0.05, vel)) });
const clip = (name: string, bars: number, notes: Note[]): Clip => ({ id: newId('clip'), name, lengthTicks: bars * BAR, notes: notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch) });
const at = (bar: number, step: number): number => bar * BAR + step * S;

/** A chord played as a slow roll, lowest note first (ticks between notes). */
function roll(tick: number, dur: number, pitches: readonly number[], vel: number, spread = 22): Note[] {
  return pitches.map((p, i) => note(tick + i * spread, dur - i * spread, p, vel - i * 0.03));
}

/** A melody: `[bar, step, steps, pitch, vel?]` rows. */
type Line = readonly (readonly [number, number, number, number, number?])[];
const line = (rows: Line, vel = 0.6, octave = 0): Note[] => rows.map(([b, s, d, p, v]) => note(at(b, s), d * S, p + octave, v ?? vel));

/**
 * Drums from step strings, two bars (32 steps) or one (16). A digit is a hit
 * with velocity digit/9. `late` pushes a voice behind the beat (ticks; off-grid
 * notes skip the global swing, so only on-beat voices get it).
 */
function kit(name: string, rows: Partial<Record<number, string>>, late: Partial<Record<number, number>> = {}): Clip {
  const notes: Note[] = [];
  let steps = 16;
  for (const [voice, row] of Object.entries(rows)) {
    const r = row!.replace(/\s/g, '');
    steps = Math.max(steps, r.length);
    [...r].forEach((c, step) => {
      if (c === '.') return;
      const v = Number(voice);
      // A tiny, fixed humanise on the even steps (odd steps keep their swing).
      const nudge = step % 2 === 0 && step % 4 !== 0 ? ((step * 7 + v * 3) % 5) * 2 : 0;
      notes.push(note(step * S + (late[v] ?? 0) + nudge, S, 36 + v, Number(c) / 9));
    });
  }
  return clip(name, steps / 16, notes);
}
const K = 0, SN = 1, CH = 2, OH = 3, CL = 4, RIM = 5, TOM = 6, PERC = 7;

// ─── parts ──────────────────────────────────────────────────────────────────

/** The scale note next to `to`, on the side `from` comes from (a diatonic approach). */
function approach(from: number, to: number): number {
  const dir = to > from ? -1 : 1;
  for (let d = 1; d <= 2; d++) { const p = to + dir * d; if (KEY_PCS.includes(((p % 12) + 12) % 12)) return p; }
  return to;
}

/** Bass: a root that breathes, a lift on the and-of-3, an approach into the next bar. */
function bassLine(name: string, prog: Prog, style: 'verse' | 'lift' | 'held' | 'walk' | 'outro'): Clip {
  const out: Note[] = [];
  prog.forEach((c, b) => {
    const next = prog[(b + 1) % prog.length]!.root;
    const r = c.root;
    switch (style) {
      case 'verse': out.push(note(at(b, 0), 7 * S, r, 0.85), note(at(b, 10), 3 * S, r, 0.62), note(at(b, 14), 2 * S, r + 7, 0.5)); break;
      case 'lift': out.push(note(at(b, 0), 9 * S, r, 0.85), note(at(b, 10), 2 * S, r + 12, 0.5), note(at(b, 12), 4 * S, r, 0.7)); break;
      case 'held': out.push(note(at(b, 0), 15 * S, r, 0.8)); break;
      case 'walk': out.push(note(at(b, 0), 5 * S, r, 0.88), note(at(b, 6), 2 * S, r + 12, 0.48), note(at(b, 10), 3 * S, r, 0.66), note(at(b, 14), 2 * S, approach(r, next), 0.55)); break;
      case 'outro': out.push(note(at(b, 0), (b === prog.length - 1 ? 16 : 12) * S, r, 0.8 - b * 0.05)); break;
    }
  });
  return clip(name, prog.length, out);
}

/** Tine keys: rolled chords, a push on the swung and-of-3. */
function comp(name: string, prog: Prog, style: 'verse' | 'lift' | 'soft' | 'outro'): Clip {
  const out: Note[] = [];
  prog.forEach((c, b) => {
    const fade = style === 'outro' ? 1 - b * 0.07 : 1;
    switch (style) {
      case 'verse':
        out.push(...roll(at(b, 0), 9 * S, c.v, 0.62), ...roll(at(b, 11), 3 * S, c.v.slice(1), 0.42, 10));
        break;
      case 'lift':
        out.push(...roll(at(b, 0), 7 * S, c.v, 0.66), ...roll(at(b, 7), 2 * S, c.v.slice(2), 0.4, 8), ...roll(at(b, 10), 5 * S, c.v.slice(1), 0.5, 12));
        break;
      case 'soft':
        out.push(...roll(at(b, 0), 15 * S, c.v, 0.46, 40));
        break;
      case 'outro':
        out.push(...roll(at(b, 0), (b === prog.length - 1 ? 16 : 10) * S, c.v, 0.6 * fade, 30));
        if (b < prog.length - 2) out.push(...roll(at(b, 11), 3 * S, c.v.slice(1), 0.38 * fade, 10));
        break;
    }
  });
  return clip(name, prog.length, out);
}

/** Pad: the four-note voicing, so a chord and the release of the one before fit poly's eight voices. */
function pad(name: string, prog: Prog, vel = 0.55): Clip {
  const out: Note[] = [];
  prog.forEach((c, b) => { for (const p of c.v) out.push(note(at(b, 0), 16 * S, p, vel)); });
  return clip(name, prog.length, out);
}

/** Bell arp: sixteenths through the voicing an octave up, accents on the beat. */
const ARP_ORDER = [0, 2, 1, 3, 2, 0, 3, 1, 0, 2, 1, 3, 2, 3, 1, 2];
function arp(name: string, prog: Prog, sparse = false): Clip {
  const out: Note[] = [];
  prog.forEach((c, b) => {
    ARP_ORDER.forEach((k, s) => {
      if (sparse && s % 4 === 3) return;
      out.push(note(at(b, s), 2 * S, c.v[k]! + 12, s % 4 === 0 ? 0.62 : s % 2 === 0 ? 0.45 : 0.34));
    });
  });
  return clip(name, prog.length, out);
}

/** Felt-piano ostinato: broken chords in eighths, left hand on the root. */
function ostinato(name: string, prog: Prog, vel = 0.42): Clip {
  const order = [0, 2, 1, 3, 2, 1, 3, 2];
  const out: Note[] = [];
  prog.forEach((c, b) => {
    out.push(note(at(b, 0), 14 * S, c.root + 12, vel + 0.05));
    order.forEach((k, e) => out.push(note(at(b, e * 2), 3 * S, c.v[k]!, e === 0 ? vel + 0.08 : vel - (e % 2) * 0.06)));
  });
  return clip(name, prog.length, out);
}

// ─── melodies (D minor) ─────────────────────────────────────────────────────

/** The motif: a falling sequence that climbs back, over PROG.A. */
const MOTIF: Line = [
  [0, 0, 4, 74], [0, 4, 2, 72], [0, 6, 10, 69],
  [1, 0, 4, 76], [1, 4, 2, 74], [1, 6, 10, 72],
  [2, 0, 3, 69], [2, 3, 3, 72], [2, 6, 4, 76], [2, 10, 6, 77],
  [3, 0, 8, 74], [3, 8, 4, 72], [3, 12, 4, 70],
];

/** The bridge melody, over PROG.BRIDGE (E♭ colours bars 1 and 3). */
const BRIDGE_LINE: Line = [
  [0, 0, 4, 70], [0, 4, 4, 74], [0, 8, 8, 79],
  [1, 0, 6, 77], [1, 6, 4, 76], [1, 10, 6, 74],
  [2, 0, 8, 81], [2, 8, 4, 79], [2, 12, 4, 77],
  [3, 0, 16, 74],
];

/** The lead's hook, over PROG.B twice. */
const HOOK: Line = [
  [0, 0, 10, 81], [0, 10, 6, 79],
  [1, 0, 12, 76], [1, 12, 4, 79],
  [2, 0, 6, 77], [2, 6, 4, 81], [2, 10, 6, 84],
  [3, 0, 8, 82], [3, 8, 4, 81], [3, 12, 4, 79],
  [4, 0, 16, 81],
  [5, 0, 8, 76], [5, 8, 8, 74],
  [6, 0, 12, 77], [6, 12, 4, 81],
  [7, 0, 8, 76], [7, 8, 8, 79],
];

/** The lead in VERSE 2: the motif, long-toned, then an answer an octave up. */
const LEAD_A: Line = [
  [0, 0, 6, 74], [0, 6, 4, 72], [0, 10, 6, 69],
  [1, 0, 6, 76], [1, 6, 4, 74], [1, 10, 6, 72],
  [2, 0, 8, 77], [2, 8, 8, 76],
  [3, 0, 16, 74],
  [4, 0, 6, 81], [4, 6, 4, 79], [4, 10, 6, 77],
  [5, 0, 6, 76], [5, 6, 4, 74], [5, 10, 6, 72],
  [6, 0, 8, 72], [6, 8, 8, 76],
  [7, 0, 12, 74], [7, 12, 4, 72],
];

/** Felt piano's left hand: root and fifth, an octave up from the bass. */
const leftHand = (prog: Prog, vel: number, from = 0): Note[] => prog.flatMap((c, b) => [note(at(b + from, 0), 16 * S, c.root + 12, vel), note(at(b + from, 0) + 30, 16 * S - 30, c.root + 19, vel - 0.08)]);

// ─── devices ────────────────────────────────────────────────────────────────

const dev = (kind: string, params: Record<string, number>): DeviceRef => ({ id: newId(kind), kind, params });

const DRUMS = () => dev('drums', {
  kick_tune: 48, kick_decay: 440, kick_drive: 22, kick_level: 72,
  snare_tune: 176, snare_decay: 220, snare_tone: 52, snare_level: 66,
  ch_decay: 38, ch_tone: 8200, ch_level: 58,
  oh_decay: 320, oh_tone: 7200, oh_level: 38,
  clap_tune: 1000, clap_decay: 260, clap_level: 38,
  rim_tune: 1500, rim_decay: 32, rim_tone: 35, rim_level: 52,
  tom_tune: 92, tom_decay: 420, tom_level: 52,
  perc_tune: 1900, perc_decay: 35, perc_fm: 70, perc_level: 34,
  drive: 22, tone: -8, width: 60, level: 82,
});
const BASS = () => dev('poly', {
  wave1: 3, wave2: 2, detune: 3, tune2: 0, osc1: 85, osc2: 35, sub: 0, noise: 0,
  cutoff: 520, res: 8, envamt: 16, keytrk: 20, fatk: 2, fdec: 320, fsus: 30, frel: 200,
  atk: 4, dec: 900, sus: 65, rel: 140, glide: 1, unison: 0, spread: 0, drive: 36,
});
const EP = () => dev('keys', { model: 0, tone: 55, decay: 5200, release: 320, trem: 34, rate: 3.4, drive: 26, hammer: 12, velsens: 65, spread: 45, detune: 5 });
const FELT = () => dev('keys', { model: 1, tone: 42, decay: 7000, release: 480, trem: 0, rate: 4, drive: 10, hammer: 55, velsens: 75, spread: 50, detune: 3 });
const BELL = () => dev('keys', { model: 2, tone: 40, decay: 1100, release: 180, trem: 0, rate: 4, drive: 8, hammer: 0, velsens: 60, spread: 70, detune: 6 });
const PAD = () => dev('poly', {
  wave1: 0, wave2: 0, detune: 16, tune2: 0, osc1: 70, osc2: 55, sub: 8, noise: 4,
  cutoff: 1000, res: 12, envamt: 12, keytrk: 30, fatk: 1500, fdec: 3000, fsus: 60, frel: 2500,
  atk: 1400, dec: 2000, sus: 85, rel: 2600, glide: 1, unison: 1, spread: 85, drive: 8,
});
const LEAD = () => dev('poly', {
  wave1: 0, wave2: 1, detune: 10, tune2: 0, osc1: 75, osc2: 28, sub: 0, noise: 5,
  cutoff: 1400, res: 18, envamt: 24, keytrk: 40, fatk: 60, fdec: 900, fsus: 45, frel: 800,
  atk: 45, dec: 1200, sus: 70, rel: 900, glide: 70, unison: 1, spread: 50, drive: 16,
});
const DUST = () => dev('dust', { crackle: 40, pop: 18, hiss: 22, rumble: 16, tone: 5000, width: 70, fade: 900 });
const TAPE = (p: Record<string, number>) => dev('fx-tape', { wow: 0, flutter: 0, sat: 30, age: 35, hiss: 0, crush: 0, mix: 100, ...p });
const VERB = (p: Record<string, number>) => dev('fx-reverb', { size: 62, damp: 50, pre: 20, mix: 25, width: 100, ...p });
const ECHO = (p: Record<string, number>) => dev('fx-delay', { time: 2, fdbk: 42, tone: 3000, mix: 25, ping: 1, ...p });

// ─── the song ───────────────────────────────────────────────────────────────

export const SECTIONS = [
  { name: 'INTRO', bar: 0 }, { name: 'VERSE', bar: 8 }, { name: 'LIFT', bar: 24 }, { name: 'BREAK', bar: 32 },
  { name: 'VERSE 2', bar: 40 }, { name: 'LIFT 2', bar: 56 }, { name: 'OUTRO', bar: 72 },
] as const;
export const SONG_BARS = 80;

/** Scene rows (= slots): one per section, plus a FILL row for the drums. */
const ROW = { INTRO: 0, VERSE: 1, LIFT: 2, BREAK: 3, VERSE2: 4, LIFT2: 5, FILL: 6, OUTRO: 7 } as const;

export function demoProject(): Project {
  const base = emptyProject('late tram home');
  const slots = (m: Partial<Record<number, Clip>>) => Array.from({ length: 8 }, (_, i) => m[i] ?? null);

  // Drums. KICK 0 · SNARE 1 · CH 2 · OH 3 · CLAP 4 · RIM 5 · TOM 6 · PERC 7. Snare and rim sit a little late.
  const late = { [SN]: 16, [RIM]: 10, [CL]: 12 };
  const drums = slots({
    [ROW.INTRO]: kit('TICKS', { [CH]: '3.2.4.2.3.2.4.2.3.2.4.2.3.2.4.23', [PERC]: '..........2.............2.....2.' }, late),
    [ROW.VERSE]: kit('DUSTY', {
      [K]: '9.........7.....9.....5...7.....',
      [SN]: '....8.......8..2....8.......8.3.',
      [CH]: '6.3.5.3.6.3.5.346.3.5.3.6.3.5.3.',
      [OH]: '..............................4.',
    }, late),
    [ROW.LIFT]: kit('OPEN', {
      [K]: '9.........7.....9.....5...7..4..',
      [SN]: '....8.......8..2....8.......8.3.',
      [CH]: '6343634363436343634363436343634.',
      [OH]: '......3.......3.......3.......4.',
      [RIM]: '...........3..........3.....3...',
    }, late),
    [ROW.BREAK]: kit('RIMS', {
      [RIM]: '....6.......6.......6.......6.4.',
      [CH]: '3.2.3.2.3.2.3.2.3.2.3.2.3.2.3.2.',
      [PERC]: '.......2.......2.......2.....2..',
      [TOM]: '..........................3...2.',
    }, late),
    [ROW.VERSE2]: kit('DUSTY+', {
      [K]: '9.........7..4..9.....5...7.....',
      [SN]: '....8..2....8..2....8..2....8.3.',
      [CH]: '6.3.5.3.6.3.5.346.3.5.3.6.3.5.34',
      [OH]: '..............4...............4.',
      [PERC]: '...2.......2.......2.......2....',
    }, late),
    [ROW.LIFT2]: kit('WIDE', {
      [K]: '9.........7.....9.....5...7..4..',
      [SN]: '....8.......8..2....8.......8.3.',
      [CL]: '....5.......5.......5.......5...',
      [CH]: '6343634363436343634363436343634.',
      [OH]: '......3.......3.......3.......4.',
      [RIM]: '...........3..........3.....3...',
    }, late),
    [ROW.FILL]: kit('FILL', {
      [K]: '9.......7.......',
      [SN]: '....7.....5.6778',
      [TOM]: '........6.5.4...',
      [CH]: '5.3.5.3.........',
    }, late),
    [ROW.OUTRO]: kit('FADE', {
      [RIM]: '....5.......4.......4.......3...',
      [CH]: '4.2.3.2.4.2.3.2.3.2.3.2.3.2.2.1.',
    }, late),
  });

  const bass = slots({
    [ROW.VERSE]: bassLine('ROOTS', PROG.A, 'verse'),
    [ROW.LIFT]: bassLine('LIFT', PROG.B, 'lift'),
    [ROW.BREAK]: bassLine('HOLD', PROG.BRIDGE, 'held'),
    [ROW.VERSE2]: bassLine('WALK', PROG.A, 'walk'),
    [ROW.LIFT2]: bassLine('LIFT', PROG.B, 'lift'),
    [ROW.OUTRO]: bassLine('LAST', PROG.OUTRO, 'outro'),
  });

  const keys = slots({
    [ROW.VERSE]: comp('COMP', PROG.A, 'verse'),
    [ROW.LIFT]: comp('PUSH', PROG.B, 'lift'),
    [ROW.BREAK]: comp('SOFT', PROG.BRIDGE, 'soft'),
    [ROW.VERSE2]: comp('COMP', PROG.A, 'verse'),
    [ROW.LIFT2]: comp('PUSH', PROG.B, 'lift'),
    [ROW.OUTRO]: comp('LAST', PROG.OUTRO, 'outro'),
  });

  const piano = slots({
    [ROW.INTRO]: clip('MOTIF', 4, [...line(MOTIF, 0.58), ...leftHand(PROG.A, 0.42)]),
    // The verse answers the keys: the motif's first and third bars only, softer, an octave up.
    [ROW.VERSE]: clip('ECHO', 4, line(MOTIF.filter(([b]) => b === 0 || b === 2), 0.4, 12)),
    [ROW.LIFT]: ostinato('BROKEN', PROG.B, 0.38),
    [ROW.BREAK]: clip('BRIDGE', 4, [...line(BRIDGE_LINE, 0.6), ...leftHand(PROG.BRIDGE, 0.4)]),
    [ROW.VERSE2]: ostinato('BROKEN', PROG.A, 0.34),
    [ROW.LIFT2]: ostinato('BROKEN', PROG.B, 0.4),
    [ROW.OUTRO]: clip('GOODBYE', 8, [
      ...line(MOTIF, 0.5),
      ...line([[4, 0, 4, 74], [4, 4, 2, 72], [4, 6, 10, 69], [5, 0, 4, 76], [5, 4, 2, 74], [5, 6, 10, 72]], 0.38),
      ...leftHand(PROG.OUTRO.slice(0, 6), 0.36),
      // The last chord: D minor (add9), held for two bars.
      ...roll(at(6, 0), 2 * BAR, [38, 50, 57, 60, 64, 65, 69], 0.42, 45),
    ]),
  });

  const pads = slots({
    [ROW.INTRO]: pad('HAZE', PROG.A, 0.4),
    [ROW.LIFT]: pad('GLOW', PROG.B, 0.5),
    [ROW.BREAK]: pad('DEEP', PROG.BRIDGE, 0.55),
    [ROW.VERSE2]: pad('HAZE', PROG.A, 0.42),
    [ROW.LIFT2]: pad('GLOW', PROG.B, 0.55),
    [ROW.OUTRO]: pad('LAST', PROG.OUTRO, 0.4),
  });

  const arps = slots({
    [ROW.LIFT]: arp('GLASS', PROG.B),
    [ROW.BREAK]: arp('SPARSE', PROG.BRIDGE, true),
    [ROW.VERSE2]: arp('GLASS', PROG.A, true),
    [ROW.LIFT2]: arp('GLASS', PROG.B),
  });

  const lead = slots({
    [ROW.LIFT]: clip('HOOK', 8, line(HOOK, 0.45)),
    [ROW.VERSE2]: clip('SING', 8, line(LEAD_A, 0.55)),
    [ROW.LIFT2]: clip('HOOK', 8, line(HOOK, 0.62)),
  });

  const vinyl = clip('VINYL', 8, [note(0, 8 * BAR, 60, 0.8)]);
  const dust = slots(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, vinyl])));

  const spec: Omit<Track, 'id' | 'color' | 'mute' | 'solo'>[] = [
    { name: 'DRUMS', instrument: DRUMS(), effects: [TAPE({ sat: 40, age: 22, crush: 10 })], volume: -7, pan: 0, slots: drums },
    { name: 'BASS', instrument: BASS(), effects: [], volume: -7, pan: 0, slots: bass },
    { name: 'KEYS', instrument: EP(), effects: [TAPE({ wow: 42, flutter: 26, sat: 25, age: 40, hiss: 10 }), VERB({ size: 58, damp: 55, mix: 20 })], volume: -10, pan: -0.12, slots: keys },
    { name: 'PIANO', instrument: FELT(), effects: [VERB({ size: 76, damp: 50, pre: 24, mix: 30 })], volume: -6, pan: 0.1, slots: piano },
    { name: 'PAD', instrument: PAD(), effects: [VERB({ size: 88, damp: 60, pre: 30, mix: 45 })], volume: -14, pan: 0, slots: pads },
    { name: 'ARP', instrument: BELL(), effects: [ECHO({ time: 2, fdbk: 48, tone: 3200, mix: 32 })], volume: -10, pan: 0.2, slots: arps },
    { name: 'LEAD', instrument: LEAD(), effects: [ECHO({ time: 4, fdbk: 40, tone: 2600, mix: 26 }), VERB({ size: 82, damp: 55, pre: 40, mix: 38 })], volume: -6, pan: -0.08, slots: lead },
    { name: 'DUST', instrument: DUST(), effects: [], volume: -14, pan: 0, slots: dust },
  ];
  const tracks: Track[] = base.tracks.map((t, i) => ({ ...t, ...spec[i]! }));

  // The timeline: [track, row, from bar, to bar].
  const T = { DRUMS: 0, BASS: 1, KEYS: 2, PIANO: 3, PAD: 4, ARP: 5, LEAD: 6, DUST: 7 };
  const plan: [number, number, number, number][] = [
    [T.DUST, ROW.INTRO, 0, 80],

    [T.PIANO, ROW.INTRO, 0, 8],
    [T.PAD, ROW.INTRO, 4, 8],
    [T.DRUMS, ROW.INTRO, 4, 8],

    [T.DRUMS, ROW.VERSE, 8, 23], [T.DRUMS, ROW.FILL, 23, 24],
    [T.BASS, ROW.VERSE, 8, 24],
    [T.KEYS, ROW.VERSE, 8, 24],
    [T.PIANO, ROW.VERSE, 8, 24],

    [T.DRUMS, ROW.LIFT, 24, 31], [T.DRUMS, ROW.FILL, 31, 32],
    [T.BASS, ROW.LIFT, 24, 32],
    [T.KEYS, ROW.LIFT, 24, 32],
    [T.PIANO, ROW.LIFT, 24, 32],
    [T.PAD, ROW.LIFT, 24, 32],
    [T.ARP, ROW.LIFT, 28, 32],
    [T.LEAD, ROW.LIFT, 24, 32],

    [T.DRUMS, ROW.BREAK, 32, 39], [T.DRUMS, ROW.FILL, 39, 40],
    [T.BASS, ROW.BREAK, 32, 40],
    [T.KEYS, ROW.BREAK, 32, 40],
    [T.PIANO, ROW.BREAK, 32, 40],
    [T.PAD, ROW.BREAK, 32, 40],
    [T.ARP, ROW.BREAK, 36, 40],

    [T.DRUMS, ROW.VERSE2, 40, 55], [T.DRUMS, ROW.FILL, 55, 56],
    [T.BASS, ROW.VERSE2, 40, 56],
    [T.KEYS, ROW.VERSE2, 40, 56],
    [T.PIANO, ROW.VERSE2, 40, 56],
    [T.PAD, ROW.VERSE2, 48, 56],
    [T.ARP, ROW.VERSE2, 40, 56],
    [T.LEAD, ROW.VERSE2, 48, 56],

    [T.DRUMS, ROW.LIFT2, 56, 71], [T.DRUMS, ROW.FILL, 71, 72],
    [T.BASS, ROW.LIFT2, 56, 72],
    [T.KEYS, ROW.LIFT2, 56, 72],
    [T.PIANO, ROW.LIFT2, 56, 72],
    [T.PAD, ROW.LIFT2, 56, 72],
    [T.ARP, ROW.LIFT2, 56, 72],
    [T.LEAD, ROW.LIFT2, 56, 72],

    [T.DRUMS, ROW.OUTRO, 72, 76],
    [T.BASS, ROW.OUTRO, 72, 80],
    [T.KEYS, ROW.OUTRO, 72, 80],
    [T.PIANO, ROW.OUTRO, 72, 80],
    [T.PAD, ROW.OUTRO, 72, 80],
  ];
  const lanes: Region[][] = emptyArrangement().lanes.map(() => []);
  for (const [track, row, from, to] of plan) lanes[track] = placeRegion(lanes[track]!, newRegion(row, from * BAR, (to - from) * BAR));
  const arrangement: Arrangement = {
    lanes,
    loop: { startTick: 8 * BAR, endTick: 24 * BAR, on: false },
    markers: SECTIONS.map((s) => ({ tick: s.bar * BAR, name: s.name })),
  };

  const names = ['INTRO', 'VERSE', 'LIFT', 'BREAK', 'VERSE 2', 'LIFT 2', 'FILL', 'OUTRO'];
  return { ...base, bpm: 88, swing: 0.4, masterVolume: 1.5, tracks, scenes: names.map((name) => ({ name })), arrangement };
}
