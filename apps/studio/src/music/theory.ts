/**
 * Music theory for the notation tools: note names, keys and scales, chord
 * symbols, roman numerals, and voicing with smooth voice leading. Pure and
 * deterministic; everything ends up as plain MIDI pitches.
 */

/** A mistake in a pattern, chord, key or transform spec. The message says what was wrong and what is allowed. */
export class PatternError extends Error {
  override name = 'PatternError';
}

const LETTERS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const mod12 = (n: number): number => ((n % 12) + 12) % 12;

/** Semitone offset of an accidental string (`#`, `b`, `♯`, `♭`, `x`, repeated). */
function accidental(s: string): number {
  let n = 0;
  for (const c of s) n += c === '#' || c === '♯' ? 1 : c === 'x' ? 2 : -1;
  return n;
}

/** Reads a pitch class like `F#` or `Bb` at the start of `s`. Single accidental only, so `Bbm7b5` reads as Bb + `m7b5`. */
function readPitchClass(s: string): { pc: number; name: string; rest: string } | null {
  const m = /^([A-Ga-g])([#b♯♭]?)/.exec(s);
  if (!m) return null;
  const letter = m[1]!.toUpperCase();
  return { pc: mod12(LETTERS[letter]! + accidental(m[2]!)), name: letter + (m[2] ?? ''), rest: s.slice(m[0].length) };
}

/** MIDI number of a note name: `C4` = 60, `C#4` = 61, `Bb3` = 58, `C-1` = 0. */
export function noteNumber(name: string): number {
  const m = /^\s*([A-Ga-g])([#b♯♭x]*)(-?\d+)\s*$/.exec(name);
  if (!m) throw new PatternError(`"${name}" is not a note name. Write a letter A–G, an optional # or b, and an octave, like C4 (= 60), F#3 or Bb2.`);
  const n = (Number(m[3]) + 1) * 12 + LETTERS[m[1]!.toUpperCase()]! + accidental(m[2]!);
  if (n < 0 || n > 127) throw new PatternError(`${name} is MIDI ${n}, outside 0–127 (C-1 to G9).`);
  return n;
}

/** Note name of a MIDI number, with sharps: 61 → `C#4`. */
export function noteName(midi: number): string {
  const n = Math.round(midi);
  return `${SHARP_NAMES[mod12(n)]}${Math.floor(n / 12) - 1}`;
}

/* ───────────────────────────── keys and scales ───────────────────────────── */

export const SCALES: Readonly<Record<string, readonly number[]>> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  melodic_minor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  major_pentatonic: [0, 2, 4, 7, 9],
  minor_pentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

const MODE_ALIASES: Readonly<Record<string, string>> = {
  '': 'major', maj: 'major', major: 'major', ionian: 'major', m: 'minor', min: 'minor', minor: 'minor', aeolian: 'minor',
  natural_minor: 'minor', harmonic: 'harmonic_minor', harmonic_minor: 'harmonic_minor', m_harmonic: 'harmonic_minor',
  melodic: 'melodic_minor', melodic_minor: 'melodic_minor', dorian: 'dorian', phrygian: 'phrygian', lydian: 'lydian',
  mixolydian: 'mixolydian', locrian: 'locrian', pentatonic: 'major_pentatonic', major_pentatonic: 'major_pentatonic',
  maj_pentatonic: 'major_pentatonic', minor_pentatonic: 'minor_pentatonic', m_pentatonic: 'minor_pentatonic',
  min_pentatonic: 'minor_pentatonic', blues: 'blues', minor_blues: 'blues', chromatic: 'chromatic',
};

export interface Key {
  /** Root pitch class, 0 (C) – 11 (B). */
  readonly root: number;
  readonly mode: string;
  /** Semitones above the root, ascending, starting at 0. */
  readonly intervals: readonly number[];
}

/** A key as text (`"F# minor"`) or already parsed. */
export type KeyLike = string | Key;

/** `"F# minor"`, `"F#m"`, `"Eb major"`, `"D dorian"`, `"A minor pentatonic"`, `"C"` → root, mode and scale intervals. */
export function parseKey(key: KeyLike): Key {
  if (typeof key !== 'string') return key;
  const pc = readPitchClass(key.trim());
  if (!pc) throw new PatternError(`Key "${key}" must start with a note letter A–G, like "F# minor", "Eb major" or "D dorian".`);
  const raw = pc.rest.trim();
  // "M" alone is major, "m" alone is minor: check case before lowercasing.
  const word = raw === 'M' ? 'major' : raw.toLowerCase().replace(/[\s-]+/g, '_').replace(/^_+|_+$/g, '');
  const mode = MODE_ALIASES[word];
  if (!mode) throw new PatternError(`Unknown mode "${raw}" in key "${key}". Use one of: ${Object.keys(SCALES).join(', ')} (or "m" for minor).`);
  return { root: pc.pc, mode, intervals: SCALES[mode]! };
}

/** The key's pitch classes. */
export function scalePitchClasses(key: KeyLike): number[] {
  const k = parseKey(key);
  return k.intervals.map((i) => mod12(k.root + i));
}

/**
 * MIDI pitch of a scale degree. Degree 1 is the root in `octave` (C4 = 60, so D minor degree 1, octave 4 = D4 = 62).
 * Degrees past the scale length climb octaves (8 = root an octave up in a 7-note scale); 0 and below go down.
 * A string degree may carry accidentals: `"b3"`, `"#4"`.
 */
export function scaleDegree(key: KeyLike, degree: number | string, octave = 4): number {
  const k = parseKey(key);
  let d: number;
  let acc = 0;
  if (typeof degree === 'number') d = degree;
  else {
    const m = /^\s*([#b♯♭]*)(-?\d+)\s*$/.exec(degree);
    if (!m) throw new PatternError(`Scale degree "${degree}" must be a number with optional # or b before it, like 3, b3 or #4.`);
    acc = accidental(m[1]!);
    d = Number(m[2]);
  }
  if (!Number.isInteger(d)) throw new PatternError(`Scale degree must be a whole number; got ${degree}.`);
  const n = k.intervals.length;
  const idx = d - 1;
  const oct = Math.floor(idx / n);
  const i = idx - oct * n;
  return (octave + 1) * 12 + k.root + k.intervals[i]! + 12 * oct + acc;
}

/** Moves `pitch` into the key: `nearest` (ties go down), `up` or `down`. */
export function snapToKey(pitch: number, key: KeyLike, mode: 'nearest' | 'up' | 'down' = 'nearest'): number {
  const pcs = new Set(scalePitchClasses(key));
  if (pcs.has(mod12(pitch))) return pitch;
  for (let d = 1; d < 12; d++) {
    if (mode !== 'up' && pcs.has(mod12(pitch - d))) return pitch - d;
    if (mode !== 'down' && pcs.has(mod12(pitch + d))) return pitch + d;
  }
  return pitch;
}

/** Moves `pitch` `steps` scale steps along the key (snapping down into the key first if it is outside). */
export function stepInKey(pitch: number, key: KeyLike, steps: number): number {
  const pcs = new Set(scalePitchClasses(key));
  let p = snapToKey(pitch, key, 'down');
  const dir = Math.sign(steps);
  for (let s = 0; s < Math.abs(steps); s++) {
    do p += dir; while (!pcs.has(mod12(p)));
  }
  return p;
}

/* ───────────────────────────── chords ───────────────────────────── */

export interface Chord {
  /** Root pitch class 0–11. */
  readonly root: number;
  /** Semitones above the root, ascending, starting at 0 (9ths and up are above 12). */
  readonly intervals: readonly number[];
  /** Slash bass pitch class (`C/E` → 4). */
  readonly bass?: number;
  readonly symbol: string;
}

/** The pieces of a chord before it becomes intervals. */
interface Parts {
  third: number | null;
  fifth: number | null;
  seventh: number | null;
  /** Highest stacked extension: 7, 9, 11 or 13 (0 = triad). */
  ext: number;
  /** Interval for each stacked tone when a key supplies them (roman numerals); else the defaults. */
  ninth: number;
  eleventh: number;
  thirteenth: number;
  /** Major-third chord: an unaltered 11th is left out of 13 chords and replaces the third in 11 chords. */
  adds: number[];
  alts: Set<string>;
  sus: number | null;
  no3: boolean;
  no5: boolean;
}

const newParts = (): Parts => ({ third: 4, fifth: 7, seventh: null, ext: 0, ninth: 14, eleventh: 17, thirteenth: 21, adds: [], alts: new Set(), sus: null, no3: false, no5: false });

const CHORD_HELP = 'Examples: C, Cm, C7, Cmaj7, Cm7, Cdim, Cdim7, Cm7b5 (or Cø), Caug, Csus2, Csus4, C6, Cm6, C6/9, Cadd9, C9, Cm9, Cmaj9, C11, C13, C7b9, C7#9, Cmaj7#11, C7alt, C5, C/E.';

/** Reads modifiers after the quality and number: add9, sus4, b5, #9, no3, (…) and so on. */
function readModifiers(rest: string, p: Parts, symbol: string): void {
  let s = rest.replace(/[()\s,]/g, '');
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(s);
    if (m) s = s.slice(m[0].length);
    return m;
  };
  while (s.length) {
    let m: RegExpExecArray | null;
    if ((m = take(/^add(2|4|6|9|11|13|b9|#9|#11|b13)/))) {
      const v = { '2': 2, '4': 5, '6': 9, '9': 14, '11': 17, '13': 21, b9: 13, '#9': 15, '#11': 18, b13: 20 }[m[1]!]!;
      p.adds.push(v);
    } else if ((m = take(/^sus(2|4)?/))) p.sus = m[1] === '2' ? 2 : 5;
    else if ((m = take(/^no(3|5)/))) m[1] === '3' ? (p.no3 = true) : (p.no5 = true);
    else if ((m = take(/^alt/))) {
      if (p.seventh === null) p.seventh = 10;
      p.no5 = true;
      p.alts.add('b9').add('#9').add('b13');
    } else if ((m = take(/^([b#♭♯+-])(5|9|11|13)/))) {
      const flat = m[1] === 'b' || m[1] === '♭' || m[1] === '-';
      p.alts.add((flat ? 'b' : '#') + m[2]);
      if (p.seventh === null && m[2] !== '5') p.seventh = 10;
    } else if ((m = take(/^(maj|M|Δ)7/))) p.seventh = 11;
    else if ((m = take(/^(9|11|13)/))) {
      // A bare extension after the main number, as in C7(9) or C7/13.
      const e = Number(m[1]);
      p.ext = Math.max(p.ext, e);
      if (p.seventh === null) p.seventh = 10;
    } else if ((m = take(/^\//))) continue;
    else throw new PatternError(`Can't read chord "${symbol}": didn't understand "${s}". ${CHORD_HELP}`);
  }
}

/** Intervals from parts. */
function buildIntervals(p: Parts): number[] {
  const out = new Set<number>([0]);
  const alt = p.alts;
  let third = p.no3 ? null : p.sus ?? p.third;
  // C11 (major third, natural 11): the 11th replaces the third, as most players voice it.
  if (p.ext === 11 && p.third === 4 && p.sus === null && !alt.has('#11') && p.eleventh === 17) third = null;
  if (third !== null) out.add(third);
  let fifth = p.no5 ? null : p.fifth;
  if (alt.has('b5')) fifth = 6;
  if (alt.has('#5')) fifth = 8;
  if (fifth !== null) out.add(fifth);
  if (p.seventh !== null) out.add(p.seventh);
  const ninth = alt.has('b9') || alt.has('#9') ? null : p.ninth;
  if (p.ext >= 9 && ninth !== null) out.add(ninth);
  if (alt.has('b9')) out.add(13);
  if (alt.has('#9')) out.add(15);
  const minorish = p.third === 3 || p.sus !== null;
  if (p.ext === 11 && !alt.has('#11')) out.add(p.eleventh);
  if (p.ext === 13 && minorish && !alt.has('#11')) out.add(p.eleventh);
  if (alt.has('#11')) out.add(18);
  if (p.ext === 13 && !alt.has('b13')) out.add(p.thirteenth);
  if (alt.has('b13')) out.add(20);
  for (const a of p.adds) out.add(a);
  return [...out].sort((a, b) => a - b);
}

/**
 * Reads a chord symbol: root, quality, extensions, alterations and slash bass.
 * `F#m9`, `Dmaj7`, `Aadd9`, `E6`, `C7b9`, `Gsus4`, `Bbm7b5`, `Cdim7`, `Caug`, `C/E`, `C5`, `Cmaj9#11`, `C13`, `C6/9`, `CmMaj7`, `C7alt`.
 */
export function parseChord(symbol: string): Chord {
  const sym = symbol.trim();
  const head = readPitchClass(sym);
  if (!head || !/^[A-G]/.test(sym)) throw new PatternError(`Chord "${symbol}" must start with a capital root letter A–G. ${CHORD_HELP}`);
  let rest = head.rest;
  let bass: number | undefined;
  const slash = /\/([A-G][#b♯♭]?)$/.exec(rest);
  if (slash) {
    bass = readPitchClass(slash[1]!)!.pc;
    rest = rest.slice(0, slash.index);
  }
  const p = newParts();
  let maj = false;
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(rest);
    if (m) rest = rest.slice(m[0].length);
    return m;
  };
  // Quality.
  if (take(/^(maj|Maj|MAJ|M|Δ|\^)(?=$|[0-9#b♯♭(/]|add|sus)/)) maj = true;
  else if (take(/^(min|mi|m|-)/)) {
    p.third = 3;
    if (take(/^\(?(maj|Maj|M|Δ)(?=[0-9])/)) maj = true;
  } else if (take(/^(dim|°|o)/)) {
    p.third = 3;
    p.fifth = 6;
    if (take(/^7/)) p.seventh = 9;
  } else if (take(/^(ø|Ø)7?/)) {
    p.third = 3;
    p.fifth = 6;
    p.seventh = 10;
  } else if (take(/^(aug|\+)/)) p.fifth = 8;
  // Number.
  if (take(/^(6\/9|69)/)) p.adds.push(9, 14);
  else if (take(/^6/)) p.adds.push(9);
  else if (take(/^5/)) {
    if (maj || p.third === 3) throw new PatternError(`Can't read chord "${symbol}": a 5 (power chord) has no third, so it takes no quality. Write ${head.name}5.`);
    p.no3 = true;
  } else {
    const m = take(/^(7|9|11|13)/);
    if (m) {
      p.ext = Number(m[1]) === 7 ? 0 : Number(m[1]);
      if (p.seventh === null) p.seventh = maj ? 11 : 10;
    } else if (maj && p.third === 3) throw new PatternError(`Can't read chord "${symbol}": minor-major needs a number, like ${head.name}mMaj7.`);
  }
  readModifiers(rest, p, symbol);
  return { root: head.pc, intervals: buildIntervals(p), ...(bass !== undefined ? { bass } : {}), symbol: sym };
}

/* ───────────────────────────── roman numerals ───────────────────────────── */

const NUMERALS = ['VII', 'III', 'VI', 'IV', 'II', 'V', 'I'] as const;
const NUMERAL_DEGREE: Readonly<Record<string, number>> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7 };

/**
 * A roman-numeral chord in a key. Degrees come from the key's own scale (VI in F# minor is D; bVII in C major is Bb).
 * Case sets the third (ii minor, V major); `°` diminished, `ø` half-diminished, `+` augmented.
 * A plain 7/9/11/13 on a diatonic numeral stacks the key's own tones (I7 in C is Cmaj7, V7 is G7, ii7 is Dm7);
 * write `maj7` to force a major seventh. On a chromatic numeral (bVII7) a plain 7 is a minor seventh.
 * `V7/V` (secondary) reads the part before the slash in the key of the numeral after it.
 */
export function romanChord(numeral: string, key: KeyLike): Chord {
  const k = parseKey(key);
  const sym = numeral.trim();
  const sec = /^(.+)\/([b#♭♯]?(?:VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i))$/.exec(sym);
  if (sec) {
    const target = romanChord(sec[2]!, k);
    const minorTarget = target.intervals.includes(3) && !target.intervals.includes(4);
    const inner = romanChord(sec[1]!, { root: target.root, mode: minorTarget ? 'minor' : 'major', intervals: minorTarget ? SCALES.minor! : SCALES.major! });
    return { ...inner, symbol: sym };
  }
  const m = /^([b#♭♯]*)(VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i)(.*)$/.exec(sym);
  if (!m) throw new PatternError(`Roman numeral "${numeral}" must be I–VII (major) or i–vii (minor), optionally with b/# before it and a suffix like 7, maj7, 9, °, ø, +: e.g. ii7, V7, bVII, iv, vii°7.`);
  const word = m[2]!;
  const upper = word === word.toUpperCase();
  const degree = NUMERAL_DEGREE[word.toUpperCase()]!;
  const acc = accidental(m[1]!);
  const n = k.intervals.length;
  if (n !== 7) throw new PatternError(`Roman numerals need a seven-note key (major, minor, dorian, …); "${k.mode}" has ${n} notes.`);
  const rootSemis = k.intervals[degree - 1]! + acc;
  const root = mod12(k.root + rootSemis);
  // Scale tone `steps` above the numeral's degree, in semitones above its root.
  const above = (steps: number): number => {
    const idx = degree - 1 + steps;
    return k.intervals[idx % n]! + 12 * Math.floor(idx / n) - k.intervals[degree - 1]!;
  };
  const p = newParts();
  p.third = upper ? 4 : 3;
  let rest = m[3]!;
  const take = (re: RegExp): RegExpExecArray | null => {
    const r = re.exec(rest);
    if (r) rest = rest.slice(r[0].length);
    return r;
  };
  let dimSeventh = 10;
  if (take(/^(°|o|dim)/)) {
    p.third = 3;
    p.fifth = 6;
    dimSeventh = 9;
  } else if (take(/^(ø|Ø)/)) {
    p.third = 3;
    p.fifth = 6;
  } else if (take(/^(\+|aug)/)) p.fifth = 8;
  const diminished = p.fifth === 6;
  const diatonic = acc === 0;
  let explicitMaj = false;
  if (take(/^(maj|M|Δ)(?=7|9|11|13)/)) explicitMaj = true;
  if (take(/^(6\/9|69)/)) p.adds.push(9, 14);
  else if (take(/^6/)) p.adds.push(9);
  else {
    const num = take(/^(7|9|11|13)/);
    if (num) {
      p.ext = Number(num[1]) === 7 ? 0 : Number(num[1]);
      if (explicitMaj) p.seventh = 11;
      else if (diminished) p.seventh = dimSeventh;
      else if (diatonic) p.seventh = mod12(above(6));
      else p.seventh = 10;
      if (diatonic) {
        p.ninth = mod12(above(8)) + 12;
        p.eleventh = mod12(above(10)) + 12;
        p.thirteenth = mod12(above(12)) + 12;
      }
    } else if (explicitMaj) p.seventh = 11;
    // An ø with no number is still a half-diminished seventh chord.
    if (!num && /^(ø|Ø)/.test(m[3]!)) p.seventh = 10;
  }
  readModifiers(rest, p, sym);
  return { root, intervals: buildIntervals(p), symbol: sym };
}

/* ───────────────────────────── voicing ───────────────────────────── */

export type Voicing = 'close' | 'open' | 'drop2' | 'spread';

export interface VoiceOptions {
  /** Lowest and highest MIDI pitch allowed (inclusive). Default [48, 76]. */
  readonly register?: readonly [number, number];
  readonly voicing?: Voicing;
  /** The previous chord's pitches: choose the placement that moves least from them. */
  readonly prev?: readonly number[];
  /** Add the root (or slash bass) in the bottom octave of the register, below the chord. */
  readonly bass?: boolean;
}

/** Stacks pitch classes upward from `start`, each strictly above the last. */
function stack(pcs: readonly number[], start: number): number[] {
  const out: number[] = [];
  let last = start - 1;
  for (const pc of pcs) {
    let p = last + 1 + mod12(pc - (last + 1));
    out.push(p);
    last = p;
  }
  return out;
}

function shape(close: number[], voicing: Voicing): number[] {
  const c = [...close].sort((a, b) => a - b);
  if (c.length < 3) return c;
  if (voicing === 'drop2') {
    const i = c.length - 2;
    c[i] = c[i]! - 12;
  } else if (voicing === 'open') {
    for (let i = 1; i < c.length; i += 2) c[i] = c[i]! + 12;
  } else if (voicing === 'spread') {
    for (let i = 1; i < c.length; i++) c[i] = c[i]! + 12;
  }
  return c.sort((a, b) => a - b);
}

/** Total movement between two chords: each note to its nearest note in the other. */
export function movement(a: readonly number[], b: readonly number[]): number {
  if (!a.length || !b.length) return 0;
  const near = (p: number, set: readonly number[]) => Math.min(...set.map((q) => Math.abs(p - q)));
  return a.reduce((s, p) => s + near(p, b), 0) + b.reduce((s, p) => s + near(p, a), 0);
}

/**
 * Every placement of a pitch-class order (all rotations of `order`, shaped by `voicing`, at every octave)
 * that fits the register. Rotation 0 comes first.
 */
function placements(order: readonly number[], voicing: Voicing, lo: number, hi: number): number[][] {
  const out: number[][] = [];
  for (let r = 0; r < order.length; r++) {
    const rot = [...order.slice(r), ...order.slice(0, r)];
    const base = shape(stack(rot, 0), voicing);
    for (let o = -12; o <= 12; o++) {
      const ps = base.map((p) => p + o * 12);
      if (ps[0]! >= lo && ps[ps.length - 1]! <= hi) out.push(ps);
    }
  }
  return out;
}

/**
 * Places pitch classes (in stacking order, duplicates allowed) inside a register, moving least from `prev`
 * when given, else in root position nearest the register's middle. If no full placement fits (register too
 * narrow), each pitch class goes to its own nearest octave and any that can't fit are dropped.
 */
export function placePitchClasses(order: readonly number[], register: readonly [number, number], voicing: Voicing = 'close', prev?: readonly number[], prefer?: (ps: number[]) => boolean): number[] {
  const [lo, hi] = register;
  if (!(lo <= hi)) throw new PatternError(`register must be [low, high] with low ≤ high; got [${lo}, ${hi}].`);
  let cands = placements(order, voicing, lo, hi);
  if (!cands.length && voicing !== 'close') cands = placements(order, 'close', lo, hi);
  if (!cands.length) {
    const mid = (lo + hi) / 2;
    const ps = new Set<number>();
    for (const pc of order) {
      let best: number | null = null;
      for (let p = lo; p <= hi; p++) if (mod12(p) === mod12(pc) && !ps.has(p) && (best === null || Math.abs(p - mid) < Math.abs(best - mid))) best = p;
      if (best !== null) ps.add(best);
    }
    return [...ps].sort((a, b) => a - b);
  }
  if (prefer) {
    const pref = cands.filter(prefer);
    if (pref.length) cands = pref;
  }
  const mid = (lo + hi) / 2;
  const centre = (ps: number[]) => Math.abs(ps.reduce((s, p) => s + p, 0) / ps.length - mid);
  if (!prev || !prev.length) {
    // Root position (rotation 0) placements come first; take the most central of those.
    const rootPos = cands.filter((c) => mod12(c[0]!) === mod12(order[0]!));
    const pool = rootPos.length ? rootPos : cands;
    return pool.reduce((a, b) => (centre(b) < centre(a) ? b : a));
  }
  let best = cands[0]!;
  let bestCost = Infinity;
  for (const c of cands) {
    const cost = movement(c, prev) + centre(c) * 0.01;
    if (cost < bestCost) {
      best = c;
      bestCost = cost;
    }
  }
  return best;
}

/**
 * MIDI pitches for a chord inside a register. With `prev`, picks the inversion and octave that move least
 * from it (smooth voice leading); without, root position near the register's middle (a slash chord puts its
 * bass lowest when it can). `bass: true` adds the root or slash bass in the register's bottom octave.
 */
export function voice(chord: Chord, opts: VoiceOptions = {}): number[] {
  const register = opts.register ?? [48, 76];
  const voicing = opts.voicing ?? 'close';
  let [lo, hi] = register;
  const order = chord.intervals.map((i) => mod12(chord.root + i));
  const bassPc = chord.bass ?? chord.root;
  let bassNote: number | null = null;
  if (opts.bass) {
    // Bass in the bottom octave; the chord above it when there's room for an octave of chord.
    for (let p = lo; p < lo + 12 && p <= hi; p++) if (mod12(p) === bassPc) bassNote = p;
    if (bassNote !== null && hi - (lo + 12) >= 11) lo = lo + 12;
    else if (bassNote !== null) lo = bassNote + 1;
  }
  const slashOrder = chord.bass !== undefined && !order.includes(chord.bass) ? [chord.bass, ...order] : order;
  const preferBass = chord.bass !== undefined && !opts.bass ? (ps: number[]) => mod12(ps[0]!) === chord.bass : undefined;
  // With a bass line, compare against the previous chord's upper voices only.
  const prev = opts.bass && opts.prev && opts.prev.length > order.length ? [...opts.prev].sort((a, b) => a - b).slice(1) : opts.prev;
  const upper = placePitchClasses(opts.bass ? order : slashOrder, [lo, hi], voicing, prev, preferBass);
  return bassNote !== null ? [bassNote, ...upper.filter((p) => p !== bassNote)] : upper;
}

/** Parses a chord symbol or, given a key, a roman numeral (`ii7`, `bVII`, `V7/V`). */
export function chordOf(text: string, key?: KeyLike): Chord {
  if (key !== undefined && !/^\s*[A-G]/.test(text)) return romanChord(text, key);
  return parseChord(text);
}

export const PITCH_CLASS_NAMES = SHARP_NAMES;
export { mod12 };
