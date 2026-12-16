import { DEFAULTS } from './params.ts';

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
];

export interface Preset { readonly name: string; readonly note: string; readonly values: Readonly<Record<string, number>> }
export const PRESETS: readonly Preset[] = RAW.map((p) => ({ name: p.name, note: p.note, values: { ...DEFAULTS, ...p.values } }));

/** The preset these values match exactly, if any. */
export function matchPreset(values: Readonly<Record<string, number>>): Preset | null {
  return PRESETS.find((p) => Object.entries(p.values).every(([id, v]) => Math.abs((values[id] ?? NaN) - v) < 1e-6)) ?? null;
}
