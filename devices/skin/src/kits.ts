/**
 * The factory kits (§11.18) as physical descriptions: drum sizes and tunings, shells, damping, cymbal
 * sizes and alloys, what the drummer holds, the room and the microphone balance. MODEL picks one; the
 * page parameters move each part relative to it. Tunings follow common practice: a 22" kick near
 * 50–60 Hz, an 18" jazz kick near 70 Hz, a 14" snare's (0,1) mode near 180–240 Hz, toms from about
 * 75 Hz (16" floor) to 150 Hz (10" rack).
 */

export interface DrumSpec {
  readonly inch: number; readonly f01: number; readonly depth: number;
  /** 0 wood … 1 metal. */
  readonly metal: number;
  readonly t60: number; readonly damp: number; readonly reso: number; readonly air: number;
}
export interface CymSpec { readonly inch: number; readonly bright: number; readonly t60: number; readonly bell: number; readonly trash: number }
export type Implement = 'STICKS' | 'BRUSHES' | 'MALLETS' | 'HANDS';

export interface Kit {
  readonly name: string;
  readonly note: string;
  readonly implement: Implement;
  /** Kick beater index into BEATERS (1 soft felt … 6 hand). */
  readonly beater: number;
  readonly kick: DrumSpec; readonly snare: DrumSpec & { readonly wires: number };
  readonly toms: readonly [DrumSpec, DrumSpec, DrumSpec];
  readonly conga: DrumSpec; readonly frame: DrumSpec; readonly tamb: DrumSpec;
  readonly hat: { readonly inch: number; readonly weight: number; readonly bright: number };
  readonly ride: CymSpec; readonly crash: CymSpec;
  /** Woodblock / log drum: fundamental, decay, hollowness. */
  readonly wood: { readonly hz: number; readonly t60: number; readonly hollow: number };
  /** Shaker: grain size (0 sand … 1 seeds), container (0 gourd … 1 metal). */
  readonly shaker: { readonly size: number; readonly shell: number };
  readonly claps: number;
  /** Room: size 0 booth … 1 hall, its decay in seconds, and how dark it is. */
  readonly room: { readonly size: number; readonly t60: number; readonly dark: number };
  /** Microphone balance and character: close, overheads, room, and how coloured the chain is. */
  readonly mics: { readonly close: number; readonly oh: number; readonly room: number; readonly colour: number };
}

const drum = (inch: number, f01: number, depth: number, metal: number, t60: number, damp: number, reso = 1, air = 0.6): DrumSpec => ({ inch, f01, depth, metal, t60, damp, reso, air });
const toms = (scale: number, t60: number, damp: number, metal = 0): [DrumSpec, DrumSpec, DrumSpec] => [
  drum(16, 76 * scale, 15, metal, t60 * 1.2, damp), drum(13, 101 * scale, 9, metal, t60, damp), drum(10, 138 * scale, 8, metal, t60 * 0.85, damp),
];
const conga = drum(11.75, 196, 30, 0, 0.45, 0.1, 0, 0.15);
const frame = drum(18, 92, 2.5, 0, 0.6, 0.05, 0, 0.05);
const tamb = drum(10, 260, 2, 0, 0.15, 0.4, 0, 0.05);

export const KITS: readonly Kit[] = [
  {
    name: 'SMALL HOURS', note: 'Intimate brushed jazz kit: 18" kick, open toms, thin dark cymbals.',
    implement: 'BRUSHES', beater: 1,
    kick: drum(18, 72, 14, 0, 0.9, 0.05), snare: { ...drum(14, 205, 5, 0, 0.6, 0.1), wires: 0.55 },
    toms: toms(1.25, 0.9, 0.05), conga, frame, tamb,
    hat: { inch: 14, weight: -0.4, bright: 0.25 }, ride: { inch: 20, bright: 0.25, t60: 7, bell: 0.4, trash: 0.35 }, crash: { inch: 18, bright: 0.3, t60: 4.5, bell: 0.3, trash: 0.2 },
    wood: { hz: 900, t60: 0.15, hollow: 0.6 }, shaker: { size: 0.6, shell: 0.2 }, claps: 2,
    room: { size: 0.35, t60: 0.55, dark: 0.5 }, mics: { close: 0.55, oh: 0.85, room: 0.45, colour: 0.4 },
  },
  {
    name: 'TIMBER', note: 'Low wooden percussion and soft sticks: a log drum, deep wooden shells.',
    implement: 'MALLETS', beater: 5,
    kick: drum(22, 52, 18, 0, 0.8, 0.3), snare: { ...drum(14, 175, 6.5, 0, 0.5, 0.35), wires: 0.25 },
    toms: toms(0.9, 1, 0.15), conga, frame, tamb,
    hat: { inch: 15, weight: 0.3, bright: 0.2 }, ride: { inch: 22, bright: 0.15, t60: 6, bell: 0.3, trash: 0.2 }, crash: { inch: 19, bright: 0.2, t60: 4.5, bell: 0.3, trash: 0.1 },
    wood: { hz: 330, t60: 0.45, hollow: 1 }, shaker: { size: 0.9, shell: 0 }, claps: 1,
    room: { size: 0.45, t60: 0.7, dark: 0.6 }, mics: { close: 0.65, oh: 0.7, room: 0.5, colour: 0.3 },
  },
  {
    name: 'BLACK ROOM', note: 'Dry, dark, close-miked acoustic drums: damped heads, a deep brass snare.',
    implement: 'STICKS', beater: 2,
    kick: drum(22, 54, 16, 0, 0.6, 0.65, 0.6), snare: { ...drum(14, 190, 6.5, 0.9, 0.45, 0.45), wires: 0.7 },
    toms: toms(0.95, 0.55, 0.45), conga, frame, tamb,
    hat: { inch: 14, weight: 0.4, bright: 0.3 }, ride: { inch: 21, bright: 0.25, t60: 5, bell: 0.5, trash: 0.1 }, crash: { inch: 18, bright: 0.3, t60: 3, bell: 0.3, trash: 0.05 },
    wood: { hz: 1100, t60: 0.1, hollow: 0.5 }, shaker: { size: 0.4, shell: 0.4 }, claps: 2,
    room: { size: 0.15, t60: 0.3, dark: 0.8 }, mics: { close: 0.95, oh: 0.45, room: 0.2, colour: 0.6 },
  },
  {
    name: 'DUST & SKIN', note: 'Muted organic downtempo: felt on the heads, a wooden snare, seed shakers.',
    implement: 'STICKS', beater: 1,
    kick: drum(20, 60, 16, 0, 0.7, 0.5, 0.8), snare: { ...drum(14, 200, 5.5, 0.1, 0.5, 0.35), wires: 0.6 },
    toms: toms(1, 0.7, 0.35), conga, frame, tamb,
    hat: { inch: 15, weight: 0.1, bright: 0.25 }, ride: { inch: 20, bright: 0.3, t60: 5.5, bell: 0.4, trash: 0.25 }, crash: { inch: 17, bright: 0.35, t60: 3.2, bell: 0.3, trash: 0.15 },
    wood: { hz: 760, t60: 0.18, hollow: 0.7 }, shaker: { size: 0.65, shell: 0.15 }, claps: 2,
    room: { size: 0.3, t60: 0.45, dark: 0.55 }, mics: { close: 0.75, oh: 0.7, room: 0.4, colour: 0.5 },
  },
  {
    name: 'CHAMBER', note: 'Restrained orchestral percussion: concert bass drum, field snare, soft mallets, a hall.',
    implement: 'MALLETS', beater: 5,
    kick: drum(32, 42, 16, 0, 2.2, 0.05, 1, 0.3), snare: { ...drum(14, 215, 6.5, 0, 0.7, 0.05), wires: 0.75 },
    toms: toms(1.1, 1.3, 0.02), conga, frame, tamb,
    hat: { inch: 14, weight: 0, bright: 0.4 }, ride: { inch: 20, bright: 0.45, t60: 9, bell: 0.2, trash: 0 }, crash: { inch: 18, bright: 0.5, t60: 7, bell: 0.2, trash: 0 },
    wood: { hz: 1300, t60: 0.12, hollow: 0.3 }, shaker: { size: 0.3, shell: 0.6 }, claps: 1,
    room: { size: 0.95, t60: 1.6, dark: 0.35 }, mics: { close: 0.25, oh: 0.8, room: 0.85, colour: 0.2 },
  },
  {
    name: 'LOOSE POCKET', note: 'A relaxed, slightly late drummer on a warm, open 70s kit.',
    implement: 'STICKS', beater: 2,
    kick: drum(22, 56, 14, 0, 0.75, 0.35), snare: { ...drum(14, 210, 5, 0.3, 0.6, 0.2), wires: 0.65 },
    toms: toms(1, 0.9, 0.2), conga, frame, tamb,
    hat: { inch: 14, weight: -0.1, bright: 0.4 }, ride: { inch: 20, bright: 0.4, t60: 6, bell: 0.5, trash: 0.1 }, crash: { inch: 16, bright: 0.45, t60: 3, bell: 0.3, trash: 0.1 },
    wood: { hz: 850, t60: 0.15, hollow: 0.6 }, shaker: { size: 0.5, shell: 0.3 }, claps: 3,
    room: { size: 0.4, t60: 0.55, dark: 0.45 }, mics: { close: 0.7, oh: 0.75, room: 0.5, colour: 0.45 },
  },
  {
    name: 'FEATHER', note: 'Brushes, mallets and delicate shakers: thin heads, tiny cymbals, close and quiet.',
    implement: 'BRUSHES', beater: 1,
    kick: drum(18, 75, 12, 0, 0.6, 0.4), snare: { ...drum(13, 230, 4, 0, 0.5, 0.25), wires: 0.4 },
    toms: toms(1.3, 0.7, 0.2), conga, frame, tamb,
    hat: { inch: 13, weight: -0.6, bright: 0.45 }, ride: { inch: 18, bright: 0.4, t60: 4.5, bell: 0.2, trash: 0.1 }, crash: { inch: 14, bright: 0.55, t60: 2.4, bell: 0.2, trash: 0 },
    wood: { hz: 1500, t60: 0.08, hollow: 0.2 }, shaker: { size: 0.15, shell: 0.35 }, claps: 1,
    room: { size: 0.25, t60: 0.4, dark: 0.3 }, mics: { close: 0.6, oh: 0.8, room: 0.35, colour: 0.25 },
  },
  {
    name: 'OLD STUDIO', note: 'Vintage shells, damped heads, characterful microphones.',
    implement: 'STICKS', beater: 2,
    kick: drum(22, 55, 14, 0, 0.55, 0.7, 0.5), snare: { ...drum(14, 195, 5, 0.6, 0.45, 0.55), wires: 0.6 },
    toms: toms(0.97, 0.5, 0.6), conga, frame, tamb,
    hat: { inch: 15, weight: 0.3, bright: 0.2 }, ride: { inch: 20, bright: 0.2, t60: 4.5, bell: 0.4, trash: 0.3 }, crash: { inch: 18, bright: 0.25, t60: 3, bell: 0.3, trash: 0.3 },
    wood: { hz: 800, t60: 0.12, hollow: 0.6 }, shaker: { size: 0.5, shell: 0.5 }, claps: 2,
    room: { size: 0.3, t60: 0.5, dark: 0.75 }, mics: { close: 0.85, oh: 0.6, room: 0.35, colour: 0.9 },
  },
  {
    name: 'RIVERBED', note: 'Frame drums, seed shakers and wooden accents, played by hand.',
    implement: 'HANDS', beater: 6,
    kick: drum(22, 50, 4, 0, 0.9, 0.1, 0, 0.1), snare: { ...drum(14, 185, 3, 0, 0.45, 0.2, 0.2), wires: 0.15 },
    toms: toms(0.95, 0.7, 0.15), conga, frame: drum(20, 84, 2.5, 0, 0.7, 0.02, 0, 0.05), tamb,
    hat: { inch: 15, weight: -0.3, bright: 0.2 }, ride: { inch: 20, bright: 0.2, t60: 5, bell: 0.3, trash: 0.3 }, crash: { inch: 18, bright: 0.25, t60: 4, bell: 0.3, trash: 0.2 },
    wood: { hz: 420, t60: 0.35, hollow: 1 }, shaker: { size: 0.85, shell: 0 }, claps: 1,
    room: { size: 0.55, t60: 0.8, dark: 0.5 }, mics: { close: 0.5, oh: 0.75, room: 0.6, colour: 0.3 },
  },
  {
    name: 'WIDE KIT', note: 'Natural overheads and an expansive room around an open, ringing kit.',
    implement: 'STICKS', beater: 2,
    kick: drum(22, 58, 16, 0, 0.9, 0.2), snare: { ...drum(14, 220, 5.5, 0.4, 0.65, 0.12), wires: 0.65 },
    toms: toms(1.02, 1.1, 0.08), conga, frame, tamb,
    hat: { inch: 14, weight: 0, bright: 0.5 }, ride: { inch: 22, bright: 0.45, t60: 7, bell: 0.5, trash: 0.05 }, crash: { inch: 18, bright: 0.55, t60: 4, bell: 0.3, trash: 0.05 },
    wood: { hz: 1000, t60: 0.12, hollow: 0.5 }, shaker: { size: 0.45, shell: 0.4 }, claps: 3,
    room: { size: 0.85, t60: 1.2, dark: 0.35 }, mics: { close: 0.5, oh: 0.85, room: 0.8, colour: 0.25 },
  },
  {
    name: 'SOFT HANDS', note: 'Hand-played skins and finger percussion: cajon-like kick, open single heads.',
    implement: 'HANDS', beater: 6,
    kick: drum(20, 62, 12, 0, 0.7, 0.3, 0.3, 0.3), snare: { ...drum(13, 240, 4, 0, 0.4, 0.2, 0.4), wires: 0.35 },
    toms: toms(1.15, 0.8, 0.1), conga, frame, tamb,
    hat: { inch: 13, weight: -0.5, bright: 0.3 }, ride: { inch: 18, bright: 0.3, t60: 4, bell: 0.3, trash: 0.2 }, crash: { inch: 16, bright: 0.35, t60: 3, bell: 0.2, trash: 0.1 },
    wood: { hz: 1200, t60: 0.1, hollow: 0.4 }, shaker: { size: 0.3, shell: 0.1 }, claps: 1,
    room: { size: 0.3, t60: 0.45, dark: 0.45 }, mics: { close: 0.65, oh: 0.75, room: 0.4, colour: 0.3 },
  },
];

/** Contact model per implement: hardness and contact time at medium energy, contact radius. */
export const IMPLEMENT: Readonly<Record<Implement, { readonly hardness: number; readonly contactMs: number; readonly area: number }>> = {
  STICKS: { hardness: 0.8, contactMs: 0.7, area: 0.012 },
  BRUSHES: { hardness: 0.35, contactMs: 2.5, area: 0.12 },
  MALLETS: { hardness: 0.12, contactMs: 3.2, area: 0.1 },
  HANDS: { hardness: 0.08, contactMs: 4.5, area: 0.22 },
};

/** Kick beaters (§11.5): hardness, contact ms, contact radius, click. Index matches BEATERS. */
export const BEATER: readonly { readonly hardness: number; readonly contactMs: number; readonly area: number; readonly click: number }[] = [
  { hardness: 0.3, contactMs: 2.4, area: 0.06, click: 0.1 }, // KIT placeholder (resolved from the kit)
  { hardness: 0.22, contactMs: 2.8, area: 0.07, click: 0.05 }, // soft felt: rounded, little click
  { hardness: 0.45, contactMs: 1.8, area: 0.06, click: 0.25 }, // hard felt: defined attack with body
  { hardness: 0.9, contactMs: 0.9, area: 0.04, click: 0.7 }, // wood: focused transient
  { hardness: 0.6, contactMs: 1.4, area: 0.06, click: 0.35 }, // rubber: dense, controlled
  { hardness: 0.08, contactMs: 4.5, area: 0.12, click: 0 }, // soft mallet: orchestral weight
  { hardness: 0.12, contactMs: 5.5, area: 0.25, click: 0.05 }, // hand: organic, uneven
];
