import { AGE_PARAM, IDENTITY_PARAM, PERFORMER_PARAM, QUALITY_PARAM, RECORDING_PARAMS, VARIATION_FX, type NoteFxSpec, type PageSpec, type ParamSpec } from '@wubl/device';
import { MODELS } from './models.ts';

/**
 * GUT's controls, laid out as LI-001 §10.12 asks: CHARACTER first, RECORD and ADVANCED last (§5), the
 * instrument's own pages between them, and one PLAYER page for the performer and the output.
 *
 * MODEL chooses a whole instrument (construction, strings, body, pickups, the way it is played). Every
 * page that describes the instrument is relative to that model: a bipolar control at 0, an enum at MODEL
 * or AUTO, means "as this instrument was built". So the eleven factory models are complete instruments
 * from one control, and moving any other control means "this instrument, but…". Ids are permanent.
 */

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const rel = (id: string, name: string): ParamSpec => ({ id, name, min: -100, max: 100, default: 0, unit: '%' });

export const MATERIALS = ['MODEL', 'GUT', 'NYLON', 'FLAT', 'ROUND', 'STEEL', 'SILK', 'SYNTH'] as const;
export const PICKUPS = ['MODEL', 'NONE', 'PIEZO', 'SINGLE', 'SPLIT', 'DUAL'] as const;
/** Playing methods (§10.5). AUTO: the model's own, with inference. */
export const ARTICS = ['AUTO', 'FINGER', 'THUMB', 'PICK', 'NAIL', 'PIZZ', 'SLAP', 'POP', 'PALM', 'HARM'] as const;

export const params: readonly ParamSpec[] = [
  // CHARACTER (§5.1)
  pct('warmth', 'WARMTH', 50),
  pct('touch', 'TOUCH', 50),
  pct('life', 'LIFE', 40),
  pct('body', 'BODY', 50),
  // PLUCK
  rel('pluck', 'POSITION'),
  pct('force', 'FORCE', 50),
  rel('pick', 'PICK'),
  pct('angle', 'ANGLE', 30),
  // STRING
  { id: 'material', name: 'MATERIAL', min: 0, max: MATERIALS.length - 1, default: 0, step: 1, options: MATERIALS },
  rel('tension', 'TENSION'),
  rel('strage', 'AGE'),
  rel('damping', 'DAMPING'),
  // RESONATE
  rel('bridge', 'BRIDGE'),
  rel('wood', 'WOOD'),
  rel('cavity', 'CAVITY'),
  pct('sympathy', 'SYMPATHY', 35),
  // PICKUP
  { id: 'pickup', name: 'TYPE', min: 0, max: PICKUPS.length - 1, default: 0, step: 1, options: PICKUPS },
  rel('pupos', 'POSITION'),
  rel('blend', 'BLEND'),
  rel('tone', 'TONE'),
  // TECHNIQUE
  { id: 'artic', name: 'ARTIC', min: 0, max: ARTICS.length - 1, default: 0, step: 1, options: ARTICS },
  { id: 'slide', name: 'SLIDE', min: 15, max: 600, default: 90, curve: 'exp', unit: 'ms' },
  pct('mute', 'MUTE', 0),
  pct('legato', 'LEGATO', 50),
  // HAND
  { id: 'fingers', name: 'FINGERS', min: 0, max: 3, default: 0, step: 1, options: ['AUTO', 'ONE', 'TWO', 'THREE'] },
  { id: 'strum', name: 'STRUM', min: 0, max: 150, default: 0, unit: 'ms' },
  { id: 'dir', name: 'DIR', min: 0, max: 2, default: 0, step: 1, options: ['AUTO', 'DOWN', 'UP'] },
  pct('grip', 'GRIP', 50),
  // MECHANIC (§10.9)
  pct('squeak', 'SQUEAK', 50),
  pct('fret', 'FRET', 50),
  pct('release', 'RELEASE', 50),
  pct('contact', 'CONTACT', 50),
  // RECORD (§5.2)
  ...RECORDING_PARAMS,
  // ADVANCED (§5.3)
  { id: 'model', name: 'MODEL', min: 0, max: MODELS.length - 1, default: 0, step: 1, options: MODELS.map((m) => m.name) },
  IDENTITY_PARAM,
  AGE_PARAM,
  QUALITY_PARAM,
  // PLAYER
  PERFORMER_PARAM,
  { id: 'strings', name: 'STRINGS', min: 0, max: 1, default: 0, step: 1, options: ['PHYSICAL', 'FREE'] },
  { id: 'tune', name: 'A4', min: 415, max: 466, default: 440, unit: 'Hz' },
  { id: 'volume', name: 'VOLUME', min: -24, max: 12, default: 0, unit: 'dB' },
];

export const pages: readonly PageSpec[] = [
  { name: 'CHARACTER', params: ['warmth', 'touch', 'life', 'body'] },
  { name: 'PLUCK', params: ['pluck', 'force', 'pick', 'angle'] },
  { name: 'STRING', params: ['material', 'tension', 'strage', 'damping'] },
  { name: 'RESONATE', params: ['bridge', 'wood', 'cavity', 'sympathy'] },
  { name: 'PICKUP', params: ['pickup', 'pupos', 'blend', 'tone'] },
  { name: 'TECHNIQUE', params: ['artic', 'slide', 'mute', 'legato'] },
  { name: 'HAND', params: ['fingers', 'strum', 'dir', 'grip'] },
  { name: 'MECHANIC', params: ['squeak', 'fret', 'release', 'contact'] },
  { name: 'RECORD', params: ['distance', 'position', 'width', 'air'] },
  { name: 'ADVANCED', params: ['model', 'identity', 'age', 'quality'] },
  { name: 'PLAYER', params: ['performer', 'strings', 'tune', 'volume'] },
];

/** Per-note articulations (§6.1, §10.10, §14.2): AUT infers from the playing. */
export const ART_OPTIONS = ['AUT', 'FNG', 'THM', 'PCK', 'NAL', 'PIZ', 'SLP', 'POP', 'PLM', 'HRM', 'HAM', 'PUL', 'SLD', 'DED'] as const;
export type Art = (typeof ART_OPTIONS)[number];

/** Per-note effects: articulation, the string (1 is the highest), the plucking point, the finger, the strum direction, the variation seed. */
export const noteFx: readonly NoteFxSpec[] = [
  { id: 'art', name: 'ART', min: 0, max: ART_OPTIONS.length - 1, default: 0, step: 1, options: ART_OPTIONS },
  { id: 'str', name: 'STR', min: 0, max: 6, default: 0, step: 1 },
  { id: 'pos', name: 'POS', min: -50, max: 50, default: 0, unit: '%' },
  { id: 'fgr', name: 'FGR', min: 0, max: 4, default: 0, step: 1, options: ['AUT', 'P', 'I', 'M', 'A'] },
  { id: 'dir', name: 'DIR', min: 0, max: 2, default: 0, step: 1, options: ['AUT', 'DN', 'UP'] },
  VARIATION_FX,
];

export const DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(params.map((p) => [p.id, p.default]));
