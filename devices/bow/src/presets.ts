import { DEFAULTS } from './params.ts';

/**
 * Factory instruments (§8.1): the solo instruments and sections, then a few players and rooms. Each is
 * written as changes from the defaults, and loading one sets every parameter, so a preset is always a
 * complete instrument. IDENTITY differs between them on purpose: each is its own instrument and player.
 */
const RAW: readonly { name: string; note: string; values: Record<string, number> }[] = [
  { name: 'SOLO CELLO', note: 'A concert cello, close enough to hear the bow.', values: {} },
  { name: 'SOLO VIOLIN', note: 'A bright, singing violin in a small hall.', values: { model: 0, identity: 7, vibrato: 50, distance: 25 } },
  { name: 'SOLO VIOLA', note: 'A dark viola, more body than brilliance.', values: { model: 1, identity: 19, warmth: 62, body: 62 } },
  { name: 'DOUBLE BASS', note: 'An orchestral bass: weight, grain and a slow speaking bow.', values: { model: 3, identity: 5, vibrato: 30, body: 60, distance: 35 } },
  { name: 'CHAMBER VLN', note: 'Four violins: four players, one phrase.', values: { model: 4, identity: 23, distance: 40, air: 35 } },
  { name: 'CHAMBER VLA', note: 'Three violas.', values: { model: 5, identity: 29, distance: 40, air: 35, warmth: 58 } },
  { name: 'CHAMBER VC', note: 'Three cellos.', values: { model: 6, identity: 31, distance: 40, air: 35 } },
  { name: 'STRINGS', note: 'A full section from violins to basses, divisi by range, from the hall.', values: { model: 7, identity: 37, distance: 55, air: 50, spread: 75 } },
  { name: 'BAROQUE', note: 'Gut-like strings, little vibrato, light bow near the fingerboard.', values: { warmth: 66, vibrato: 12, vibdelay: 600, bowpos: 62, pressure: 40, rosin: 35, tension: 40, identity: 11 } },
  { name: 'ROMANTIC', note: 'Wide, late vibrato, a heavy bow, every slide taken.', values: { vibrato: 75, vibdelay: 420, pressure: 62, slide: 70, legato: 75, life: 60, identity: 13 } },
  { name: 'GLASSY', note: 'Sul ponticello and fast, light strokes: the bridge sings.', values: { bowpos: 15, pressure: 35, speed: 70, warmth: 25, vibrato: 20, identity: 17 } },
  { name: 'SCRATCHY', note: 'Too much bow weight, rough rosin: past the top of the window.', values: { pressure: 92, rosin: 85, speed: 35, warmth: 40, identity: 3 } },
];

export interface Preset { readonly name: string; readonly note: string; readonly values: Readonly<Record<string, number>> }
export const PRESETS: readonly Preset[] = RAW.map((p) => ({ name: p.name, note: p.note, values: { ...DEFAULTS, ...p.values } }));

/** The preset these values match exactly, if any. */
export function matchPreset(values: Readonly<Record<string, number>>): Preset | null {
  return PRESETS.find((p) => Object.entries(p.values).every(([id, v]) => Math.abs((values[id] ?? NaN) - v) < 1e-6)) ?? null;
}
