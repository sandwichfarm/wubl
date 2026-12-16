/**
 * *Where the River Widens* (LI-001 §18): the reference composition, written as a wubl song.
 *
 *   node scripts/instruments/run.mjs docs/instruments/river/compose.ts [out.wubl.json]
 *
 * Builds the project from the score below, validates it with the engine's `checkProject` and writes
 * `docs/instruments/river/where-the-river-widens.wubl.json` (FILE → Open in the studio). Ids are fixed, so the
 * file regenerates byte for byte. The render script (`render.ts`) and the e2e play that file, not this score.
 *
 * D minor, 72 BPM, five sections (§18.1). Each success test sits in it unchanged:
 *
 *   SOURCE    bars  1–8   FELT alone: the §7.10 sequence (D2 A4 D5 E5 F5 E5, low velocity, seconds apart, no pedal)
 *   CURRENT   bars  9–16  FELT, GUT, SKIN brushes: the §10.14 bass line, twice, under quiet piano chords
 *   BEND      bars 17–24  BOW cello, BREATH bass clarinet: the §8.10 gesture, answered by the §9.9 phrase
 *   WIDENING  bars 25–56  all six: the §11.19 groove for 32 bars, a D minor string chord, the §12.13 horn chord behind it
 *   MOUTH     bars 57–66  FELT and a single horn: the sequence again, pedal held through the final release
 *
 * No effects on any track (§18.2): faders and pans only.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkProject, PPQ, PROJECT_FORMAT, SCENES, TICKS_PER_BAR,
  type AutoLane, type AutoPoint, type Clip, type DeviceRef, type Note, type NoteFx, type Project, type Region, type Track,
} from '../../../packages/engine/src/index.ts';
import { MODELS as GUT_MODELS } from '../../../devices/gut/src/models.ts';
import { V } from '../../../devices/skin/src/params.ts';
import { MODELS as BREATH_MODELS } from '../../../devices/breath/src/models.ts';
import { MODELS as BRASS_MODELS } from '../../../devices/brass/src/models.ts';

// ---------------------------------------------------------------- time

export const BPM = 72;
export const NAME = 'Where the River Widens';
const BAR = TICKS_PER_BAR;
/** Ticks of a beat count (quarter notes). */
const B = (beats: number): number => Math.round(beats * PPQ);
/** Ticks of a duration in seconds, at the song's tempo. */
const S = (seconds: number): number => Math.round((seconds * BPM * PPQ) / 60);

/** The sections: first bar (0-based) and length in bars. The scene row of each is its index. */
export const SECTIONS = [
  { name: 'SOURCE', bar: 0, bars: 8 },
  { name: 'CURRENT', bar: 8, bars: 8 },
  { name: 'BEND', bar: 16, bars: 8 },
  { name: 'WIDENING', bar: 24, bars: 32 },
  { name: 'MOUTH', bar: 56, bars: 10 },
] as const;
type SectionName = (typeof SECTIONS)[number]['name'];
const section = (name: SectionName) => SECTIONS.find((s) => s.name === name)!;
/** Song tick of a bar (0-based) and beat in it. */
const at = (bar: number, beat = 0): number => bar * BAR + B(beat);

// ---------------------------------------------------------------- notes

const note = (tick: number, dur: number, pitch: number, vel: number, fx?: Record<string, number>): Note => ({
  tick, dur: Math.max(1, dur), pitch, vel: Math.round(vel * 1000) / 1000,
  ...(fx ? { fx: Object.entries(fx).map(([id, value]): NoteFx => ({ id, value })) } : {}),
});

/** A chord: every pitch at one tick. */
const chord = (tick: number, dur: number, pitches: readonly number[], vel: number): Note[] => pitches.map((p) => note(tick, dur, p, vel));

/**
 * Chords voice by voice, legato: a voice that keeps its pitch is held across, one that moves overlaps the
 * next chord slightly. `chords[i]` starts at `starts[i]` (ticks); the last ends at `end`.
 */
function voiceLed(chords: readonly (readonly number[])[], starts: readonly number[], end: number, vel: (i: number) => number, overlap = B(0.06)): Note[] {
  const out: Note[] = [];
  const voices = Math.max(...chords.map((c) => c.length));
  for (let v = 0; v < voices; v++) {
    let from = -1; let pitch = -1;
    chords.forEach((c, i) => {
      const p = c[v] ?? -1;
      if (p === pitch) return;
      if (pitch >= 0) out.push(note(starts[from]!, starts[i]! - starts[from]! + overlap, pitch, vel(from)));
      from = i; pitch = p;
    });
    if (pitch >= 0) out.push(note(starts[from]!, end - starts[from]!, pitch, vel(from)));
  }
  return out;
}

/** Linear ramp points of an automation lane. */
const ramp = (t0: number, t1: number, v0: number, v1: number): AutoPoint[] => [{ tick: t0, value: v0 }, { tick: t1, value: v1 }];

/** Sustain pedal changed at each tick in `changes` (legato pedalling: up just before, down again just after). */
function pedalling(changes: readonly number[], downFrom?: number): AutoPoint[] {
  const pts: AutoPoint[] = [{ tick: 0, value: 0 }];
  if (downFrom !== undefined) pts.push({ tick: downFrom - B(0.05), value: 0 }, { tick: downFrom + B(0.2), value: 100 });
  for (const c of changes) pts.push({ tick: c - B(0.05), value: 100 }, { tick: c, value: 0 }, { tick: c + B(0.2), value: 100 });
  return pts;
}

// ---------------------------------------------------------------- §7.10 FELT: the sequence

/**
 * §7.10, as rendered for the FELT PR (devices/piano/scripts/felt-demos.ts, SUCCESS), moved to start at 0:
 * [seconds, note, velocity, seconds held]. D2, A4, D5, E5, F5, E5 at a low velocity, about four seconds apart.
 */
export const FELT_SEQUENCE = [[0, 38, 0.22, 3.6], [4.2, 69, 0.2, 3.4], [8.3, 74, 0.2, 3.2], [12.3, 76, 0.19, 3.2], [16.3, 77, 0.21, 3.2], [20.3, 76, 0.18, 4.6]] as const;

// ---------------------------------------------------------------- §10.14 GUT: the bass line

/**
 * §10.14, as rendered for the GUT PR (devices/gut/scripts/render-demos.ts, dMinorLine), in beats:
 * D2 ——— A1 C2 D2 —— | B♭1 —— F2 —— D2 —— | A1 ——— C2 E2 F2 —— | C2 ——— G1 —— C2 ——
 * Accents on the downbeats, lighter pickups, each note let go a little before the next.
 */
export const BASS_BARS: readonly (readonly (readonly [number, number, number])[])[] = [
  [[38, 0, 1.5], [33, 1.5, 0.5], [36, 2, 0.5], [38, 2.5, 1.5]],
  [[34, 0, 1.25], [41, 1.25, 1.25], [38, 2.5, 1.5]],
  [[33, 0, 1.5], [36, 1.5, 0.5], [40, 2, 0.5], [41, 2.5, 1.5]],
  [[36, 0, 1.5], [31, 1.5, 1], [36, 2.5, 1.5]],
];

/** The line for `bars` bars from song bar `bar`, with the GUT demo's velocities. `grid` moves each start onto a grid (beats). */
function bassLine(bar: number, bars: number, grid?: number): Note[] {
  const out: Note[] = [];
  let k = 0;
  for (let b = 0; b < bars; b++) {
    const line = BASS_BARS[b % 4]!;
    line.forEach(([n, s, d], j) => {
      const vel = s === 0 ? 0.72 : s % 1 === 0.5 ? 0.5 : 0.6;
      const start = grid ? Math.round(s / grid) * grid : s;
      const next = j + 1 < line.length ? (grid ? Math.round(line[j + 1]![1] / grid) * grid : line[j + 1]![1]) : 4;
      const len = grid ? Math.min(d, next - start) : d;
      out.push(note(at(bar + b, start), B(len * 0.92), n, vel + 0.04 * (((k++ * 5) % 3) - 1)));
    });
  }
  return out;
}

// ---------------------------------------------------------------- §11.19 SKIN: the groove

/** §11.19, unchanged: six steps to the beat, four beats to the bar. */
export const GROOVE = {
  KICK: 'X..... ...... X..... ..o...',
  SNARE: '...... X..... ...... X.....',
  GHOST: '....o. ....o. ...o.. ....o.',
  SHAKER: 'x.x.xx x.x.x. x.x.xx x.x.x.',
  WOOD: '.....x ...... ..x... ......',
} as const;
const drum = (voice: number): number => 36 + voice;

/** One bar of the §11.19 groove, with the SKIN PR's velocities (devices/skin/scripts/render-demos.ts) and 0.1 s strokes. */
function grooveBar(): Note[] {
  const lanes: [string, number, (c: string) => number][] = [
    [GROOVE.KICK, V.KICK!, (c) => (c === 'X' ? 0.86 : 0.5)],
    [GROOVE.SNARE, V.SNARE!, () => 0.82],
    [GROOVE.GHOST, V.SNARE!, () => 0.2],
    [GROOVE.SHAKER, V.SHAKER!, () => 0.55],
    [GROOVE.WOOD, V.WOOD!, () => 0.5],
  ];
  const out: Note[] = [];
  for (const [line, voice, vel] of lanes) {
    const steps = line.replace(/ /g, '');
    for (let i = 0; i < steps.length; i++) if (steps[i] !== '.') out.push(note(B(i / 6), S(0.1), drum(voice), vel(steps[i]!)));
  }
  return out.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
}

/** Two bars of brushes (the SKIN PR's 04-brushes, without its ride): a held sweep each bar, taps on 2 and 4, a feathered kick. */
function brushBars(): Note[] {
  const out: Note[] = [];
  for (let bar = 0; bar < 2; bar++) {
    const o = bar * 4;
    out.push(note(B(o), B(4 * 0.98), drum(V.SWEEP!), 0.55 + 0.1 * bar, { pth: bar }));
    out.push(note(B(o + 1), S(0.1), drum(V.BRUSH!), 0.62), note(B(o + 3), S(0.1), drum(V.BRUSH!), 0.66), note(B(o + 2 + 4 / 6), S(0.1), drum(V.BRUSH!), 0.25));
    out.push(note(B(o), S(0.1), drum(V.KICK!), 0.4), note(B(o + 2), S(0.1), drum(V.KICK!), 0.32));
    out.push(note(B(o + 1), S(0.1), drum(V.PH!), 0.45), note(B(o + 3), S(0.1), drum(V.PH!), 0.45));
  }
  return out.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
}

// ---------------------------------------------------------------- §8.10 BOW: the cello gesture

/**
 * §8.10, as rendered for the BOW PR (devices/bow/scripts/render-demos.ts, 01-success-cello), moved to start at 0:
 * D3 (sul G) held 8 s with DYNAMIC rising 30 → 92 and VIBRATO 5 → 75, slurred to F3, back to E3, DYNAMIC
 * falling to 55, released. [seconds, note, velocity, seconds held].
 */
export const CELLO_GESTURE = [[0, 50, 0.45, 8.05], [8.0, 53, 0.55, 1.55], [9.5, 52, 0.5, 2.0]] as const;
const CELLO_BASE = { dynamic: 30, vibrato: 5 };

// ---------------------------------------------------------------- §9.9 BREATH: the bass clarinet answer

/**
 * §9.9, as rendered for the BREATH PR (devices/breath/scripts/render-demos.ts, SUCCESS), moved to start at 0:
 * D4 C4 slurred, a rest too short to breathe in comfortably (the breath there makes the second phrase a
 * little late), B♭3 A3. [seconds, note, velocity, seconds held].
 */
export const CLARINET_ANSWER = [[0, 62, 0.62, 1.75], [1.7, 60, 0.6, 2.2], [4.15, 58, 0.6, 1.35], [5.5, 57, 0.58, 1.8]] as const;

// ---------------------------------------------------------------- §12.13 BRASS: the horn chord

/**
 * §12.13 on Four Horns, concert pitch: Horn 1 F4, Horn 3 D4, Horn 2 A3, Horn 4 D3, held twelve seconds, as
 * rendered for the BRASS PR (devices/brass/scripts/render-demos.ts, SUCCESS): velocity 1, DYNAMIC 5 (ppp)
 * rising to 55 (mf) over six seconds and falling to 25 (p) over the next six.
 */
export const HORN_CHORD = [65, 62, 57, 50] as const;
export const HORN_SECONDS = 12;
const HORN_SWELL = [[0, 5], [6, 55], [12, 25]] as const;

// ---------------------------------------------------------------- harmony (Widening)

/** The bass line's four bars as chords for the strings: Dm, B♭, Am (over the F), C. */
const CHORALE = [[50, 57, 62, 65, 69], [50, 58, 62, 65, 70], [52, 57, 60, 64, 69], [52, 55, 60, 64, 67]] as const;
const D_MINOR = [50, 57, 62, 65, 69] as const;
/** Piano voicings for the same four bars, around D4. */
const PIANO_CHORDS = [[62, 65, 69], [62, 65, 70], [60, 64, 69], [60, 64, 67]] as const;

// ---------------------------------------------------------------- the parts, per section

type Parts = Partial<Record<SectionName, Note[]>>;

/** FELT: the sequence; quiet chords under the bass; sparse in Widening; the sequence again at the mouth. */
function pianoParts(): Parts {
  const src = FELT_SEQUENCE.map(([s, n, v, d]) => note(S(s), S(d), n, v));
  const current: Note[] = [];
  for (let b = 0; b < 8; b++) current.push(...chord(at(b, 0.5), B(3.4), PIANO_CHORDS[b % 4]!, 0.24 + 0.02 * (b % 2)));
  // Second time round, the sequence's upper notes come back as a slow melody on beat 3.
  current.push(note(at(4, 2), B(1), 69, 0.26), note(at(4, 3), B(1), 74, 0.27), note(at(5, 2), B(2), 77, 0.28), note(at(6, 2), B(1), 76, 0.27), note(at(6, 3), B(1), 72, 0.24), note(at(7, 2), B(2), 76, 0.25));
  const widening: Note[] = [];
  for (let c = 0; c < 8; c++) {
    const b0 = c * 4;
    if (c === 2 || c === 3) {
      // Under the horns' entry: only the sequence's high notes, far apart.
      if (c === 2) widening.push(note(at(b0, 0), B(6), 74, 0.2), note(at(b0 + 2, 0), B(6), 69, 0.19));
      else widening.push(note(at(b0, 2), B(4), 77, 0.2), note(at(b0 + 2, 0), B(6), 76, 0.19));
      continue;
    }
    for (let b = 0; b < 4; b++) widening.push(...chord(at(b0 + b, 0.5), B(3.3), PIANO_CHORDS[b]!, c >= 6 ? 0.34 : 0.3));
    if (c === 1 || c === 5 || c === 7) {
      widening.push(note(at(b0, 2), B(1), 69, 0.32), note(at(b0, 3), B(1), 74, 0.33), note(at(b0 + 1, 2), B(2), 77, 0.34), note(at(b0 + 2, 2), B(1), 76, 0.33), note(at(b0 + 2, 3), B(1), 72, 0.3), note(at(b0 + 3, 2), B(2), c === 7 ? 74 : 76, 0.3));
    }
  }
  const mouth: Note[] = [
    // The sequence again, a bar apart, pedal down: then a low D minor, let go while the pedal stays down.
    note(at(0), B(3.5), 38, 0.2), note(at(1), B(3.5), 69, 0.19), note(at(2), B(3.5), 74, 0.19), note(at(3), B(3.5), 76, 0.18), note(at(4), B(3.5), 77, 0.19), note(at(5), B(6), 76, 0.17),
    ...chord(at(7), B(7.5), [38, 45, 53, 62], 0.16),
  ];
  return { SOURCE: src, CURRENT: current, WIDENING: widening, MOUTH: mouth };
}

/** The pedal across the song (song ticks): none in Source (§7.10 has none), changed each bar from Current on, held to the end. */
function pianoPedal(): AutoPoint[] {
  const changes: number[] = [];
  for (let b = 1; b < 8; b++) changes.push(at(section('CURRENT').bar + b));
  const bendStart = at(section('BEND').bar);
  const pts = pedalling(changes, at(section('CURRENT').bar));
  pts.push({ tick: bendStart - B(0.5), value: 100 }, { tick: bendStart, value: 0 });
  const w = section('WIDENING').bar;
  pts.push({ tick: at(w) - B(0.05), value: 0 }, { tick: at(w) + B(0.2), value: 100 });
  for (let b = 1; b < 32; b++) pts.push({ tick: at(w + b) - B(0.05), value: 100 }, { tick: at(w + b), value: 0 }, { tick: at(w + b) + B(0.2), value: 100 });
  const m = section('MOUTH').bar;
  // Into the mouth: one change at its first bar, then down to the end (the final chord is released under it).
  pts.push({ tick: at(m) - B(0.05), value: 100 }, { tick: at(m), value: 0 }, { tick: at(m) + B(0.2), value: 100 });
  pts.sort((a, b) => a.tick - b.tick);
  if (pts.some((x, i) => i > 0 && x.tick <= pts[i - 1]!.tick)) throw new Error('pedal points collide');
  return pts;
}

function gutParts(): Parts {
  return {
    CURRENT: bassLine(0, 8),
    // In Widening the line meets the groove's six-to-the-beat grid: its one sixteenth (B♭1 — F2) lands on the grid.
    WIDENING: bassLine(0, 32, 1 / 6),
  };
}

function skinParts(): Parts {
  return { CURRENT: brushBars(), WIDENING: grooveBar() };
}

function celloParts(): Parts {
  const bend = CELLO_GESTURE.map(([s, n, v, d], i) => note(S(s), S(d), n, v, i === 0 ? { str: 3 } : undefined));
  // After the answer: a low D2 (stopped on the C string) under the clarinet's A3, into Widening.
  bend.push(note(at(6), B(8), 38, 0.36));
  return { BEND: bend };
}

function cello(): AutoLane[] {
  const b = at(section('BEND').bar);
  return [
    { device: 'dev-cello', param: 'dynamic', points: [...ramp(b, b + S(7.5), 30, 92), ...ramp(b + S(9.5), b + S(11.5), 92, 55)] },
    { device: 'dev-cello', param: 'vibrato', points: ramp(b + S(0.7), b + S(7.5), 5, 75) },
  ];
}

function stringsParts(): Parts {
  // Bars 5–12 of Widening (29–36): a sustained D minor chord, behind which the horns arrive at bar 33; then, to the
  // end of the section, a chorale on the bass line's harmony, voice by voice (the D minor is held on into it).
  const chords: (readonly number[])[] = [D_MINOR]; const starts: number[] = [at(4)];
  for (let b = 12; b < 32; b++) { chords.push(CHORALE[b % 4]!); starts.push(at(b)); }
  return { WIDENING: voiceLed(chords, starts, at(32), () => 0.5) };
}

/** STRINGS' DYNAMIC: in at p, held at 40 (as behind the horns in the BRASS PR's §12.13 render) until bar 37, then the chorale grows. */
function strings(): AutoLane[] {
  const w = section('WIDENING').bar;
  return [{
    device: 'dev-strings', param: 'dynamic',
    points: [...ramp(at(w + 4), at(w + 6), 30, 40), ...ramp(at(w + 12), at(w + 24), 40, 72), ...ramp(at(w + 28), at(w + 32), 72, 45)],
  }];
}

/** BREATH: the §9.9 answer in Bend (from bar 21), a countermelody in Widening. */
function clarinetParts(): Parts {
  const bend = CLARINET_ANSWER.map(([s, n, v, d]) => note(at(4) + S(s), S(d), n, v));
  // Five short phrases, slurred within and with a breath between (a rest of half a beat or more).
  const phrases: [number, number, number][][] = [
    [[0, 57, 2], [2, 62, 2], [4, 65, 2.25]],
    [[7, 62, 1], [8, 64, 2], [10, 60, 1.25]],
    [[12, 60, 2], [14, 55, 1], [15, 57, 0.5]],
    [[16, 57, 2], [18, 62, 2], [20, 65, 2], [22, 67, 1.25]],
    [[24, 64, 3], [27, 60, 1], [28, 62, 3]],
  ];
  const counter = phrases.flatMap((ph) => ph.map(([b, n, d], i) => note(at(16) + B(b), B(d) + (i + 1 < ph.length ? B(0.05) : 0), n, 0.3)));
  return { BEND: bend, WIDENING: counter };
}

/** BRASS, Four Horns: the §12.13 chord at bar 33, then the chorale's lower voices for the last eight bars. */
function hornsParts(): Parts {
  const entry = HORN_CHORD.map((p) => note(at(8), S(HORN_SECONDS), p, 1));
  const late: (readonly number[])[] = []; const starts: number[] = [];
  for (let b = 24; b < 32; b++) { late.push(CHORALE[b % 4]!.slice(0, 4)); starts.push(at(b)); }
  return { WIDENING: [...entry, ...voiceLed(late, starts, at(32), () => 0.3)] };
}

/** BRASS, Four Horns: DYNAMIC ppp → mf → p over the twelve seconds, then a little more for the last eight bars. */
function horns(): AutoLane[] {
  const w = section('WIDENING').bar;
  const t = at(w + 8);
  return [{ device: 'dev-horns', param: 'dynamic', points: [...HORN_SWELL.map(([s, v]) => ({ tick: t + S(s), value: v })), ...ramp(at(w + 24), at(w + 28), 25, 85), ...ramp(at(w + 30), at(w + 32), 85, 45)] }];
}

/** BRASS, one horn (DISTANT HORN): a soft answer to the piano in the Mouth, ending on D4. */
function hornParts(): Parts {
  return { MOUTH: [note(at(1, 2), B(2), 57, 0.4), note(at(2), B(3), 62, 0.42), note(at(3, 2), B(2), 65, 0.4), note(at(4), B(2), 64, 0.38), note(at(4, 2), B(6), 62, 0.36)] };
}

// ---------------------------------------------------------------- tracks

interface Part {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  /** Bundled device id: one of the six. */
  readonly kind: string;
  readonly params: Readonly<Record<string, number>>;
  readonly volume: number;
  readonly pan: number;
  readonly parts: Parts;
  /** Sections whose clip is shorter than the section and loops under its region (bars). */
  readonly loops?: Partial<Record<SectionName, number>>;
  readonly lanes?: AutoLane[];
}

const find = (what: string, i: number): number => { if (i < 0) throw new Error(`no ${what} model`); return i; };
const gutModel = find('GUT STUDIO FINGER', GUT_MODELS.findIndex((m) => m.title === 'STUDIO FINGER'));
const bassClarinet = find('BREATH BASS CLARINET', BREATH_MODELS.findIndex((m) => m.title === 'BASS CLARINET'));
const fourHorns = find('BRASS FOUR HORNS', BRASS_MODELS.findIndex((m) => m.name === 'FOUR HORNS'));
const distantHorn = find('BRASS DISTANT HORN', BRASS_MODELS.findIndex((m) => m.name === 'DISTANT HORN'));

export const PARTS: readonly Part[] = [
  { id: 'piano', name: 'FELT', color: '#F4F4F4', kind: 'piano', params: { volume: 6 }, volume: 6, pan: 0, parts: pianoParts(), lanes: [{ device: 'dev-piano', param: 'pedal', points: pianoPedal() }] },
  { id: 'bass', name: 'BASS', color: '#FF6B1A', kind: 'gut', params: { model: gutModel }, volume: -7, pan: 0, parts: gutParts() },
  { id: 'drums', name: 'DRUMS', color: '#FFD21F', kind: 'skin', params: {}, volume: -12, pan: 0, parts: skinParts(), loops: { CURRENT: 2, WIDENING: 1 } },
  { id: 'cello', name: 'CELLO', color: '#C9895B', kind: 'bow', params: CELLO_BASE, volume: -7, pan: -0.2, parts: celloParts(), lanes: cello() },
  { id: 'strings', name: 'STRINGS', color: '#9B5CFF', kind: 'bow', params: { model: 7, identity: 37, distance: 55, air: 50, spread: 75, dynamic: 30 }, volume: -6, pan: 0.1, parts: stringsParts(), lanes: strings() },
  { id: 'clarinet', name: 'BASS CL', color: '#1FD18A', kind: 'breath', params: { model: bassClarinet }, volume: -12, pan: 0.25, parts: clarinetParts() },
  { id: 'horns', name: 'HORNS', color: '#3D7BFF', kind: 'brass', params: { model: fourHorns, dynamic: 5 }, volume: -24, pan: -0.15, parts: hornsParts(), lanes: horns() },
  { id: 'horn', name: 'HORN', color: '#19D3E6', kind: 'brass', params: { model: distantHorn, dynamic: 55 }, volume: -6, pan: -0.25, parts: hornParts() },
];

// ---------------------------------------------------------------- the project

export function compose(): Project {
  const lanes: Region[][] = [];
  const tracks: Track[] = PARTS.map((p, i) => {
    const slots: (Clip | null)[] = Array.from({ length: SCENES }, () => null);
    const lane: Region[] = [];
    SECTIONS.forEach((s, row) => {
      const notes = p.parts[s.name];
      if (!notes?.length) return;
      const bars = p.loops?.[s.name] ?? s.bars;
      const length = bars * BAR;
      for (const n of notes) if (n.tick < 0 || n.tick >= length) throw new Error(`${p.name} ${s.name}: a note at tick ${n.tick} is outside its ${bars}-bar clip`);
      const sorted = [...notes].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
      slots[row] = { id: `clip-${p.id}-${s.name.toLowerCase()}`, name: s.name, lengthTicks: length, notes: sorted };
      lane.push({ id: `rgn-${p.id}-${s.name.toLowerCase()}`, slot: row, startTick: s.bar * BAR, lengthTicks: s.bars * BAR, offsetTicks: 0 });
    });
    lanes.push(lane);
    const instrument: DeviceRef = { id: `dev-${p.id}`, kind: p.kind, params: p.params };
    return { id: `trk-${p.id}`, name: p.name, color: p.color, instrument, effects: [], volume: p.volume, pan: p.pan, mute: false, solo: false, slots, editor: p.kind === 'skin' ? 'steps' : 'roll' } satisfies Track;
  });
  const automation = PARTS.flatMap((p) => p.lanes ?? []);
  const end = SECTIONS.at(-1)!.bar + SECTIONS.at(-1)!.bars;
  const project: Project = {
    format: PROJECT_FORMAT,
    name: NAME,
    bpm: BPM,
    swing: 0,
    launchQuantum: BAR,
    tracks,
    scenes: Array.from({ length: SCENES }, (_, i) => ({ name: SECTIONS[i]?.name ?? `${i + 1}` })),
    masterVolume: 0,
    returns: [],
    masterEffects: [],
    arrangement: {
      lanes,
      loop: { startTick: 0, endTick: end * BAR, on: false },
      markers: SECTIONS.map((s) => ({ tick: s.bar * BAR, name: s.name })),
      automation,
    },
  };
  const checked = checkProject(JSON.parse(JSON.stringify(project)));
  if (typeof checked === 'string') throw new Error(`the song does not validate: ${checked}`);
  assertPassages(project);
  return project;
}

/** The success-test passages are in the file as the spec writes them. */
function assertPassages(p: Project): void {
  const track = (id: string) => p.tracks.find((t) => t.id === `trk-${id}`)!;
  const pitches = (id: string, row: number, filter: (n: Note) => boolean = () => true) => track(id).slots[row]!.notes.filter(filter).map((n) => n.pitch).join(' ');
  const eq = (what: string, got: string, want: string) => { if (got !== want) throw new Error(`${what}: ${got} ≠ ${want}`); };
  eq('§7.10 in Source', pitches('piano', 0), '38 69 74 76 77 76');
  if (Math.max(...track('piano').slots[0]!.notes.map((n) => n.vel)) > 0.25) throw new Error('§7.10: the sequence is at a low velocity');
  const src = p.arrangement!.automation!.find((l) => l.param === 'pedal')!;
  if (src.points.some((x) => x.tick < at(section('CURRENT').bar) - B(0.05) && x.value !== 0)) throw new Error('§7.10: no pedal in Source');
  eq('§10.14 in Current (one line, twice)', pitches('bass', 1), [38, 33, 36, 38, 34, 41, 38, 33, 36, 40, 41, 36, 31, 36].join(' ').concat(' ', [38, 33, 36, 38, 34, 41, 38, 33, 36, 40, 41, 36, 31, 36].join(' ')));
  eq('§8.10 in Bend', pitches('cello', 2, (n) => n.tick < at(4)), '50 53 52');
  const cell = track('cello').slots[2]!.notes;
  if (Math.abs(cell[0]!.dur - S(8.05)) > 1) throw new Error('§8.10: D3 is held eight seconds');
  eq('§9.9 in Bend', pitches('clarinet', 2), '62 60 58 57');
  eq('§12.13 at bar 33', pitches('horns', 3, (n) => n.tick === at(8)), '50 57 62 65');
  if (track('horns').slots[3]!.notes.filter((n) => n.tick === at(8)).some((n) => n.dur !== S(HORN_SECONDS))) throw new Error('§12.13: the chord is held twelve seconds');
  const held = track('strings').slots[3]!.notes.filter((n) => n.tick <= at(8) && n.tick + n.dur >= at(8) + S(HORN_SECONDS)).map((n) => n.pitch).join(' ');
  eq('§12.13: behind a sustained D minor string chord', held, '50 57 62 65 69');
  const kinds = new Set(p.tracks.map((t) => t.instrument?.kind));
  if (['piano', 'bow', 'breath', 'gut', 'skin', 'brass'].some((k) => !kinds.has(k)) || kinds.size !== 6) throw new Error(`§18: the six instruments, and only them: ${[...kinds].join(',')}`);
  const drums = track('drums').slots[3]!;
  if (drums.lengthTicks !== BAR || drums.notes.length !== 3 + 2 + 4 + 14 + 2) throw new Error(`§11.19: one bar of the pattern, ${drums.notes.length} strokes`);
  const reg = p.arrangement!.lanes[PARTS.findIndex((x) => x.id === 'drums')]!.find((r) => r.slot === 3)!;
  if (reg.lengthTicks !== 32 * BAR) throw new Error('§11.19: thirty-two bars');
  if (p.arrangement!.automation!.some((l) => l.device === 'dev-drums')) throw new Error('§11.19: no automation on SKIN');
  if (p.tracks.some((t) => t.effects.length) || (p.masterEffects ?? []).length || (p.returns ?? []).length) throw new Error('§18.2: no effects');
}

if (process.argv[1]?.endsWith('compose.ts')) {
  const out = process.argv[2] ?? join('docs/instruments/river', 'where-the-river-widens.wubl.json');
  writeFileSync(out, `${JSON.stringify(compose(), null, 1)}\n`);
  console.log(`wrote ${out}`);
}
