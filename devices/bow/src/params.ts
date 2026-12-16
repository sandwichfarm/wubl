import { AGE_PARAM, IDENTITY_PARAM, PERFORMER_PARAM, QUALITY_PARAM, RECORDING_PARAMS, VARIATION_FX, type NoteFxSpec, type PageSpec, type ParamSpec } from '@wubl/device';
import { MODEL_LABELS } from './models.ts';

/**
 * The pages of chapter 8.9, with the shared CHARACTER first and RECORD and ADVANCED last (§5). Every
 * control is a plain parameter, so all of it can be automated (DYNAMIC and VIBRATO are the expression
 * lanes), p-locked per step, MIDI-learned and moved by an agent.
 */

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });

/** Articulations (§8.7), in the order of the ARTIC param and the ART note fx. */
export const ARTICULATIONS = ['AUTO', 'ARCO', 'LEGATO', 'DETACHE', 'STACC', 'SPICC', 'TREMOLO', 'PIZZ', 'MARCATO', 'HARMONIC', 'TASTO', 'PONT'] as const;
export type Articulation = (typeof ARTICULATIONS)[number];
/** The names §13.1 uses for them. */
export const ARTICULATION_NAMES: readonly string[] = ['auto', 'arco', 'legato', 'detache', 'staccato', 'spiccato', 'tremolo', 'pizzicato', 'marcato', 'harmonic', 'sulTasto', 'sulPonticello'];

export const params: readonly ParamSpec[] = [
  // CHARACTER (§5.1)
  pct('warmth', 'WARMTH', 50),
  pct('touch', 'TOUCH', 50),
  pct('life', 'LIFE', 50),
  pct('body', 'BODY', 55),
  // BOW (§8.3)
  pct('speed', 'SPEED', 50),
  pct('pressure', 'PRESSURE', 50),
  pct('bowpos', 'POSITION', 50),
  pct('rosin', 'ROSIN', 50),
  // STRING
  pct('tension', 'TENSION', 50),
  pct('damping', 'DAMPING', 40),
  pct('bridge', 'BRIDGE', 50),
  pct('ring', 'RING', 45),
  // EXPRESSION (§6.3, §8.6): the lanes to automate
  pct('dynamic', 'DYNAMIC', 70),
  pct('vibrato', 'VIBRATO', 45),
  { id: 'vibrate', name: 'VIB RATE', min: 4, max: 8, default: 5.6, unit: 'Hz' },
  { id: 'vibdelay', name: 'VIB DEL', min: 0, max: 1500, default: 280, unit: 'ms' },
  // TECHNIQUE (§8.4, §8.5, §8.7)
  { id: 'artic', name: 'ARTIC', min: 0, max: ARTICULATIONS.length - 1, default: 0, step: 1, options: [...ARTICULATIONS] },
  pct('legato', 'LEGATO', 60),
  pct('slide', 'SLIDE', 25),
  { id: 'bowdir', name: 'BOW DIR', min: 0, max: 2, default: 0, step: 1, options: ['AUTO', 'DOWN', 'UP'] },
  // ENSEMBLE (§8.8)
  { id: 'players', name: 'PLAYERS', min: 0, max: 16, default: 0, step: 1, options: ['AUTO', ...Array.from({ length: 16 }, (_, i) => String(i + 1))] },
  pct('spread', 'SPREAD', 60),
  pct('sync', 'SYNC', 55),
  pct('tuning', 'TUNING', 35),
  // PLAYER (§13.2)
  PERFORMER_PARAM,
  { id: 'volume', name: 'VOLUME', min: -24, max: 12, default: 0, unit: 'dB' },
  // RECORD (§5.2)
  ...RECORDING_PARAMS,
  // ADVANCED (§5.3)
  { id: 'model', name: 'MODEL', min: 0, max: MODEL_LABELS.length - 1, default: 2, step: 1, options: MODEL_LABELS },
  IDENTITY_PARAM,
  AGE_PARAM,
  QUALITY_PARAM,
];

export const pages: readonly PageSpec[] = [
  { name: 'CHARACTER', params: ['warmth', 'touch', 'life', 'body'] },
  { name: 'BOW', params: ['speed', 'pressure', 'bowpos', 'rosin'] },
  { name: 'STRING', params: ['tension', 'damping', 'bridge', 'ring'] },
  { name: 'EXPRESSION', params: ['dynamic', 'vibrato', 'vibrate', 'vibdelay'] },
  { name: 'TECHNIQUE', params: ['artic', 'legato', 'slide', 'bowdir'] },
  { name: 'ENSEMBLE', params: ['players', 'spread', 'sync', 'tuning'] },
  { name: 'PLAYER', params: ['performer', 'volume'] },
  { name: 'RECORD', params: ['distance', 'position', 'width', 'air'] },
  { name: 'ADVANCED', params: ['model', 'identity', 'age', 'quality'] },
];

/** Per-note instructions (§6.2 over the current protocol's note fx, §14.2). */
export const noteFx: readonly NoteFxSpec[] = [
  { id: 'art', name: 'ART', min: 0, max: ARTICULATIONS.length - 1, default: 0, step: 1, options: [...ARTICULATIONS] },
  { id: 'dir', name: 'DIR', min: 0, max: 2, default: 0, step: 1, options: ['AUTO', 'DOWN', 'UP'] },
  { id: 'str', name: 'STR', min: 0, max: 4, default: 0, step: 1, options: ['AUTO', 'I', 'II', 'III', 'IV'] },
  { id: 'sld', name: 'SLD', min: 0, max: 2, default: 0, step: 1, options: ['AUTO', 'NO', 'YES'] },
  { id: 'pos', name: 'POS', min: -50, max: 50, default: 0, unit: '%' },
  VARIATION_FX,
];

export const DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(params.map((p) => [p.id, p.default]));
