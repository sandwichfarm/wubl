import { DEFAULTS, NOT_IN_PRESETS } from './params.ts';

/**
 * Factory pianos. Each is written as changes from the defaults, and loading one sets every
 * parameter (the rest go back to their defaults), so a preset is always a complete instrument.
 * SERIAL NO differs between them on purpose: each is its own physical piano, not a filter on one.
 */
const RAW: readonly { name: string; note: string; values: Record<string, number> }[] = [
  { name: 'CONCERT GRAND', note: 'Nine-foot grand, lid up, mics a few metres out.', values: {} },
  { name: 'STUDIO POP', note: 'Bright, close and wide; sits on top of a mix.', values: { warmth: 22, distance: 12, intimacy: 20, air: 10, wood: 45, width: 88, dyn: 24, hnoise: 25, volume: -4, serial: 3 } },
  { name: 'JAZZ CLUB', note: 'A warm seven-footer in a small room, played with touch.', values: { size: 75, warmth: 62, distance: 28, air: 32, unison: 2, age: 30, bloom: 58, touch: 15, serial: 11 } },
  { name: 'BALLAD HALL', note: 'Pedal-friendly, long bloom, a big hall behind it.', values: { warmth: 55, distance: 72, air: 78, res: 70, bloom: 72, decay: 130, width: 80, serial: 5 } },
  { name: 'FELT UPRIGHT', note: 'Moderator felt down, mics inside the case: every hammer and key.', values: { size: 0, felt: 85, intimacy: 85, warmth: 70, distance: 6, air: 8, hnoise: 60, knoise: 55, pnoise: 50, rnoise: 55, width: 60, decay: 85, serial: 21 } },
  { name: 'OLD UPRIGHT', note: 'Worn hammers, drifting unisons, a boxy cabinet.', values: { size: 10, age: 70, unison: 7, detune: 6, warmth: 52, wood: 70, distance: 30, knoise: 50, hfdamp: 65, stretch: 80, serial: 42 } },
  { name: 'HONKY TONK', note: 'Unisons pulled apart, hard felt, a saloon.', values: { size: 20, unison: 22, detune: 8, age: 60, warmth: 18, distance: 40, air: 25, bloom: 60, serial: 66 } },
  { name: 'BAROQUE SALON', note: 'A = 415, Werckmeister III, a salon grand.', values: { size: 55, tune: 415, temper: 1, warmth: 55, distance: 40, air: 40, stretch: 60, serial: 17 } },
  { name: 'INTIMATE CLOSE', note: 'Your ears at the music desk: the mechanism, the breath of the room.', values: { size: 85, intimacy: 100, distance: 0, air: 5, hnoise: 60, knoise: 50, rnoise: 50, pnoise: 45, warmth: 50, width: 90, serial: 8 } },
  { name: 'BRIGHT ROCK', note: 'Hard hammers, narrow dynamics, punch.', values: { size: 60, warmth: 8, dyn: 20, touch: 35, distance: 15, wood: 60, air: 12, volume: -4, serial: 29 } },
  { name: 'NOCTURNE', note: 'Una corda down, soft felt, a quiet hall.', values: { soft: 100, warmth: 66, distance: 55, air: 55, res: 62, dyn: 34, bloom: 64, serial: 13 } },
  { name: 'JUST CHORALE', note: 'Just intonation on C: beatless triads in C, wild in remote keys.', values: { temper: 5, root: 0, air: 50, distance: 50, res: 60, serial: 2 } },
  // The eight FELT models of LI-001 §7.9. Their CONCERT GRAND is CONCERT GRAND II here: the name was taken.
  { name: 'MIDNIGHT UPRIGHT', note: 'Soft, intimate, mechanical: a felted upright late at night, mics at the open back.', values: { size: 0, felt: 40, warmth: 68, intimacy: 80, age: 25, distance: 8, air: 10, width: 55, hnoise: 55, knoise: 60, pnoise: 55, rnoise: 55, dyn: 26, decay: 90, serial: 31 } },
  { name: 'FELT STUDIO', note: 'Rounded attacks, close recording: moderator felt on a studio grand.', values: { size: 70, felt: 62, warmth: 60, intimacy: 60, distance: 8, air: 6, width: 82, hnoise: 40, knoise: 35, rnoise: 40, serial: 47 } },
  { name: 'CHAMBER GRAND', note: 'Warm, expressive, balanced: a seven-footer in a chamber hall.', values: { size: 60, warmth: 58, distance: 35, air: 35, dyn: 36, touch: 10, bloom: 58, res: 52, width: 75, serial: 52 } },
  { name: 'CONCERT GRAND II', note: 'Wide dynamic range, brilliant upper register: hard voicing, lid up, front row.', values: { warmth: 25, dyn: 48, hfdamp: 36, touch: -10, distance: 40, air: 30, width: 80, res: 50, age: 5, serial: 61 } },
  { name: 'OLD IVORY', note: 'Uneven, aged, nostalgic: an old grand nobody has voiced in decades.', values: { size: 35, age: 90, unison: 5, detune: 7, warmth: 55, wood: 65, res: 60, bloom: 60, distance: 30, air: 25, hnoise: 45, knoise: 40, hfdamp: 60, serial: 73 } },
  { name: 'NORDIC GRAND', note: 'Spacious, delicate, long resonance: una corda half down in a wooden hall.', values: { size: 85, warmth: 56, decay: 150, res: 72, bloom: 76, soft: 35, dyn: 38, distance: 60, air: 70, width: 90, damper: 220, serial: 84 } },
  { name: 'DARK WALNUT', note: 'Deep low register, subdued upper harmonics: soft hammers, lid half closed.', values: { size: 80, warmth: 82, hfdamp: 75, wood: 72, lid: 55, strike: 18, bloom: 60, distance: 30, air: 22, serial: 90 } },
  { name: 'PREPARED FELT', note: 'Muted, percussive, experimental: felt woven through the strings.', values: { size: 40, felt: 100, decay: 28, damper: 40, hfdamp: 85, unison: 12, detune: 4, strike: -40, hnoise: 70, knoise: 60, rnoise: 60, distance: 12, air: 10, width: 70, serial: 99 } },
];

export interface Preset { readonly name: string; readonly note: string; readonly values: Readonly<Record<string, number>> }
const BASE: Readonly<Record<string, number>> = Object.fromEntries(Object.entries(DEFAULTS).filter(([id]) => !NOT_IN_PRESETS.has(id)));
export const PRESETS: readonly Preset[] = RAW.map((p) => ({ name: p.name, note: p.note, values: { ...BASE, ...p.values } }));

/** The preset these values match exactly, if any. */
export function matchPreset(values: Readonly<Record<string, number>>): Preset | null {
  return PRESETS.find((p) => Object.entries(p.values).every(([id, v]) => Math.abs((values[id] ?? NaN) - v) < 1e-6)) ?? null;
}
