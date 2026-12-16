/**
 * The instruments BREATH builds (LI-001 §9.1): one table of construction and how each is played. They
 * share the bore and the breath (§9.2, §9.3); what differs is data: the excitation family, the bore's
 * shape and length, its losses and tone-hole cutoff, the reed or jet, the register scheme, the player's
 * breath, and how the body radiates.
 *
 * Figures are typical published values, rounded. Ranges are the sounding ranges of the instruments
 * (MIDI, C4 = 60). Tone-hole lattice cutoff frequencies: clarinet about 1500 Hz, oboe about 1200–1500 Hz,
 * bassoon about 400–500 Hz, flute about 2 kHz (Benade, Fundamentals of Musical Acoustics, ch. 21–22;
 * Wolfe et al., UNSW Music Acoustics); the alto flute, English horn and bass clarinet are scaled from their
 * smaller relatives by bore length. Formant regions (the double reeds' character): oboe near 1.1 kHz and
 * 2.7 kHz, English horn lower, bassoon near 450–500 Hz and 1.2 kHz (Meyer, Acoustics and the Performance of
 * Music, §2.3). The clarinet overblows a twelfth and the others an octave (Fletcher & Rossing, The Physics
 * of Musical Instruments, ch. 15–16).
 */

export type Family = 'jet' | 'single' | 'double';

export interface Model {
  /** The factory name. */
  readonly title: string;
  /** Short option label for the MODEL encoder (and the key of `hello.performance.models`). */
  readonly name: string;
  readonly note: string;
  readonly family: Family;
  /** Sounding range, MIDI. */
  readonly lowest: number;
  readonly highest: number;
  readonly comfortable: readonly [number, number];
  /**
   * The lowest note of the first register without extension keys (the clarinets' written E3), and the
   * interval the instrument overblows (19: a twelfth, closed cylinder; 12: an octave).
   */
  readonly base: number;
  readonly overblow: 12 | 19;
  /** Notes base+throat[0] … base+throat[1] are short-tube "throat" notes (few holes closed): weaker, veiled. */
  readonly throat?: readonly [number, number];
  /**
   * Where the reed sits along the equivalent cylinder (0.5: a cylinder closed at the reed, odd harmonics;
   * small: a cone, every harmonic). Jets ignore it.
   */
  readonly beta: number;
  /** Bore Q, as the fundamental's T60 at the lowest note and at the top (s). */
  readonly t60: readonly [number, number];
  /** How much of what lies above the cutoff the bore loses per pass, ÷ 4 (0.15: 60 %). */
  readonly wall: number;
  /** Tone-hole lattice cutoff, Hz: above it the bore stops reflecting and the holes radiate. */
  readonly cutoff: number;
  /** Where the bore's own loss sets in, × the cutoff (a cone needs its upper modes to sound, so it is higher). */
  readonly loop: number;
  /** Reed: coupling ζ (opening × bore admittance), resonance Hz and its Q. */
  readonly reed: { readonly zeta: number };
  /**
   * Jet: delay as a fraction of the period at mf, gain, offset from the edge, jet low-pass (× f). The
   * loop's threshold falls with pitch (as exp(−slope·semitones) from `th0` at the lowest note); the gain
   * is scaled per note so every note speaks at the same γ.
   */
  readonly jet: { readonly ratio: number; readonly gain: number; readonly offset: number; readonly lp: number; readonly th0: number; readonly slope: number };
  /** Blowing pressure at the oscillation threshold and at fortissimo, as γ = p / p_closing (reeds) or jet drive (jets). */
  readonly gamma: readonly [number, number];
  /** Air and turbulence noise (relative), its band centre Hz and Q. */
  readonly noise: { readonly level: number; readonly hz: number; readonly q: number };
  /** Formant peaks of the radiated sound: [Hz, dB, Q]. */
  readonly formants: readonly (readonly [number, number, number])[];
  /** Pitch tendency, cents from pp to ff blowing (flutes go sharp, clarinets a little flat). */
  readonly tendency: number;
  /** Length of the instrument, m (the microphones' geometry), and the bell or hole radiator size, m. */
  readonly length: number;
  readonly radiator: number;
  /** The player's breath: seconds of mf a full breath lasts, and embouchure stability. */
  readonly breath: { readonly capacity: number; readonly stability: number };
  /** Natural vibrato: depth (cents of pitch, and fraction of pressure), Hz. Clarinets play without. */
  readonly vibrato: { readonly cents: number; readonly pressure: number; readonly hz: number };
  /** Key mechanism: how loud the pads are, their pitch (Hz), and how many keys the instrument has (0 for none: a recorder). */
  readonly keys: { readonly level: number; readonly hz: number; readonly count: number };
  /** Body (wood) modes: [Hz, T60 s, gain]. */
  readonly body: readonly (readonly [number, number, number])[];
  /** Level trim, dB, so mf reads about the same across models. */
  readonly level: number;
}

const flute = (o: Partial<Model> & Pick<Model, 'title' | 'name' | 'note' | 'lowest' | 'highest' | 'comfortable'>): Model => ({
  family: 'jet', base: o.lowest, overblow: 12, beta: 0, t60: [0.3, 0.07], wall: 0.12, cutoff: 2000, loop: 1,
  reed: { zeta: 0 }, jet: { ratio: 0.5, gain: 0.11, offset: 0.9, lp: 3, th0: 0.55, slope: 0.025 },
  gamma: [0.4, 1], noise: { level: 1, hz: 2600, q: 0.7 }, formants: [], tendency: 22, length: 0.67, radiator: 0.02,
  breath: { capacity: 8, stability: 0.7 }, vibrato: { cents: 6, pressure: 0.06, hz: 5.2 }, keys: { level: 0.6, hz: 1900, count: 16 },
  body: [[880, 0.04, 0.2], [2300, 0.03, 0.15]], level: 0, ...o,
});
const reed = (o: Partial<Model> & Pick<Model, 'title' | 'name' | 'note' | 'lowest' | 'highest' | 'comfortable' | 'family'>): Model => ({
  base: o.lowest, overblow: 12, beta: 0.5, t60: [0.5, 0.2], wall: 0.15, cutoff: 1500, loop: 1,
  reed: { zeta: 0.5 }, jet: { ratio: 0.5, gain: 0, offset: 0, lp: 3, th0: 1, slope: 0 },
  gamma: [0.44, 0.8], noise: { level: 0.25, hz: 2400, q: 0.8 }, formants: [], tendency: -6, length: 0.66, radiator: 0.03,
  breath: { capacity: 11, stability: 0.75 }, vibrato: { cents: 0, pressure: 0, hz: 5 }, keys: { level: 0.7, hz: 1500, count: 17 },
  body: [[420, 0.05, 0.25], [1150, 0.04, 0.2], [2600, 0.03, 0.1]], level: 0, ...o,
});

export const MODELS: readonly Model[] = [
  flute({ title: 'CONCERT FLUTE', name: 'FLUTE', note: 'A silver C flute: air in every note, a clear high register.', lowest: 60, highest: 96, comfortable: [62, 91], level: 2 }),
  flute({
    title: 'ALTO FLUTE', name: 'ALTO FL', note: 'The flute in G, a fourth lower: breathy, round and dark.', lowest: 55, highest: 91, comfortable: [55, 84],
    cutoff: 1400, t60: [0.34, 0.08], noise: { level: 1.25, hz: 2000, q: 0.7 }, length: 0.92, radiator: 0.026, breath: { capacity: 6.5, stability: 0.68 },
    jet: { ratio: 0.5, gain: 0.11, offset: 0.75, lp: 2.6, th0: 0.54, slope: 0.0245 }, gamma: [0.43, 1], keys: { level: 0.75, hz: 1500, count: 16 }, level: 4,
  }),
  reed({
    title: 'CLARINET', name: 'CLARINET', note: 'B♭ clarinet: odd harmonics low down, a bright clarion above the twelfth.', family: 'single',
    lowest: 50, highest: 94, comfortable: [50, 86], base: 50, overblow: 19, throat: [15, 18], level: 13,
  }),
  reed({
    title: 'BASS CLARINET', name: 'BASS CL', note: 'Low C bass clarinet: an octave below, a wide bore and a lot of air.', family: 'single',
    lowest: 34, highest: 79, comfortable: [34, 72], base: 38, overblow: 19, throat: [15, 18],
    cutoff: 760, t60: [0.6, 0.26], wall: 0.17, reed: { zeta: 0.55 }, gamma: [0.52, 0.82], noise: { level: 0.4, hz: 1500, q: 0.7 },
    length: 1.35, radiator: 0.085, breath: { capacity: 8, stability: 0.72 }, keys: { level: 1.2, hz: 900, count: 24 },
    body: [[260, 0.06, 0.3], [700, 0.05, 0.25], [1700, 0.03, 0.12]], level: 12,
  }),
  reed({
    title: 'OBOE', name: 'OBOE', note: 'A double reed on a narrow cone: nasal, focused, every harmonic.', family: 'double',
    lowest: 58, highest: 93, comfortable: [60, 86], beta: 0.16, cutoff: 1300, loop: 4, t60: [0.42, 0.3], wall: 0.1,
    reed: { zeta: 0.42 }, gamma: [0.46, 0.55], noise: { level: 0.3, hz: 3000, q: 0.9 },
    formants: [[1100, 6, 2.2], [2700, 4, 2.5]], tendency: 8, length: 0.65, radiator: 0.025, breath: { capacity: 16, stability: 0.8 },
    vibrato: { cents: 7, pressure: 0.05, hz: 5.5 }, keys: { level: 0.6, hz: 1800, count: 18 }, level: 7,
  }),
  reed({
    title: 'ENGLISH HORN', name: 'ENG HORN', note: 'Cor anglais: the alto oboe, a bulb bell, darker and veiled.', family: 'double',
    lowest: 52, highest: 81, comfortable: [53, 76], beta: 0.17, cutoff: 950, loop: 4, t60: [0.46, 0.32], wall: 0.1,
    reed: { zeta: 0.45 }, gamma: [0.46, 0.55], noise: { level: 0.3, hz: 2400, q: 0.9 },
    formants: [[850, 6, 2], [2100, 3, 2.4]], tendency: 6, length: 0.81, radiator: 0.04, breath: { capacity: 14, stability: 0.78 },
    vibrato: { cents: 6, pressure: 0.05, hz: 5.2 }, keys: { level: 0.65, hz: 1500, count: 18 }, level: 8,
  }),
  reed({
    title: 'BASSOON', name: 'BASSOON', note: 'A long folded cone and a big double reed: woody, reedy, a formant near 500 Hz.', family: 'double',
    lowest: 34, highest: 76, comfortable: [34, 70], beta: 0.2, cutoff: 500, loop: 9, t60: [0.55, 0.36], wall: 0.1,
    reed: { zeta: 0.5 }, gamma: [0.46, 0.55], noise: { level: 0.3, hz: 1400, q: 0.8 },
    formants: [[480, 7, 1.8], [1200, 4, 2.2]], tendency: 5, length: 1.34, radiator: 0.05, breath: { capacity: 12, stability: 0.78 },
    vibrato: { cents: 5, pressure: 0.04, hz: 5 }, keys: { level: 1.1, hz: 1000, count: 22 },
    body: [[230, 0.06, 0.3], [620, 0.05, 0.25], [1500, 0.03, 0.12]], level: 12,
  }),
  flute({
    title: 'ALTO RECORDER', name: 'RECORDER', note: 'A wooden duct flute in F: a fixed windway, pure and soft, no keys.', lowest: 65, highest: 91, comfortable: [65, 86],
    cutoff: 2400, t60: [0.26, 0.1], jet: { ratio: 0.5, gain: 0.12, offset: 1.1, lp: 3.4, th0: 0.565, slope: 0.024 }, gamma: [0.4, 0.9],
    noise: { level: 0.55, hz: 3200, q: 0.8 }, tendency: 30, length: 0.47, radiator: 0.016, breath: { capacity: 12, stability: 0.8 },
    vibrato: { cents: 4, pressure: 0.04, hz: 5 }, keys: { level: 0.15, hz: 2200, count: 0 }, body: [[1100, 0.03, 0.3], [2900, 0.03, 0.2]], level: -1,
  }),
  reed({
    title: 'REED PIPE', name: 'REED PIPE', note: 'Experimental: a cane reed on a narrow wooden pipe, no register key (a chalumeau).', family: 'single',
    lowest: 53, highest: 74, comfortable: [53, 70], base: 53, overblow: 19, beta: 0.45, cutoff: 1700, t60: [0.4, 0.2], wall: 0.18,
    reed: { zeta: 0.6 }, gamma: [0.44, 0.8], noise: { level: 0.45, hz: 2000, q: 0.8 }, tendency: -4, length: 0.4, radiator: 0.02,
    breath: { capacity: 10, stability: 0.7 }, keys: { level: 0.12, hz: 1600, count: 0 }, body: [[600, 0.05, 0.35], [1600, 0.04, 0.25]], level: 12,
  }),
  flute({
    title: 'WOOD PIPE', name: 'WOOD PIPE', note: 'Experimental: an end-blown open wooden pipe, all edge and breath.', lowest: 62, highest: 86, comfortable: [62, 81],
    cutoff: 1700, t60: [0.25, 0.1], wall: 0.16, jet: { ratio: 0.5, gain: 0.12, offset: 0.55, lp: 2.4, th0: 0.378, slope: 0.018 }, gamma: [0.4, 1],
    noise: { level: 1.6, hz: 1800, q: 0.6 }, tendency: 35, length: 0.55, radiator: 0.02, breath: { capacity: 7, stability: 0.62 },
    vibrato: { cents: 9, pressure: 0.07, hz: 4.6 }, keys: { level: 0.1, hz: 1800, count: 0 }, body: [[700, 0.05, 0.35], [1900, 0.04, 0.25]], level: 5,
  }),
];

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const noteName = (n: number): string => `${NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
