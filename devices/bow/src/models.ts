/**
 * The instruments of BOW (LI-001 §8.1): four families of the violin family, and the eight models built
 * from them. Every number here is a published measurement or a standard dimension, rounded; the
 * sources are listed in devices/bow/README.md.
 *
 * - Open strings: violin G3 D4 A4 E5, viola C3 G3 D4 A4, cello C2 G2 D3 A3, double bass E1 A1 D2 G2
 *   (sounding pitch: the bass is written an octave higher; BOW takes the pitch it should sound).
 * - Body: the signature modes (Bissinger; Jansson; Curtin): the cavity (A0), the two main corpus
 *   modes (B1−, B1+) and the ones above them, with Q of 15–40, and the "bridge hill" (the bridge's
 *   rocking resonance on the top: about 2.5 kHz on a violin, lower on the larger instruments).
 * - Bows: hair length about 65 cm (violin), 64 (viola), 62 (cello), 58 (bass, French).
 * - Bow–bridge distance: about 1/10 of the string at mezzo-forte; players move between 1/25 (near the
 *   bridge) and 1/4 (over the fingerboard) (Schelleng; Askenfelt).
 */
import type { BodyMode } from '@wubl/device';

export type FamilyId = 'violin' | 'viola' | 'cello' | 'bass';

export interface Family {
  readonly id: FamilyId;
  /** Open strings, lowest first (MIDI, sounding). */
  readonly strings: readonly number[];
  /** Lowest and highest notes it plays; the comfortable span a section part stays in. */
  readonly lowest: number;
  readonly highest: number;
  readonly comfortable: readonly [number, number];
  /** Semitones above each open string a player reaches before shifting to the next string is clearly better. */
  readonly reach: readonly number[];
  /** Bow hair length, metres. */
  readonly bow: number;
  /** Body modes (cavity first, then by importance) and the bridge hill. */
  readonly body: readonly BodyMode[];
  readonly bridgeHz: number;
  /** Where the radiated spectrum rolls off, Hz. */
  readonly topHz: number;
  /** Radiating size, metres (for `Radiator`). */
  readonly size: number;
  /** Free decay of an open string, seconds, at the lowest string (higher strings decay faster). */
  readonly t60: number;
  /** Normal bow–bridge distance (fraction of the open string). */
  readonly beta: number;
  /** Typical vibrato rate (Hz) and peak extent at full VIBRATO (cents). */
  readonly vibRate: number;
  readonly vibCents: number;
  /** Output trim so a mezzo-forte note reads about as loud across the family. */
  readonly level: number;
}

const q = (hz: number, Q: number, gain: number): BodyMode => ({ hz, t60: (2.2 * Q) / hz, gain });

export const FAMILIES: Readonly<Record<FamilyId, Family>> = {
  violin: {
    id: 'violin', strings: [55, 62, 69, 76], lowest: 55, highest: 103, comfortable: [55, 93], reach: [9, 9, 9, 27],
    bow: 0.65, bridgeHz: 2600, topHz: 7000, size: 0.18, t60: 1.6, beta: 0.09, vibRate: 6.0, vibCents: 32, level: 0.9,
    // A0 275, CBR 405, B1− 470, B1+ 540, then the denser corpus modes.
    body: [q(275, 22, 0.55), q(470, 30, 0.9), q(540, 28, 1), q(405, 35, 0.35), q(650, 30, 0.45), q(820, 28, 0.4), q(1000, 25, 0.35), q(1250, 22, 0.3), q(1600, 20, 0.28), q(2050, 18, 0.25), q(2500, 15, 0.3), q(3100, 15, 0.2), q(3700, 15, 0.15), q(4400, 15, 0.12), q(5200, 15, 0.1), q(6000, 15, 0.08)],
  },
  viola: {
    id: 'viola', strings: [48, 55, 62, 69], lowest: 48, highest: 93, comfortable: [48, 84], reach: [9, 9, 9, 24],
    bow: 0.64, bridgeHz: 2000, topHz: 6000, size: 0.21, t60: 1.9, beta: 0.095, vibRate: 5.7, vibCents: 32, level: 1,
    // Acoustically undersized: A0 230, B1− 350, B1+ 455 sit high relative to the C string.
    body: [q(230, 22, 0.6), q(350, 30, 0.85), q(455, 28, 1), q(330, 35, 0.3), q(560, 30, 0.45), q(700, 28, 0.4), q(880, 25, 0.35), q(1100, 22, 0.3), q(1400, 20, 0.28), q(1750, 18, 0.25), q(2050, 15, 0.3), q(2600, 15, 0.2), q(3100, 15, 0.15), q(3700, 15, 0.12), q(4400, 15, 0.1), q(5000, 15, 0.08)],
  },
  cello: {
    id: 'cello', strings: [36, 43, 50, 57], lowest: 36, highest: 84, comfortable: [36, 72], reach: [7, 7, 7, 24],
    bow: 0.62, bridgeHz: 1000, topHz: 4500, size: 0.35, t60: 3.0, beta: 0.1, vibRate: 5.5, vibCents: 30, level: 1.1,
    // A0 100, B1− 145, B1+ 180 (the wolf region, E3–F♯3), then 290, 420, …
    body: [q(100, 20, 0.6), q(145, 28, 0.85), q(180, 30, 1), q(290, 28, 0.55), q(420, 25, 0.45), q(570, 25, 0.4), q(780, 22, 0.35), q(1000, 20, 0.35), q(1250, 20, 0.3), q(1600, 18, 0.25), q(2000, 15, 0.22), q(2500, 15, 0.18), q(3100, 15, 0.14), q(3700, 15, 0.1), q(4400, 15, 0.08), q(5200, 15, 0.06)],
  },
  bass: {
    id: 'bass', strings: [28, 33, 38, 43], lowest: 28, highest: 67, comfortable: [28, 55], reach: [5, 5, 5, 17],
    bow: 0.58, bridgeHz: 650, topHz: 3000, size: 0.55, t60: 4.0, beta: 0.11, vibRate: 5.2, vibCents: 26, level: 1.25,
    // A0 60, B1− 95, B1+ 120, then 180, 260, …
    body: [q(60, 18, 0.6), q(95, 25, 0.85), q(120, 25, 1), q(180, 25, 0.55), q(260, 22, 0.45), q(350, 22, 0.4), q(470, 20, 0.35), q(620, 20, 0.3), q(800, 18, 0.28), q(1050, 16, 0.24), q(1350, 15, 0.2), q(1700, 15, 0.16), q(2100, 15, 0.12), q(2600, 15, 0.1), q(3200, 15, 0.07), q(3800, 15, 0.05)],
  },
};

export interface Model {
  /** Option label (≤ 8 characters). */
  readonly label: string;
  readonly title: string;
  /** Sections by family: how many players each, highest first (seating left to right). */
  readonly parts: readonly { readonly family: FamilyId; readonly players: number }[];
  /** Section width on stage, metres (the microphone pair's instrument size). */
  readonly stage: number;
  /** Players modelled physically per QUALITY tier (decisions are made for every player regardless). */
  readonly physical: { readonly sketch: number; readonly play: number; readonly render: number };
}

export const MODELS: readonly Model[] = [
  { label: 'VIOLIN', title: 'Solo violin', parts: [{ family: 'violin', players: 1 }], stage: 0.6, physical: { sketch: 1, play: 1, render: 1 } },
  { label: 'VIOLA', title: 'Solo viola', parts: [{ family: 'viola', players: 1 }], stage: 0.7, physical: { sketch: 1, play: 1, render: 1 } },
  { label: 'CELLO', title: 'Solo cello', parts: [{ family: 'cello', players: 1 }], stage: 1.2, physical: { sketch: 1, play: 1, render: 1 } },
  { label: 'BASS', title: 'Solo double bass', parts: [{ family: 'bass', players: 1 }], stage: 1.8, physical: { sketch: 1, play: 1, render: 1 } },
  { label: 'VLN SECT', title: 'Chamber violin section', parts: [{ family: 'violin', players: 4 }], stage: 3, physical: { sketch: 2, play: 4, render: 4 } },
  { label: 'VLA SECT', title: 'Chamber viola section', parts: [{ family: 'viola', players: 3 }], stage: 2.6, physical: { sketch: 2, play: 3, render: 3 } },
  { label: 'VC SECT', title: 'Chamber cello section', parts: [{ family: 'cello', players: 3 }], stage: 3, physical: { sketch: 2, play: 3, render: 3 } },
  {
    label: 'STRINGS', title: 'Full string section', stage: 9,
    parts: [{ family: 'violin', players: 4 }, { family: 'viola', players: 3 }, { family: 'cello', players: 3 }, { family: 'bass', players: 2 }],
    physical: { sketch: 4, play: 8, render: 12 },
  },
];

export const MODEL_LABELS = MODELS.map((m) => m.label);

/**
 * The sections of a model with PLAYERS applied: 0 keeps the model's own size; n spreads n players over
 * its families in the model's proportions (at least one each), so a solo model with PLAYERS 6 is a
 * section of six of that instrument.
 */
export function sections(model: Model, players: number): { family: Family; players: number }[] {
  const n = Math.round(players);
  const total = model.parts.reduce((s, p) => s + p.players, 0);
  if (!(n > 0) || n === total) return model.parts.map((p) => ({ family: FAMILIES[p.family], players: p.players }));
  const k = model.parts.length;
  const want = Math.max(n, k);
  const out = model.parts.map((p) => ({ family: FAMILIES[p.family], players: Math.max(1, Math.floor((p.players / total) * want)) }));
  let left = want - out.reduce((s, p) => s + p.players, 0);
  for (let i = 0; left > 0; i = (i + 1) % k, left--) out[i]!.players++;
  return out;
}

/** Physical players to render for `count` players at a tier, scaled from the model's own size. */
export function physicalPlayers(model: Model, count: number, tier: 'SKETCH' | 'PLAY' | 'RENDER'): number {
  const total = model.parts.reduce((s, p) => s + p.players, 0);
  const at = tier === 'SKETCH' ? model.physical.sketch : tier === 'RENDER' ? model.physical.render : model.physical.play;
  if (total <= 1) return tier === 'SKETCH' ? Math.min(count, 2) : tier === 'RENDER' ? count : Math.min(count, 8);
  return Math.max(1, Math.min(count, Math.round((at / total) * count)));
}
