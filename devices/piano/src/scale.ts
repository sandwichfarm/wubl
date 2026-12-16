/**
 * The piano's scale: what each of the 88 keys is made of, per model. Numbers follow published string
 * and hammer data and a reference Steinway (University of Iowa MIS recordings, measured for this module):
 * inharmonicity B ≈ 2e-4 at C2, 1e-4 at C3, 3e-4 at C4, 1e-3 at C5, 2.7e-3 at C6; a long aftersound
 * (≈ −1.5…−2 dB/s) under a faster prompt sound; hammers that stay on the string 4 ms in the bass and
 * well under 1 ms at the top; dampers on all but the top 18 keys.
 */

export const TEMPERAMENTS = ['EQUAL', 'WERCK III', 'KIRN III', 'VALLOTTI', 'MEANTONE', 'JUST'] as const;
export const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const LOWEST = 21; // A0
export const HIGHEST = 108; // C8
/** Keys from here up have no dampers (as on a grand: the top 18 strings ring on). */
export const NO_DAMPER = 91;

type Curve = readonly (readonly [number, number])[];
/** Piecewise-linear interpolation over (note, value) anchors. */
export function lerpCurve(c: Curve, n: number): number {
  if (n <= c[0]![0]) return c[0]![1];
  for (let i = 1; i < c.length; i++) {
    const [x1, y1] = c[i]!; const [x0, y0] = c[i - 1]!;
    if (n <= x1) return y0 + ((y1 - y0) * (n - x0)) / (x1 - x0);
  }
  return c[c.length - 1]![1];
}

export interface Model {
  /** log10 of B along the keyboard. */
  readonly logB: Curve;
  /** T60 (s) of a string's fundamental on its own: the aftersound. */
  readonly t60: Curve;
  /** Extra decay (dB/s) of the in-phase string motion the bridge takes energy from: the prompt sound. */
  readonly prompt: Curve;
  /** Highest note with one string, highest with two (the rest have three). */
  readonly mono: number; readonly bi: number;
  /** Strike point as a fraction of the speaking length. */
  readonly strike: Curve;
  /** Hammer contact time at a medium blow (ms). */
  readonly contact: Curve;
  /** Soundboard: resonance peaks (Hz, gain dB, Q) and a short reverberant decay (s). */
  readonly body: readonly (readonly [number, number, number])[];
  readonly boardDecay: number;
  /** Overall level trim (dB). */
  readonly trim: number;
}

export const MODEL_DATA: readonly Model[] = [
  { // CONCERT: a nine-foot concert grand.
    logB: [[21, -3.45], [33, -3.65], [36, -3.7], [48, -3.95], [60, -3.5], [72, -3.0], [84, -2.57], [96, -2.22], [108, -1.85]],
    t60: [[21, 50], [36, 50], [48, 50], [60, 50], [72, 46], [84, 30], [96, 10], [108, 3.5]],
    prompt: [[21, 7], [36, 8], [48, 11], [60, 16], [72, 13], [84, 15], [96, 26], [108, 40]],
    mono: 28, bi: 41,
    strike: [[21, 0.122], [48, 0.12], [60, 0.118], [72, 0.112], [84, 0.1], [96, 0.082], [108, 0.06]],
    contact: [[21, 1.9], [36, 1.65], [48, 1.55], [60, 1.6], [72, 1.3], [84, 1.0], [96, 0.7], [108, 0.45]],
    body: [[90, 3, 1.2], [210, 2, 1.5], [480, 1.5, 1.8], [1400, -2, 1], [3200, 1.5, 1.2]],
    boardDecay: 0.45, trim: 0,
  },
  { // GRAND: a six-foot salon grand, shorter bass strings (higher B), a little less sustain.
    logB: [[21, -3.0], [33, -3.35], [36, -3.42], [48, -3.75], [60, -3.42], [72, -2.95], [84, -2.52], [96, -2.18], [108, -1.82]],
    t60: [[21, 38], [36, 40], [48, 40], [60, 40], [72, 37], [84, 25], [96, 8.5], [108, 3]],
    prompt: [[21, 9], [36, 10], [48, 12], [60, 17], [72, 14], [84, 16], [96, 27], [108, 41]],
    mono: 26, bi: 40,
    strike: [[21, 0.125], [48, 0.122], [60, 0.118], [72, 0.11], [84, 0.098], [96, 0.08], [108, 0.06]],
    contact: [[21, 1.85], [36, 1.6], [48, 1.5], [60, 1.55], [72, 1.27], [84, 0.98], [96, 0.7], [108, 0.45]],
    body: [[110, 2.5, 1.3], [260, 2.5, 1.4], [560, 1.5, 1.6], [1600, -2.5, 1], [3400, 1, 1.2]],
    boardDecay: 0.38, trim: 0.5,
  },
  { // UPRIGHT: short, stiff bass strings, a boxy cabinet, a quicker decay.
    logB: [[21, -2.6], [33, -2.95], [36, -3.05], [48, -3.4], [60, -3.3], [72, -2.9], [84, -2.48], [96, -2.15], [108, -1.78]],
    t60: [[21, 24], [36, 27], [48, 28], [60, 28], [72, 26], [84, 18], [96, 6.5], [108, 2.5]],
    prompt: [[21, 11], [36, 12], [48, 14], [60, 18], [72, 16], [84, 18], [96, 29], [108, 42]],
    mono: 24, bi: 38,
    strike: [[21, 0.13], [48, 0.125], [60, 0.12], [72, 0.112], [84, 0.1], [96, 0.082], [108, 0.062]],
    contact: [[21, 1.8], [36, 1.55], [48, 1.45], [60, 1.5], [72, 1.25], [84, 0.95], [96, 0.7], [108, 0.45]],
    body: [[140, 3, 1.4], [330, 4, 1.6], [720, 2, 1.8], [1900, -3, 1], [3800, -1.5, 1.2]],
    boardDecay: 0.3, trim: 1.5,
  },
];

/** Cents from equal temperament for C..B, tempered on C. */
const TEMPER: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, -9.8, -7.8, -5.9, -9.8, -2.0, -11.7, -3.9, -7.8, -11.7, -3.9, -7.8], // Werckmeister III
  [0, -9.8, -6.8, -5.9, -13.7, -2.0, -9.8, -3.4, -7.8, -10.3, -3.9, -11.7], // Kirnberger III
  [0, -5.9, -3.9, -2.0, -7.8, 2.0, -7.8, -2.0, -3.9, -5.9, 0, -9.8], // Vallotti
  [0, -24.0, -6.8, 10.3, -13.7, 3.4, -20.5, -3.4, -27.4, -10.3, 6.8, -17.1], // quarter-comma meantone
  [0, 11.7, 3.9, 15.6, -13.7, -2.0, -9.8, 2.0, 13.7, -15.6, 17.6, -11.7], // 5-limit just, major on the root
];

/** Cents from equal temperament for MIDI note n, A kept where TUNE puts it. */
export function temperCents(t: number, root: number, n: number): number {
  const tab = TEMPER[t] ?? TEMPER[0]!;
  const at = (pc: number) => tab[(((pc - root) % 12) + 12) % 12]!;
  return at(n % 12) - at(9);
}

/** A key's own small differences (−1…1), fixed per key: no two strings on a real piano are alike. */
export function keyHash(n: number, salt: number): number {
  let h = (n * 374761393 + salt * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 2147483648 - 1;
}

export interface KeyData {
  readonly f1: number;
  readonly B: number;
  readonly strings: number;
  readonly t60: number;
  readonly prompt: number;
  readonly strike: number;
  readonly contact: number;
}

/** SIZE 0…1 → the two neighbouring instruments and the weight between them: upright, grand, concert grand. */
function neighbours(size: number): [Model, Model, number] {
  const s = Math.min(1, Math.max(0, size)) * 2;
  const [UP, GR, CO] = [MODEL_DATA[2]!, MODEL_DATA[1]!, MODEL_DATA[0]!];
  return s <= 1 ? [UP, GR, s] : [GR, CO, s - 1];
}

/** Soundboard peaks and decay for a SIZE, blended peak by peak. */
export function bodyAt(size: number): { peaks: [number, number, number][]; decay: number; trim: number } {
  const [a, b, w] = neighbours(size);
  const mix = (x: number, y: number) => x + (y - x) * w;
  return {
    peaks: a.body.map((p, i) => [Math.exp(mix(Math.log(p[0]), Math.log(b.body[i]![0]))), mix(p[1], b.body[i]![1]), mix(p[2], b.body[i]![2])]),
    decay: mix(a.boardDecay, b.boardDecay),
    trim: mix(a.trim, b.trim),
  };
}

/**
 * Every key's tuning and physics for an instrument SIZE (0 upright … 0.5 grand … 1 concert grand).
 * `stretch` scales octave stretching: 1 = octaves tuned beatless the way a tuner does it (2:1 above A3,
 * 4:2 and 6:3 in the bass), 0 = theoretical equal temperament. `stiff` scales B.
 */
export function buildScale(size: number, a4: number, stretch: number, temper: number, root: number, stiff = 1): KeyData[] {
  const [ma, mb, w] = neighbours(size);
  const at = (f: (m: Model) => Curve, n: number) => lerpCurve(f(ma), n) + (lerpCurve(f(mb), n) - lerpCurve(f(ma), n)) * w;
  const B = (n: number) => Math.max(1e-7, stiff) * Math.pow(10, at((m) => m.logB, n));
  const mono = Math.round(ma.mono + (mb.mono - ma.mono) * w);
  const bi = Math.round(ma.bi + (mb.bi - ma.bi) * w);
  const cents = new Float64Array(128);
  // Octave by octave out from the A3–A4 temperament octave.
  const oct = (lo: number, k: number): number => {
    const hi = lo + 12;
    const r = Math.sqrt((1 + 4 * k * k * B(lo)) / (1 + B(lo))) / Math.sqrt((1 + k * k * B(hi)) / (1 + B(hi)));
    return 1200 * Math.log2(r);
  };
  for (let n = 57; n < 128; n++) cents[n] = n <= 69 ? 0 : cents[n - 12]! + stretch * oct(n - 12, 1);
  for (let n = 56; n >= 0; n--) cents[n] = cents[n + 12]! - stretch * oct(n, n < 45 ? 3 : 2);
  const keys: KeyData[] = [];
  for (let n = 0; n < 128; n++) {
    const c = cents[n]! + temperCents(temper, root, n);
    const nn = Math.min(HIGHEST + 6, Math.max(LOWEST - 6, n));
    keys.push({
      f1: a4 * Math.pow(2, (n - 69) / 12 + c / 1200),
      B: B(nn),
      strings: n <= mono ? 1 : n <= bi ? 2 : 3,
      t60: at((m) => m.t60, nn),
      prompt: at((m) => m.prompt, nn),
      strike: at((m) => m.strike, nn),
      contact: at((m) => m.contact, nn),
    });
  }
  return keys;
}
