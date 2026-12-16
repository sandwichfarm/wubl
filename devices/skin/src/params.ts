import { AGE_PARAM, IDENTITY_PARAM, PERFORMER_PARAM, QUALITY_PARAM, RECORDING_PARAMS, VARIATION_FX, type NoteFxSpec, type PageSpec, type ParamSpec } from '@wubl/device';
import { KITS } from './kits.ts';

/**
 * The voices, from note 36 (§11.16). The first eight are `drums`' order, so a drum pattern moves across
 * unchanged; the names are what `write_pattern` rows and the studio's step editor use.
 */
export const VOICES = [
  'KICK', 'SNARE', 'CH', 'OH', 'CLAP', 'RIM', 'TOM', 'PERC',
  'PH', 'MTOM', 'HTOM', 'RIDE', 'CRASH', 'SHAKER', 'BRUSH', 'SWEEP', 'FRAME', 'WOOD', 'TAMB', 'SWELL',
] as const;
export type Voice = (typeof VOICES)[number];
export const BASE = 36;
export const V = Object.fromEntries(VOICES.map((v, i) => [v, i])) as Record<Voice, number>;

/** Articulations a note can ask for through the `ART` note fx (§11.6, §11.8, §11.9, §11.5). */
export const ARTICULATIONS = [
  'AUTO', 'CENTRE', 'OFFCTR', 'EDGE', 'RIMSHOT', 'XSTICK', 'GHOST', 'ACCENT', 'FLAM', 'DRAG', 'BUZZ',
  'MUTE', 'BELL', 'BOW', 'CHOKE', 'SPLASH', 'BURIED', 'PLAIN',
] as const;
export type Articulation = (typeof ARTICULATIONS)[number];
export const IMPLEMENTS = ['KIT', 'STICKS', 'BRUSHES', 'MALLETS', 'HANDS'] as const;
export const BEATERS = ['KIT', 'SOFT FELT', 'HARD FELT', 'WOOD', 'RUBBER', 'MALLET', 'HAND'] as const;
export const PATHS = ['CIRCLE', 'CCW', 'ARC', 'LINE'] as const;

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const bi = (id: string, name: string, def = 0): ParamSpec => ({ id, name, min: -100, max: 100, default: def, unit: '%' });

export const params: readonly ParamSpec[] = [
  // CHARACTER (§5.1)
  pct('warmth', 'WARMTH', 50), { id: 'touch', name: 'TOUCH', min: -100, max: 100, default: 0, unit: '%' }, pct('life', 'LIFE', 50), pct('body', 'BODY', 50),
  // KIT
  { id: 'model', name: 'MODEL', min: 0, max: KITS.length - 1, default: 3, step: 1, options: KITS.map((k) => k.name) },
  bi('kit_size', 'SIZE'), bi('kit_damp', 'DAMPING'), pct('coupling', 'COUPLING', 40),
  // PERFORM
  { id: 'pocket', name: 'POCKET', min: -100, max: 100, default: 40, unit: '%' }, pct('swing', 'SWING', 0), pct('energy', 'ENERGY', 50), pct('movement', 'MOVEMENT', 50),
  // HANDS
  { id: 'dominant', name: 'DOMINANT', min: 0, max: 1, default: 0, step: 1, options: ['RIGHT', 'LEFT'] }, pct('rebound', 'REBOUND', 60), pct('grip', 'GRIP', 50), pct('accent', 'ACCENT', 50),
  // PLAYER
  PERFORMER_PARAM,
  { id: 'auto', name: 'AUTO', min: 0, max: 1, default: 1, step: 1, options: ['OFF', 'ON'] },
  { id: 'sticks', name: 'STICKS', min: 0, max: IMPLEMENTS.length - 1, default: 0, step: 1, options: [...IMPLEMENTS] },
  { id: 'volume', name: 'VOLUME', min: -24, max: 12, default: 0, unit: 'dB' },
  // KICK
  bi('kick_tune', 'TENSION'), { id: 'kick_beater', name: 'BEATER', min: 0, max: BEATERS.length - 1, default: 0, step: 1, options: [...BEATERS] }, bi('kick_depth', 'DEPTH'), bi('kick_damp', 'DAMPING'),
  // SNARE
  bi('sn_tune', 'TENSION'), pct('sn_wires', 'WIRES', 65), bi('sn_shell', 'SHELL'), pct('sn_pos', 'POSITION', 30),
  // HATS
  pct('open', 'OPEN', 0), pct('hat_press', 'PRESSURE', 60), bi('hat_size', 'SIZE'), bi('hat_weight', 'WEIGHT'),
  // TOMS
  bi('tom_tune', 'TUNE'), bi('tom_depth', 'DEPTH'), bi('tom_shell', 'SHELL'), pct('tom_ring', 'RING', 50),
  // CYMBALS
  bi('cym_size', 'SIZE'), bi('cym_mat', 'MATERIAL'), pct('cym_edge', 'EDGE', 45), { id: 'cym_decay', name: 'DECAY', min: 25, max: 400, default: 100, curve: 'exp', unit: '%' },
  // BRUSH
  pct('br_spread', 'SPREAD', 50), pct('br_press', 'PRESSURE', 50), pct('br_speed', 'SPEED', 50), pct('br_surf', 'SURFACE', 50),
  // SHAKER
  pct('sh_grains', 'GRAINS', 50), pct('sh_force', 'FORCE', 50), pct('sh_motion', 'MOTION', 50), pct('sh_shell', 'SHELL', 40),
  // MICS
  pct('mic_close', 'CLOSE', 70), pct('mic_oh', 'OVERHEAD', 70), pct('mic_room', 'ROOM', 45), pct('mic_bleed', 'BLEED', 40),
  // RECORD (§5.2) and ADVANCED (§5.3)
  ...RECORDING_PARAMS,
  IDENTITY_PARAM, AGE_PARAM, QUALITY_PARAM,
];

export const pages: readonly PageSpec[] = [
  { name: 'CHARACTER', params: ['warmth', 'touch', 'life', 'body'] },
  { name: 'KIT', params: ['model', 'kit_size', 'kit_damp', 'coupling'] },
  { name: 'PERFORM', params: ['pocket', 'swing', 'energy', 'movement'] },
  { name: 'HANDS', params: ['dominant', 'rebound', 'grip', 'accent'] },
  { name: 'PLAYER', params: ['performer', 'auto', 'sticks', 'volume'] },
  { name: 'KICK', params: ['kick_tune', 'kick_beater', 'kick_depth', 'kick_damp'] },
  { name: 'SNARE', params: ['sn_tune', 'sn_wires', 'sn_shell', 'sn_pos'] },
  { name: 'HATS', params: ['open', 'hat_press', 'hat_size', 'hat_weight'] },
  { name: 'TOMS', params: ['tom_tune', 'tom_depth', 'tom_shell', 'tom_ring'] },
  { name: 'CYMBALS', params: ['cym_size', 'cym_mat', 'cym_edge', 'cym_decay'] },
  { name: 'BRUSH', params: ['br_spread', 'br_press', 'br_speed', 'br_surf'] },
  { name: 'SHAKER', params: ['sh_grains', 'sh_force', 'sh_motion', 'sh_shell'] },
  { name: 'MICS', params: ['mic_close', 'mic_oh', 'mic_room', 'mic_bleed'] },
  { name: 'RECORD', params: ['distance', 'position', 'width', 'air'] },
  { name: 'ADVANCED', params: ['model', 'identity', 'age', 'quality'] },
];

/**
 * Per-note instructions (protocol `noteFx`, names ≤ 3 characters): the articulation, an explicit strike
 * position (0 = the kit's own), which hand plays it, the brush sweep's path, and the variation seed.
 */
export const noteFx: readonly NoteFxSpec[] = [
  { id: 'art', name: 'ART', min: 0, max: ARTICULATIONS.length - 1, default: 0, step: 1, options: [...ARTICULATIONS] },
  { id: 'pos', name: 'POS', min: 0, max: 100, default: 0, unit: '%' },
  { id: 'hnd', name: 'HND', min: 0, max: 2, default: 0, step: 1, options: ['AUTO', 'R', 'L'] },
  { id: 'pth', name: 'PTH', min: 0, max: PATHS.length - 1, default: 0, step: 1, options: [...PATHS] },
  VARIATION_FX,
];

export const DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(params.map((p) => [p.id, p.default]));
