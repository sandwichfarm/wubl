import { AGE_PARAM, IDENTITY_PARAM, PERFORMER_PARAM, QUALITY_PARAM, RECORDING_PARAMS, VARIATION_FX, type NoteFxSpec, type PageSpec, type ParamSpec } from '@wubl/device';
import { MODELS, MUTES } from './models.ts';
import { ONSETS } from './player.ts';

/**
 * BRASS's controls, as LI-001 §12.11 lays them out: CHARACTER first, then LIPS, BORE, EXPRESSION,
 * TECHNIQUE, BELL, PLAYER and SECTION, a MODE page for the performer and the output, RECORD and ADVANCED
 * last (§5). Labels are at most eight characters.
 *
 * MODEL chooses a whole instrument or section (§12.12). Controls that describe the instrument are
 * relative to it: at their default they mean "as this model is built and played" (a Distant Horn's bell
 * points away, a Night Trumpet has its Harmon mute in), and moving one means "this model, but…". Ids
 * are permanent.
 */

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const rel = (id: string, name: string): ParamSpec => ({ id, name, min: -100, max: 100, default: 0, unit: '%' });

export const ARTIC_OPTIONS = ['AUTO', 'AIR', 'SOFT', 'TONGUED', 'ACCENT', 'BREATH', 'LEGATO', 'DELAYED', 'UNSTABLE', 'IMMED', 'GLISS'] as const;
/** Per-note articulation (the `art` note fx): AUT infers it from the playing (§6.1). */
export const ART_OPTIONS = ['AUT', 'AIR', 'SFT', 'TNG', 'ACC', 'BTH', 'LEG', 'DLY', 'UNS', 'IMM', 'GLS'] as const;
if (ART_OPTIONS.length !== ONSETS.length + 1 || ARTIC_OPTIONS.length !== ONSETS.length + 1) throw new Error('articulation tables out of step');

export const params: readonly ParamSpec[] = [
  // CHARACTER (§5.1)
  pct('warmth', 'WARMTH', 50),
  pct('touch', 'TOUCH', 50),
  pct('life', 'LIFE', 40),
  pct('body', 'BODY', 40),
  // LIPS (§12.3)
  rel('tension', 'TENSION'),
  rel('pressure', 'PRESSURE'),
  rel('aperture', 'APERTURE'),
  pct('stable', 'STABLE', 70),
  // BORE (§12.4)
  rel('length', 'LENGTH'),
  rel('profile', 'PROFILE'),
  rel('loss', 'LOSS'),
  rel('flare', 'FLARE'),
  // EXPRESSION (§6.3)
  pct('dynamic', 'DYNAMIC', 100),
  pct('vibrato', 'VIBRATO', 0),
  { id: 'vibrate', name: 'VIB RATE', min: 2, max: 9, default: 5.2, unit: 'Hz' },
  { id: 'vibdel', name: 'VIB DEL', min: 0, max: 2000, default: 400, unit: 'ms' },
  // TECHNIQUE (§12.6, §12.7)
  { id: 'artic', name: 'ARTIC', min: 0, max: ARTIC_OPTIONS.length - 1, default: 0, step: 1, options: ARTIC_OPTIONS },
  pct('tongue', 'TONGUE', 50),
  { id: 'slur', name: 'SLUR', min: 10, max: 300, default: 45, curve: 'exp', unit: 'ms' },
  { id: 'slide', name: 'SLIDE', min: 25, max: 400, default: 100, curve: 'exp', unit: '%' },
  // BELL (§12.8)
  { id: 'mute', name: 'MUTE', min: 0, max: MUTES.length, default: 0, step: 1, options: ['MODEL', ...MUTES] },
  pct('depth', 'DEPTH', 100),
  pct('hand', 'HAND', 50),
  pct('axis', 'AXIS', 50),
  // PLAYER (§12.9)
  { id: 'reserve', name: 'RESERVE', min: 25, max: 200, default: 100, unit: '%' },
  pct('effort', 'EFFORT', 50),
  { id: 'inhale', name: 'INHALE', min: 25, max: 300, default: 100, curve: 'exp', unit: '%' },
  pct('recover', 'RECOVER', 50),
  // SECTION (§12.10)
  { id: 'players', name: 'PLAYERS', min: 0, max: 8, default: 0, step: 1, options: ['MODEL', '1', '2', '3', '4', '5', '6', '7', '8'] },
  pct('spread', 'SPREAD', 50),
  pct('sync', 'SYNC', 60),
  pct('tuning', 'TUNING', 35),
  // MODE
  PERFORMER_PARAM,
  { id: 'breaths', name: 'BREATHS', min: 0, max: 1, default: 0, step: 1, options: ['AUTO', 'WRITTEN'] },
  { id: 'tune', name: 'A4', min: 415, max: 466, default: 440, unit: 'Hz' },
  { id: 'volume', name: 'VOLUME', min: -24, max: 12, default: 0, unit: 'dB' },
  // RECORD (§5.2)
  ...RECORDING_PARAMS,
  // ADVANCED (§5.3)
  { id: 'model', name: 'MODEL', min: 0, max: MODELS.length - 1, default: 0, step: 1, options: MODELS.map((m) => m.name) },
  IDENTITY_PARAM,
  AGE_PARAM,
  QUALITY_PARAM,
];

export const pages: readonly PageSpec[] = [
  { name: 'CHARACTER', params: ['warmth', 'touch', 'life', 'body'] },
  { name: 'LIPS', params: ['tension', 'pressure', 'aperture', 'stable'] },
  { name: 'BORE', params: ['length', 'profile', 'loss', 'flare'] },
  { name: 'EXPRESSION', params: ['dynamic', 'vibrato', 'vibrate', 'vibdel'] },
  { name: 'TECHNIQUE', params: ['artic', 'tongue', 'slur', 'slide'] },
  { name: 'BELL', params: ['mute', 'depth', 'hand', 'axis'] },
  { name: 'PLAYER', params: ['reserve', 'effort', 'inhale', 'recover'] },
  { name: 'SECTION', params: ['players', 'spread', 'sync', 'tuning'] },
  { name: 'MODE', params: ['performer', 'breaths', 'tune', 'volume'] },
  { name: 'RECORD', params: ['distance', 'position', 'width', 'air'] },
  { name: 'ADVANCED', params: ['model', 'identity', 'age', 'quality'] },
];

/** Per-note effects: articulation, a dynamic offset, a tuning offset, the variation seed. */
export const noteFx: readonly NoteFxSpec[] = [
  { id: 'art', name: 'ART', min: 0, max: ART_OPTIONS.length - 1, default: 0, step: 1, options: ART_OPTIONS },
  { id: 'dyn', name: 'DYN', min: -50, max: 50, default: 0, unit: '%' },
  { id: 'tun', name: 'TUN', min: -50, max: 50, default: 0, unit: 'ct' },
  VARIATION_FX,
];

export const DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(params.map((p) => [p.id, p.default]));
export const SPEC: Readonly<Record<string, ParamSpec>> = Object.fromEntries(params.map((p) => [p.id, p]));
