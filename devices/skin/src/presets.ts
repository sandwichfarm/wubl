import { KITS } from './kits.ts';
import { DEFAULTS } from './params.ts';

/**
 * The factory kits (§11.18) as complete presets: each picks its MODEL (the physical kit) and sets the
 * drummer and the microphones to match. Loading one sets every parameter, the rest to their defaults.
 * Each has its own IDENTITY: another physical kit of the same make, not a filter on one.
 */
const RAW: Readonly<Record<string, Record<string, number>>> = {
  'SMALL HOURS': { pocket: 55, swing: 30, energy: 35, movement: 60, warmth: 62, mic_room: 50, br_press: 45, br_speed: 45, identity: 7 },
  'TIMBER': { pocket: 30, energy: 40, warmth: 70, body: 70, mic_room: 50, sh_shell: 10, identity: 13 },
  'BLACK ROOM': { pocket: 20, energy: 60, warmth: 60, mic_room: 20, mic_close: 85, mic_bleed: 25, distance: 15, air: 10, identity: 21 },
  'DUST & SKIN': { identity: 42 },
  'CHAMBER': { pocket: 10, energy: 40, movement: 35, distance: 60, mic_room: 70, air: 45, accent: 35, identity: 3 },
  'LOOSE POCKET': { pocket: 80, swing: 12, movement: 70, life: 65, energy: 55, rebound: 70, identity: 64 },
  'FEATHER': { pocket: 35, energy: 25, touch: 30, warmth: 58, sh_grains: 35, sh_force: 35, br_press: 35, br_spread: 65, identity: 11 },
  'OLD STUDIO': { age: 75, warmth: 65, pocket: 45, mic_bleed: 60, width: 40, identity: 58 },
  'RIVERBED': { pocket: 45, swing: 18, energy: 45, sh_grains: 70, sh_shell: 5, warmth: 60, identity: 29 },
  'WIDE KIT': { distance: 55, width: 85, air: 45, mic_room: 65, mic_oh: 85, pocket: 30, identity: 77 },
  'SOFT HANDS': { pocket: 40, energy: 40, touch: 20, warmth: 60, life: 60, identity: 90 },
};

export interface Preset { readonly name: string; readonly note: string; readonly values: Readonly<Record<string, number>> }
export const PRESETS: readonly Preset[] = KITS.map((k, i) => ({ name: k.name, note: k.note, values: { ...DEFAULTS, ...(RAW[k.name] ?? {}), model: i } }));

/** The preset these values match exactly, if any. */
export function matchPreset(values: Readonly<Record<string, number>>): Preset | null {
  return PRESETS.find((p) => Object.entries(p.values).every(([id, v]) => Math.abs((values[id] ?? NaN) - v) < 1e-6)) ?? null;
}
