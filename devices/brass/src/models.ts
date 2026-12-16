/**
 * The instruments of BRASS (LI-001 §12.1, §12.4) and the factory models built from them (§12.12).
 *
 * An instrument is its tube, valves or slide, bore and bell, mouthpiece, lips and lungs, not a filter
 * setting: a French horn and a trumpet differ in where their impedance peaks are and how strong
 * (tube length, cutoff, wall losses), how they radiate (bell size and beaming) and how much the wave
 * steepens (cylindrical bores most). Sources, for orders of magnitude: Benade, *Fundamentals of Musical
 * Acoustics* (1976); Campbell, Gilbert & Myers, *The Science of Brass Instruments* (2021); Fletcher &
 * Rossing, *The Physics of Musical Instruments* (1998), ch. 14.
 */

/** Semitone drops a valve set can make, with the number of valves pressed (for comfort and mechanics). */
export interface ValveCombo { readonly semis: number; readonly valves: number }

const THREE: readonly ValveCombo[] = [
  { semis: 0, valves: 0 }, { semis: 2, valves: 1 }, { semis: 1, valves: 1 }, { semis: 3, valves: 1 },
  { semis: 4, valves: 2 }, { semis: 5, valves: 2 }, { semis: 6, valves: 3 },
];
const FOUR: readonly ValveCombo[] = [
  ...THREE, { semis: 7, valves: 2 }, { semis: 8, valves: 2 }, { semis: 9, valves: 3 }, { semis: 10, valves: 3 }, { semis: 11, valves: 4 },
];
/** Trombone slide positions 1–7 (a semitone each); `valves` is how far the arm reaches (comfort). */
const SLIDE: readonly ValveCombo[] = [0, 1, 2, 3, 4, 5, 6].map((s) => ({ semis: s, valves: s < 4 ? 0 : 1 }));
/** Bass trombone: slide, plus the F and D attachments (triggers). */
const SLIDE_TRIGGER: readonly ValveCombo[] = [...SLIDE, ...[5, 6, 7, 8, 9].map((s) => ({ semis: s, valves: 1 })), { semis: 7, valves: 1 }];

export interface Instrument {
  readonly id: string;
  /** Short name used in reports ("horn 2"). */
  readonly name: string;
  /** Open-tube fundamentals at A = 440 (the pedal tones), Hz: one per side of a double instrument. */
  readonly tubes: readonly number[];
  readonly combos: readonly ValveCombo[];
  /** A slide: changes of position glide continuously (§12.7). */
  readonly slide: boolean;
  /** No valves at all: notes between partials are made with the hand (natural horn). */
  readonly natural: boolean;
  /** Partials it plays on comfortably, lowest and highest. */
  readonly partials: readonly [number, number];
  /** Range, MIDI (concert pitch): lowest, highest, comfortable low, comfortable high. */
  readonly range: readonly [number, number, number, number];
  /** Bell cutoff (Hz), sharpness of the flare, wall losses (reflection per round trip). */
  readonly cutoff: number;
  readonly flare: number;
  readonly reflect: number;
  /** Mouthpiece popping frequency (Hz) and cup Q: deep cups (horn, flugel) are low and soft. */
  readonly cup: number;
  readonly cupQ: number;
  /** 0 conical … 1 cylindrical: how much the wave steepens at high levels (§12.5). */
  readonly cylinder: number;
  /** Lips: resonance relative to the note, quality, compliance, rest opening. */
  readonly lip: { readonly ratio: number; readonly q: number; readonly comp: number; readonly x0: number };
  /** Bell radius (m) and how strongly the highs beam along its axis. */
  readonly bell: number;
  readonly beaming: number;
  /** Seconds of mf playing a full breath lasts, and a full inhalation. */
  readonly capacity: number;
  readonly inhale: number;
  /** Output trim, dB, so mf reads about equally loud across instruments. */
  readonly level: number;
  /** The player's hand in the bell by default (horns), 0–1. */
  readonly hand: number;
  /** Valve or slide movement time, ms. */
  readonly action: number;
}

export const INSTRUMENTS: Readonly<Record<string, Instrument>> = {
  horn: {
    id: 'horn', name: 'horn', tubes: [43.65, 58.27], combos: THREE, slide: false, natural: false, partials: [2, 12],
    range: [34, 77, 41, 72], cutoff: 620, flare: 0.95, reflect: 0.972, cup: 520, cupQ: 0.75, cylinder: 0.25,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.02 }, bell: 0.15, beaming: 0.55, capacity: 12, inhale: 0.7, level: 2, hand: 0.45, action: 14,
  },
  natural: {
    id: 'natural', name: 'natural horn', tubes: [43.65], combos: [{ semis: 0, valves: 0 }], slide: false, natural: true, partials: [2, 16],
    range: [36, 77, 43, 72], cutoff: 600, flare: 0.95, reflect: 0.974, cup: 500, cupQ: 0.75, cylinder: 0.25,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.02 }, bell: 0.15, beaming: 0.55, capacity: 12, inhale: 0.7, level: 2, hand: 0.4, action: 0,
  },
  trumpet: {
    id: 'trumpet', name: 'trumpet', tubes: [116.54], combos: THREE, slide: false, natural: false, partials: [2, 10],
    range: [52, 82, 55, 79], cutoff: 1450, flare: 0.8, reflect: 0.968, cup: 1500, cupQ: 0.65, cylinder: 0.8,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.02 }, bell: 0.062, beaming: 0.85, capacity: 14, inhale: 0.6, level: -4, hand: 0, action: 9,
  },
  cornet: {
    id: 'cornet', name: 'cornet', tubes: [116.54], combos: THREE, slide: false, natural: false, partials: [2, 10],
    range: [52, 80, 55, 77], cutoff: 1150, flare: 0.75, reflect: 0.968, cup: 760, cupQ: 0.72, cylinder: 0.5,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.02 }, bell: 0.06, beaming: 0.7, capacity: 13, inhale: 0.6, level: -3, hand: 0, action: 9,
  },
  flugel: {
    id: 'flugel', name: 'flugelhorn', tubes: [116.54], combos: THREE, slide: false, natural: false, partials: [2, 9],
    range: [52, 79, 55, 75], cutoff: 900, flare: 0.65, reflect: 0.966, cup: 600, cupQ: 0.68, cylinder: 0.15,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.022 }, bell: 0.08, beaming: 0.5, capacity: 11, inhale: 0.65, level: 0, hand: 0, action: 10,
  },
  trombone: {
    id: 'trombone', name: 'trombone', tubes: [58.27], combos: SLIDE, slide: true, natural: false, partials: [2, 9],
    range: [40, 72, 43, 67], cutoff: 1000, flare: 0.85, reflect: 0.97, cup: 560, cupQ: 0.8, cylinder: 0.9,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.02 }, bell: 0.11, beaming: 0.75, capacity: 9, inhale: 0.75, level: -2, hand: 0, action: 70,
  },
  bass: {
    id: 'bass', name: 'bass trombone', tubes: [58.27], combos: SLIDE_TRIGGER, slide: true, natural: false, partials: [1, 8],
    range: [28, 67, 33, 62], cutoff: 820, flare: 0.85, reflect: 0.972, cup: 430, cupQ: 0.8, cylinder: 0.8,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.021 }, bell: 0.13, beaming: 0.7, capacity: 8, inhale: 0.8, level: -1, hand: 0, action: 80,
  },
  euphonium: {
    id: 'euphonium', name: 'euphonium', tubes: [58.27], combos: FOUR, slide: false, natural: false, partials: [2, 9],
    range: [34, 72, 41, 67], cutoff: 700, flare: 0.65, reflect: 0.97, cup: 480, cupQ: 0.7, cylinder: 0.15,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.021 }, bell: 0.15, beaming: 0.45, capacity: 8, inhale: 0.8, level: 0, hand: 0, action: 12,
  },
  tuba: {
    id: 'tuba', name: 'tuba', tubes: [29.14], combos: FOUR, slide: false, natural: false, partials: [2, 9],
    range: [26, 58, 29, 53], cutoff: 420, flare: 0.65, reflect: 0.972, cup: 300, cupQ: 0.7, cylinder: 0.1,
    lip: { ratio: 0.88, q: 10, comp: 3, x0: 0.022 }, bell: 0.22, beaming: 0.4, capacity: 6, inhale: 1, level: 1, hand: 0, action: 14,
  },
};

/** Mutes (§12.8): acoustic loads on the bell and filters on what leaves it. */
export const MUTES = ['OPEN', 'STRAIGHT', 'CUP', 'HARMON', 'PRACTICE'] as const;

/** Articulation tendencies a model's player starts from (the TECHNIQUE page moves them). */
export interface Model {
  /** Option label (MODEL param). */
  readonly name: string;
  /** Full title. */
  readonly title: string;
  /** One instrument per seat, highest part first. */
  readonly seats: readonly string[];
  /** Part order for divided writing (horns: 1st and 3rd high, 2nd and 4th low). */
  readonly order?: readonly number[];
  /** Parameter values this model sets (the rest stay at their defaults). */
  readonly values: Readonly<Record<string, number>>;
  readonly note: string;
}

export const MODELS: readonly Model[] = [
  { name: 'DISTANT HORN', title: 'Distant Horn', seats: ['horn'], note: 'A single French horn, bell away, rounded and indirect.', values: { axis: 82, distance: 55, hand: 50, air: 35 } },
  { name: 'FOUR HORNS', title: 'Four Horns', seats: ['horn', 'horn', 'horn', 'horn'], order: [0, 2, 1, 3], note: 'A chamber horn section, built for pianissimo blend.', values: { axis: 85, distance: 62, hand: 50, air: 40, width: 70, sync: 70 } },
  { name: 'NATURAL HORN', title: 'Natural Horn', seats: ['natural'], note: 'A valveless horn: notes between partials made with the hand, with their stopped colours.', values: { axis: 75, distance: 45, hand: 40, age: 45 } },
  { name: 'NIGHT TRUMPET', title: 'Night Trumpet', seats: ['trumpet'], note: 'A Harmon-muted trumpet, close and breathy.', values: { mute: 3, depth: 85, axis: 8, distance: 12, aperture: 30, tongue: 30, vibrato: 12, air: 15 } },
  { name: 'CORNET SONG', title: 'Cornet Song', seats: ['cornet'], note: 'A cornet, compact and lyrical, gently tongued.', values: { tongue: 35, vibrato: 22, axis: 20, distance: 30 } },
  { name: 'FLUGEL', title: 'Flugel', seats: ['flugel'], note: 'A flugelhorn: warm, diffuse and intimate.', values: { tongue: 30, vibrato: 14, warmth: 62, axis: 25, distance: 25 } },
  { name: 'LOW WARMTH', title: 'Low Warmth', seats: ['trombone', 'bass'], note: 'Trombone and bass trombone, soft and rounded.', values: { warmth: 62, tongue: 35, axis: 35, distance: 45, width: 55 } },
  { name: 'EUPHONIUM', title: 'Euphonium Line', seats: ['euphonium'], note: 'A smooth, lyrical tenor voice.', values: { vibrato: 18, tongue: 40, axis: 40, distance: 35 } },
  { name: 'TUBA FLOOR', title: 'Tuba Floor', seats: ['tuba'], note: 'A quiet, foundational tuba.', values: { warmth: 58, tongue: 35, axis: 45, distance: 40 } },
  { name: 'OLD BRASS', title: 'Old Brass', seats: ['cornet'], note: 'A worn cornet: leaky valves, uneven response, nostalgic.', values: { age: 85, life: 65, stable: 45, vibrato: 16, distance: 40, air: 40 } },
  { name: 'CHAMBER BRASS', title: 'Chamber Brass', seats: ['trumpet', 'trumpet', 'horn', 'trombone', 'tuba'], note: 'A brass quintet of independent players.', values: { distance: 50, width: 80, axis: 40, sync: 60 } },
];

export const modelIndex = (title: string): number => MODELS.findIndex((m) => m.title === title || m.name === title);
