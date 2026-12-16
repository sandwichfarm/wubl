/**
 * The instruments GUT builds (LI-001 §10.1, §10.13): one table of construction and how each is played.
 * They share the string physics; what differs is data: tuning and scale, string stiffness, the material,
 * the body (or none), the pickups, the plucking point and the hand.
 *
 * Figures are typical published values: double bass air resonance near 60 Hz and wood modes from about
 * 100 Hz (Askenfelt; Fletcher & Rossing ch. 10), classical guitar A0 ≈ 95–100 Hz and T(1,1) ≈ 190–210 Hz,
 * dreadnought A0 ≈ 100 Hz and T(1,1) ≈ 180 Hz, a small parlour body higher (Fletcher & Rossing §9.3;
 * Richardson); scale lengths are the instruments' own (34", 30", 650 mm, 610 mm…); inharmonicity of wound
 * bass strings around 1e-4 and plain nylon below 3e-5 (Fletcher & Rossing §2.18; Järveläinen).
 */

export type Family = 'upright' | 'electric' | 'acoustic-bass' | 'guitar';
export type Material = 'GUT' | 'NYLON' | 'FLAT' | 'ROUND' | 'STEEL' | 'SILK' | 'SYNTH';
export type Pickup = 'NONE' | 'PIEZO' | 'SINGLE' | 'SPLIT' | 'DUAL';
export type Technique = 'FINGER' | 'THUMB' | 'PICK' | 'NAIL' | 'PIZZ' | 'SLAP' | 'POP' | 'PALM' | 'HARM';

/** [Hz, T60 s, gain] */
export type BodyModeSpec = readonly [number, number, number];

export interface Model {
  /** The factory name (§10.13). */
  readonly title: string;
  /** Short label for the MODEL encoder. */
  readonly name: string;
  readonly note: string;
  readonly family: Family;
  /** Open strings, MIDI, lowest first. */
  readonly open: readonly number[];
  /** Highest playable semitone above an open string. */
  readonly frets: number;
  readonly fretted: boolean;
  /** Scale length, m. */
  readonly scale: number;
  /** Inharmonicity B of each open string (a fretted note's B grows as the length shrinks, ∝ 1/L²). */
  readonly B: readonly number[];
  /** Wound strings (they squeak and zip under a moving finger). */
  readonly wound: readonly boolean[];
  /** T60 of the lowest open string's fundamental with its own material, s. */
  readonly t60: number;
  readonly material: Material;
  /** Nominal string age 0 new … 1 dead. */
  readonly strage: number;
  /** String tension 0 slack … 1 tight: slack strings glide in pitch more and buzz sooner. */
  readonly tension: number;
  /** String height over the board 0 low (buzzy) … 1 high. */
  readonly action: number;
  readonly pickup: Pickup;
  /** Pickup position, fraction of the scale from the bridge (the neck pickup of a pair). */
  readonly pupos: number;
  /** Capture balance, 0 acoustic … 1 pickup. */
  readonly blend: number;
  /** Tone control, 0 closed … 1 open. */
  readonly tone: number;
  /** Plucking point, fraction of the open string from the bridge. */
  readonly pluck: number;
  readonly technique: Technique;
  /** How the hand plucks: alternating fingers (bass), or thumb on the bass strings and i m a above (guitar). */
  readonly hand: 'alt' | 'pima';
  /** Frets the fretting hand covers without shifting. */
  readonly span: number;
  /** A foam or felt mute under the strings, 0–1. */
  readonly damping: number;
  /** How readily overlapping notes become hammer-ons, pull-offs and slides (model inclination, 0–1). */
  readonly legato: number;
  /** Mechanical sound scale (finger, fret, contact). */
  readonly mech: number;
  readonly body: {
    readonly modes: readonly BodyModeSpec[];
    /** Index of the air (cavity) mode in `modes`, or -1. */
    readonly air: number;
    /** How strongly the bridge drives it, and how much it drains the strings. */
    readonly coupling: number;
    /** Level of the body in the microphones. */
    readonly level: number;
    readonly diffuse: { readonly ms: number; readonly t60: number; readonly level: number };
    /** Instrument length for the microphones, m. */
    readonly size: number;
  };
  /** Output trim, dB. */
  readonly level: number;
}

const BASS4 = [28, 33, 38, 43] as const; // E1 A1 D2 G2
const GUITAR = [40, 45, 50, 55, 59, 64] as const; // E2 A2 D3 G3 B3 E4

const UPRIGHT_BODY = {
  modes: [[60, 0.32, 1], [98, 0.28, 0.75], [118, 0.24, 0.7], [146, 0.2, 0.55], [182, 0.18, 0.5], [236, 0.15, 0.42], [300, 0.12, 0.34], [418, 0.09, 0.28], [560, 0.07, 0.2], [790, 0.05, 0.14], [1100, 0.04, 0.1], [1550, 0.03, 0.07]] as BodyModeSpec[],
  air: 0, coupling: 1, level: 1, diffuse: { ms: 14, t60: 0.22, level: 0.32 }, size: 1.8,
};
const SOLID_BODY = {
  modes: [[112, 0.45, 0.3], [188, 0.35, 0.22], [292, 0.25, 0.14], [430, 0.18, 0.08]] as BodyModeSpec[],
  air: -1, coupling: 0.25, level: 0.12, diffuse: { ms: 4, t60: 0.05, level: 0.05 }, size: 1.15,
};

export const MODELS: readonly Model[] = [
  {
    title: 'OLD UPRIGHT', name: 'UPRIGHT', note: 'Deep, woody, expressive, slightly uneven: gut strings on an old carved bass.',
    family: 'upright', open: BASS4, frets: 26, fretted: false, scale: 1.06,
    B: [2.2e-5, 2.6e-5, 3.1e-5, 3.8e-5], wound: [true, true, false, false], t60: 2.4, material: 'GUT', strage: 0.35, tension: 0.5, action: 0.9,
    pickup: 'PIEZO', pupos: 0, blend: 0, tone: 0.55, pluck: 0.3, technique: 'PIZZ', hand: 'alt', span: 2, damping: 0, legato: 0.6, mech: 1.15,
    body: UPRIGHT_BODY, level: 6.4,
  },
  {
    title: 'CHAMBER BASS', name: 'CHAMBER', note: 'Controlled orchestral pizzicato: synthetic-core strings, a big even body, heard from the desk.',
    family: 'upright', open: BASS4, frets: 26, fretted: false, scale: 1.06,
    B: [4.5e-5, 5.5e-5, 6.5e-5, 8e-5], wound: [true, true, true, true], t60: 3.2, material: 'SYNTH', strage: 0.15, tension: 0.7, action: 0.8,
    pickup: 'PIEZO', pupos: 0, blend: 0, tone: 0.6, pluck: 0.34, technique: 'PIZZ', hand: 'alt', span: 2, damping: 0, legato: 0.4, mech: 0.6,
    body: { ...UPRIGHT_BODY, modes: UPRIGHT_BODY.modes.map(([f, t, g]) => [f * 0.95, t * 1.15, g] as BodyModeSpec), diffuse: { ms: 18, t60: 0.3, level: 0.38 }, size: 1.9 }, level: 10.4,
  },
  {
    title: 'MIDNIGHT BASS', name: 'MIDNIGHT', note: 'Soft flatwounds on a split-coil bass, played with the fingers near the neck.',
    family: 'electric', open: BASS4, frets: 20, fretted: true, scale: 0.864,
    B: [1.6e-4, 1.35e-4, 1.15e-4, 1e-4], wound: [true, true, true, true], t60: 4.5, material: 'FLAT', strage: 0.3, tension: 0.65, action: 0.55,
    pickup: 'SPLIT', pupos: 0.19, blend: 1, tone: 0.42, pluck: 0.27, technique: 'FINGER', hand: 'alt', span: 3, damping: 0, legato: 0.45, mech: 0.8,
    body: SOLID_BODY, level: 1.5,
  },
  {
    title: 'FRETLESS OAK', name: 'FRETLESS', note: 'Singing sustain and expressive slides: roundwounds on a fretless board, two pickups.',
    family: 'electric', open: BASS4, frets: 24, fretted: false, scale: 0.864,
    B: [2e-4, 1.7e-4, 1.45e-4, 1.25e-4], wound: [true, true, true, true], t60: 6, material: 'ROUND', strage: 0.2, tension: 0.68, action: 0.45,
    pickup: 'DUAL', pupos: 0.2, blend: 1, tone: 0.62, pluck: 0.14, technique: 'FINGER', hand: 'alt', span: 3, damping: 0, legato: 0.85, mech: 0.9,
    body: SOLID_BODY, level: -2.4,
  },
  {
    title: 'SHORT SCALE', name: 'SHORT', note: 'Rounded, compact, vintage: a 30-inch scale, slack flatwounds, one pickup near the neck.',
    family: 'electric', open: BASS4, frets: 19, fretted: true, scale: 0.762,
    B: [2.2e-4, 1.85e-4, 1.55e-4, 1.3e-4], wound: [true, true, true, true], t60: 3.6, material: 'FLAT', strage: 0.4, tension: 0.42, action: 0.5,
    pickup: 'SINGLE', pupos: 0.24, blend: 1, tone: 0.48, pluck: 0.25, technique: 'FINGER', hand: 'alt', span: 4, damping: 0.05, legato: 0.45, mech: 0.9,
    body: { ...SOLID_BODY, modes: SOLID_BODY.modes.map(([f, t, g]) => [f * 1.12, t, g * 1.3] as BodyModeSpec) }, level: 3.3,
  },
  {
    title: 'STUDIO FINGER', name: 'STUDIO', note: 'A balanced electric bass with clear articulation: new roundwounds, both pickups up.',
    family: 'electric', open: BASS4, frets: 21, fretted: true, scale: 0.864,
    B: [2e-4, 1.7e-4, 1.45e-4, 1.25e-4], wound: [true, true, true, true], t60: 6, material: 'ROUND', strage: 0.1, tension: 0.7, action: 0.45,
    pickup: 'DUAL', pupos: 0.19, blend: 1, tone: 0.72, pluck: 0.17, technique: 'FINGER', hand: 'alt', span: 3, damping: 0, legato: 0.45, mech: 1,
    body: SOLID_BODY, level: -1.6,
  },
  {
    title: 'MUTED SOUL', name: 'SOUL', note: 'Damped strings, short sustain, warm midrange: foam under flatwounds, thumb by the bridge.',
    family: 'electric', open: BASS4, frets: 20, fretted: true, scale: 0.864,
    B: [1.6e-4, 1.35e-4, 1.15e-4, 1e-4], wound: [true, true, true, true], t60: 4.5, material: 'FLAT', strage: 0.6, tension: 0.62, action: 0.6,
    pickup: 'SPLIT', pupos: 0.19, blend: 1, tone: 0.35, pluck: 0.1, technique: 'THUMB', hand: 'alt', span: 3, damping: 0.5, legato: 0.3, mech: 0.7,
    body: SOLID_BODY, level: 8.1,
  },
  {
    title: 'CEDAR NYLON', name: 'NYLON', note: 'An intimate classical guitar: nylon trebles, silver-wound basses, cedar top, thumb and nails.',
    family: 'guitar', open: GUITAR, frets: 19, fretted: true, scale: 0.65,
    B: [4e-5, 3.2e-5, 2.6e-5, 1.4e-5, 1.1e-5, 9e-6], wound: [true, true, true, false, false, false], t60: 4, material: 'NYLON', strage: 0.2, tension: 0.45, action: 0.6,
    pickup: 'PIEZO', pupos: 0, blend: 0, tone: 0.6, pluck: 0.22, technique: 'NAIL', hand: 'pima', span: 4, damping: 0, legato: 0.5, mech: 1,
    body: {
      modes: [[98, 0.16, 1], [202, 0.13, 0.95], [236, 0.1, 0.6], [398, 0.08, 0.48], [528, 0.07, 0.42], [648, 0.06, 0.32], [880, 0.05, 0.27], [1105, 0.04, 0.22], [1420, 0.035, 0.16], [1910, 0.03, 0.11], [2500, 0.025, 0.07], [3300, 0.02, 0.05]],
      air: 0, coupling: 1, level: 1, diffuse: { ms: 7, t60: 0.14, level: 0.3 }, size: 1,
    }, level: 1.4,
  },
  {
    title: 'PARLOUR WOOD', name: 'PARLOUR', note: 'Small-bodied, dry, characterful: silk-and-steel strings, a short scale, played with the flesh.',
    family: 'guitar', open: GUITAR, frets: 18, fretted: true, scale: 0.61,
    B: [6e-5, 5e-5, 4e-5, 3.2e-5, 4.5e-5, 3.8e-5], wound: [true, true, true, true, false, false], t60: 3, material: 'SILK', strage: 0.3, tension: 0.5, action: 0.6,
    pickup: 'PIEZO', pupos: 0, blend: 0, tone: 0.6, pluck: 0.24, technique: 'FINGER', hand: 'pima', span: 4, damping: 0, legato: 0.45, mech: 1.1,
    body: {
      modes: [[126, 0.1, 0.9], [246, 0.09, 0.9], [292, 0.08, 0.6], [462, 0.06, 0.45], [612, 0.05, 0.36], [820, 0.045, 0.3], [1150, 0.04, 0.22], [1600, 0.03, 0.15], [2200, 0.025, 0.1]],
      air: 0, coupling: 1.1, level: 1, diffuse: { ms: 5, t60: 0.08, level: 0.25 }, size: 0.9,
    }, level: 0.1,
  },
  {
    title: 'STEEL FOLK', name: 'FOLK', note: 'Clear fingerpicking with detailed string movement: phosphor-bronze strings on a dreadnought.',
    family: 'guitar', open: GUITAR, frets: 20, fretted: true, scale: 0.645,
    B: [1.25e-4, 9.5e-5, 7.5e-5, 5.5e-5, 6.5e-5, 5e-5], wound: [true, true, true, true, false, false], t60: 6, material: 'STEEL', strage: 0.15, tension: 0.7, action: 0.55,
    pickup: 'PIEZO', pupos: 0, blend: 0, tone: 0.65, pluck: 0.19, technique: 'FINGER', hand: 'pima', span: 4, damping: 0, legato: 0.45, mech: 1,
    body: {
      modes: [[101, 0.15, 1], [182, 0.12, 0.85], [216, 0.1, 0.65], [382, 0.08, 0.5], [462, 0.07, 0.45], [702, 0.05, 0.36], [955, 0.045, 0.3], [1310, 0.04, 0.22], [1980, 0.03, 0.15], [2700, 0.025, 0.1]],
      air: 0, coupling: 0.95, level: 1, diffuse: { ms: 8, t60: 0.16, level: 0.32 }, size: 1.05,
    }, level: -2.3,
  },
  {
    title: 'WORN STRINGS', name: 'WORN', note: 'Soft attacks and pronounced mechanical texture: an acoustic bass guitar on very old strings.',
    family: 'acoustic-bass', open: BASS4, frets: 20, fretted: true, scale: 0.864,
    B: [1.8e-4, 1.5e-4, 1.3e-4, 1.1e-4], wound: [true, true, true, true], t60: 2.8, material: 'ROUND', strage: 0.85, tension: 0.6, action: 0.65,
    pickup: 'PIEZO', pupos: 0, blend: 0.25, tone: 0.5, pluck: 0.22, technique: 'FINGER', hand: 'alt', span: 3, damping: 0, legato: 0.45, mech: 1.8,
    body: {
      modes: [[82, 0.2, 1], [152, 0.15, 0.8], [192, 0.12, 0.65], [292, 0.1, 0.5], [404, 0.08, 0.4], [602, 0.06, 0.3], [850, 0.05, 0.22], [1200, 0.04, 0.15]],
      air: 0, coupling: 0.9, level: 1, diffuse: { ms: 10, t60: 0.15, level: 0.3 }, size: 1.2,
    }, level: 6.4,
  },
];

/** What each string material does to the string (§10.8), relative to the model's own. */
export interface MaterialSpec {
  /** Stiffness factor on B. */
  readonly B: number;
  /** T60 at 3 kHz, s (new strings): how long the top lasts. */
  readonly hf: number;
  /** Factor on the fundamental's sustain. */
  readonly sustain: number;
  /** Extra softness of the attack, 0–1 (pulse width). */
  readonly soft: number;
  /** Surface noise under a moving finger. */
  readonly noise: number;
  /** Irregular mass along the string: per-string tuning scatter, cents. */
  readonly irregular: number;
  /** Tension-modulation pitch glide factor (soft, stretchy strings glide more). */
  readonly glide: number;
}

export const MATERIAL: Readonly<Record<Material, MaterialSpec>> = {
  GUT: { B: 0.55, hf: 0.3, sustain: 0.6, soft: 0.2, noise: 0.5, irregular: 3, glide: 1.5 },
  NYLON: { B: 0.4, hf: 0.38, sustain: 0.85, soft: 0.15, noise: 0.4, irregular: 1.2, glide: 1.3 },
  FLAT: { B: 0.9, hf: 0.16, sustain: 0.75, soft: 0.18, noise: 0.15, irregular: 0.5, glide: 0.8 },
  ROUND: { B: 1, hf: 0.9, sustain: 1, soft: 0, noise: 1, irregular: 0.5, glide: 0.9 },
  STEEL: { B: 1, hf: 1.15, sustain: 1.05, soft: -0.05, noise: 0.8, irregular: 0.5, glide: 0.8 },
  SILK: { B: 0.75, hf: 0.5, sustain: 0.85, soft: 0.18, noise: 0.45, irregular: 0.8, glide: 1 },
  SYNTH: { B: 0.65, hf: 0.42, sustain: 0.85, soft: 0.12, noise: 0.3, irregular: 0.3, glide: 1 },
};

export const MATERIAL_ORDER: readonly Material[] = ['GUT', 'NYLON', 'FLAT', 'ROUND', 'STEEL', 'SILK', 'SYNTH'];
export const PICKUP_ORDER: readonly Pickup[] = ['NONE', 'PIEZO', 'SINGLE', 'SPLIT', 'DUAL'];
export const TECHNIQUE_ORDER: readonly Technique[] = ['FINGER', 'THUMB', 'PICK', 'NAIL', 'PIZZ', 'SLAP', 'POP', 'PALM', 'HARM'];

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** MIDI note name, C4 = 60. */
export const noteName = (n: number): string => `${NAMES[((Math.round(n) % 12) + 12) % 12]}${Math.floor(Math.round(n) / 12) - 1}`;
/** A string's name in a report: "the A string", "string 3". */
export function stringName(m: Model, s: number): string {
  const n = m.open[s];
  if (n === undefined) return `extra string`;
  const name = NAMES[n % 12]!;
  const same = m.open.filter((o) => o % 12 === n % 12).length > 1;
  return same ? `the ${s === 0 ? 'low ' : 'high '}${name} string` : `the ${name} string`;
}
