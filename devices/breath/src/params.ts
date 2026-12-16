import { AGE_PARAM, IDENTITY_PARAM, PERFORMER_PARAM, QUALITY_PARAM, RECORDING_PARAMS, VARIATION_FX, type NoteFxSpec, type PageSpec, type ParamSpec } from '@wubl/device';
import { MODELS } from './models.ts';

/**
 * BREATH's controls, laid out as LI-001 §9.8 asks: CHARACTER first, RECORD and ADVANCED last (§5), the
 * instrument's own pages between them, and a PLAYER page for the performer and the output.
 *
 * MODEL chooses a whole instrument. The pages that describe the instrument are relative to it: a bipolar
 * control at 0 means "as this instrument was built", so each factory model is complete from one control,
 * and moving any other control means "this instrument, but…". Ids are permanent.
 */

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const rel = (id: string, name: string): ParamSpec => ({ id, name, min: -100, max: 100, default: 0, unit: '%' });

export const params: readonly ParamSpec[] = [
  // CHARACTER (§5.1)
  pct('warmth', 'WARMTH', 50),
  pct('touch', 'TOUCH', 50),
  pct('life', 'LIFE', 40),
  pct('body', 'BODY', 50),
  // BREATH (§9.4, §9.7): the principal continuous control is PRESSURE.
  { id: 'pressure', name: 'PRESSURE', min: 0, max: 200, default: 100, unit: '%' },
  rel('flow', 'FLOW'),
  pct('breathy', 'AIR', 30),
  pct('support', 'SUPPORT', 60),
  // EXCITER (§9.2): the reed or the jet and the embouchure around it.
  rel('reed', 'REED/JET'),
  rel('tension', 'TENSION'),
  rel('opening', 'OPENING'),
  rel('edge', 'EDGE'),
  // BORE (§9.5)
  { id: 'length', name: 'LENGTH', min: -50, max: 50, default: 0, unit: 'ct' },
  rel('shape', 'SHAPE'),
  rel('loss', 'LOSS'),
  rel('bell', 'BELL'),
  // EXPRESSION (§9.7)
  pct('vibrato', 'VIBRATO', 35),
  { id: 'rate', name: 'RATE', min: 3, max: 8, default: 5.2, unit: 'Hz' },
  { id: 'delay', name: 'DELAY', min: 0, max: 1500, default: 350, unit: 'ms' },
  pct('legato', 'LEGATO', 50),
  // MECHANICS (§9.6)
  pct('tongue', 'TONGUE', 50),
  pct('keys', 'KEYS', 40),
  pct('inhale', 'INHALE', 25),
  pct('release', 'RELEASE', 40),
  // RECORD (§5.2)
  ...RECORDING_PARAMS,
  // ADVANCED (§5.3)
  { id: 'model', name: 'MODEL', min: 0, max: MODELS.length - 1, default: 2, step: 1, options: MODELS.map((m) => m.name) },
  IDENTITY_PARAM,
  AGE_PARAM,
  QUALITY_PARAM,
  // PLAYER
  PERFORMER_PARAM,
  { id: 'tune', name: 'A4', min: 415, max: 466, default: 440, unit: 'Hz' },
  { id: 'volume', name: 'VOLUME', min: -24, max: 12, default: 0, unit: 'dB' },
];

export const pages: readonly PageSpec[] = [
  { name: 'CHARACTER', params: ['warmth', 'touch', 'life', 'body'] },
  { name: 'BREATH', params: ['pressure', 'flow', 'breathy', 'support'] },
  { name: 'EXCITER', params: ['reed', 'tension', 'opening', 'edge'] },
  { name: 'BORE', params: ['length', 'shape', 'loss', 'bell'] },
  { name: 'EXPRESSION', params: ['vibrato', 'rate', 'delay', 'legato'] },
  { name: 'MECHANICS', params: ['tongue', 'keys', 'inhale', 'release'] },
  { name: 'RECORD', params: ['distance', 'position', 'width', 'air'] },
  { name: 'ADVANCED', params: ['model', 'identity', 'age', 'quality'] },
  { name: 'PLAYER', params: ['performer', 'tune', 'volume'] },
];

/**
 * Articulations (§9.6, §6.1, §14.2): AUT infers one from the playing. TNG tongued, LEG slurred from the
 * note before, STC staccato (a crisp tongue and a tongue-stopped release), BRT a breath attack (no
 * tongue), ACC accented, FLT flutter-tongued.
 */
export const ART_OPTIONS = ['AUT', 'TNG', 'LEG', 'STC', 'BRT', 'ACC', 'FLT'] as const;
export type Art = (typeof ART_OPTIONS)[number];
export const ART_NAMES: Readonly<Record<Exclude<Art, 'AUT'>, string>> = { TNG: 'tongued', LEG: 'legato', STC: 'staccato', BRT: 'breath', ACC: 'accent', FLT: 'flutter' };

/** Per-note effects: articulation, breath pressure (relative), vibrato (relative), the variation seed. */
export const noteFx: readonly NoteFxSpec[] = [
  { id: 'art', name: 'ART', min: 0, max: ART_OPTIONS.length - 1, default: 0, step: 1, options: ART_OPTIONS },
  { id: 'prs', name: 'PRS', min: -100, max: 100, default: 0, unit: '%' },
  { id: 'vib', name: 'VIB', min: -100, max: 100, default: 0, unit: '%' },
  VARIATION_FX,
];

export const DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(params.map((p) => [p.id, p.default]));
