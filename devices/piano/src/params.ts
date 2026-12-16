import { QUALITY_PARAM, VARIATION_FX, type NoteFxSpec, type PageSpec, type ParamSpec } from '@wubl/device';
import { ROOTS, TEMPERAMENTS } from './scale.ts';

/**
 * The first six pages are expressive (what a player or producer reaches for); the last four expose
 * the physics underneath. Every one is a plain parameter, so all of it can be automated, p-locked
 * per step, MIDI-learned (CC64 → SUSTAIN, CC66 → SOSTENUTO, CC67 → UNA CORDA) and moved by an agent.
 */

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });

export const params: readonly ParamSpec[] = [
  // CHARACTER
  pct('felt', 'FELT', 0),
  pct('warmth', 'WARMTH', 45),
  pct('age', 'AGE', 15),
  pct('intimacy', 'INTIMACY', 30),
  // STRINGS
  { id: 'unison', name: 'UNISON', min: 0, max: 30, default: 1.2, unit: 'ct' },
  { id: 'detune', name: 'DETUNE', min: 0, max: 30, default: 0.6, unit: 'ct' },
  { id: 'stretch', name: 'STRETCH', min: 0, max: 200, default: 100, unit: '%' },
  { id: 'decay', name: 'DECAY', min: 25, max: 400, default: 100, curve: 'exp', unit: '%' },
  // BODY
  pct('wood', 'WOOD', 50),
  pct('res', 'RESONANCE', 45),
  pct('size', 'SIZE', 100),
  pct('bloom', 'BLOOM', 50),
  // MECHANICS
  pct('hnoise', 'HAMMER', 35),
  pct('knoise', 'KEYS', 25),
  pct('pnoise', 'PEDAL', 30),
  pct('rnoise', 'RELEASE', 30),
  // PERFORMANCE
  { id: 'touch', name: 'TOUCH', min: -100, max: 100, default: 0, unit: '%' },
  { id: 'dyn', name: 'DYNAMICS', min: 12, max: 60, default: 30, unit: 'dB' },
  pct('vary', 'VARIATION', 0),
  pct('pedal', 'SUSTAIN', 0),
  // RECORDING
  pct('distance', 'DISTANCE', 35),
  pct('width', 'WIDTH', 70),
  pct('position', 'POSITION', 0),
  pct('air', 'AIR', 20),
  // PEDALS
  pct('soft', 'UNA CORDA', 0),
  { id: 'sost', name: 'SOSTENUTO', min: 0, max: 1, default: 0, step: 1, options: ['UP', 'DOWN'] },
  { id: 'damper', name: 'DAMPER TIME', min: 20, max: 800, default: 110, curve: 'exp', unit: 'ms' },
  pct('halfp', 'HALF PEDAL', 50),
  // TUNING
  { id: 'tune', name: 'A4', min: 415, max: 466, default: 440, unit: 'Hz' },
  { id: 'temper', name: 'TEMPERAMENT', min: 0, max: TEMPERAMENTS.length - 1, default: 0, step: 1, options: TEMPERAMENTS },
  { id: 'root', name: 'TEMPER KEY', min: 0, max: 11, default: 0, step: 1, options: ROOTS },
  { id: 'stiff', name: 'STIFFNESS', min: 0, max: 200, default: 100, unit: '%' },
  // VOICING
  pct('lid', 'LID', 100),
  { id: 'strike', name: 'STRIKE POINT', min: -50, max: 50, default: 0, unit: '%' },
  pct('hfdamp', 'HF DAMPING', 50),
  { id: 'timing', name: 'TIME VARIATION', min: 0, max: 40, default: 0, unit: 'ms' },
  // OUTPUT
  { id: 'volume', name: 'VOLUME', min: -24, max: 12, default: 0, unit: 'dB' },
  { id: 'poly', name: 'VOICES', min: 8, max: 64, default: 48, step: 1 },
  { id: 'serial', name: 'SERIAL NO', min: 0, max: 99, default: 0, step: 1 },
  // QUALITY (LI-001 §16.1): how much acoustic detail is computed, never what is played. Not part of a preset.
  { ...QUALITY_PARAM },
];

export const pages: readonly PageSpec[] = [
  { name: 'CHARACTER', params: ['felt', 'warmth', 'age', 'intimacy'] },
  { name: 'STRINGS', params: ['unison', 'detune', 'stretch', 'decay'] },
  { name: 'BODY', params: ['wood', 'res', 'size', 'bloom'] },
  { name: 'MECHANICS', params: ['hnoise', 'knoise', 'pnoise', 'rnoise'] },
  { name: 'PERFORMANCE', params: ['touch', 'dyn', 'vary', 'pedal'] },
  { name: 'RECORDING', params: ['distance', 'width', 'position', 'air'] },
  { name: 'PEDALS', params: ['soft', 'sost', 'damper', 'halfp'] },
  { name: 'TUNING', params: ['tune', 'temper', 'root', 'stiff'] },
  { name: 'VOICING', params: ['lid', 'strike', 'hfdamp', 'timing'] },
  { name: 'OUTPUT', params: ['volume', 'poly', 'serial', 'quality'] },
];

/** Per-note variation a sequence can program note by note (tracker columns, step lanes). */
export const noteFx: readonly NoteFxSpec[] = [
  { id: 'hrd', name: 'HRD', min: -100, max: 100, default: 0, unit: '%' },
  { id: 'tun', name: 'TUN', min: -100, max: 100, default: 0, unit: 'ct' },
  { id: 'pos', name: 'POS', min: -50, max: 50, default: 0, unit: '%' },
  // An explicit variation seed for this note (0: derived from its place in the phrase).
  { ...VARIATION_FX },
];

/** Parameters a factory piano does not set: they describe the session, not the instrument. */
export const NOT_IN_PRESETS: ReadonlySet<string> = new Set(['quality']);

export const DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(params.map((p) => [p.id, p.default]));
