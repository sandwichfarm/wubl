/** Torus's own performance format: serializable data shared by the studio's Torus clip editors, the engine's
 * clip scheduler and the module. Not part of the device protocol: it travels as opaque `data` events.
 * A slot is a stable target even after a different body leaves the ring. */
export const TORUS_SHAPES = ['sphere', 'triangle', 'box'] as const;
export const TORUS_VOICES = ['glass', 'mallet', 'air', 'bell', 'string', 'organ', 'synth', 'bass', 'harp', 'brass', 'reed', 'choir', 'kalimba', 'pad', 'pulse'] as const;
export const TORUS_PATTERNS = ['steady', 'pendulum', 'waltz', 'figure8', 'pulse-spin', 'vortex'] as const;
export const TORUS_ACTIONS = ['spawn', 'edit', 'pin', 'drop', 'mute', 'unmute', 'remove'] as const;
export const TORUS_LIMIT = 9;
export type TorusBody = {
  slot: number;
  shape: typeof TORUS_SHAPES[number];
  instrument: typeof TORUS_VOICES[number];
  scale: number; volume: number; on: boolean; pinned: boolean;
  /** Major and minor angles (radians), then linear velocity in the cavity frame. */
  u: number; v: number; vx: number; vy: number; vz: number;
  /** A snapshot can catch a free body in mid-air, away from the tube wall. */
  position?: { x: number; y: number; z: number };
};
export function torusBody(slot = 0, shape: TorusBody['shape'] = 'sphere'): TorusBody {
  return { slot, shape, instrument: shape === 'sphere' ? 'glass' : shape === 'triangle' ? 'mallet' : 'air',
    scale: 1, volume: 0.8, on: true, pinned: false, u: -Math.PI / 2 + slot * 0.55, v: Math.PI / 2, vx: 0, vy: 0, vz: 0 };
}
export interface TorusScene {
  yaw: number; pitch: number; roll: number; vy: number; vp: number; locked: boolean; pattern: typeof TORUS_PATTERNS[number];
  gx: number; gy: number; gz: number; zoom: number; grid: number; chord: number; a4: number; space: 'wide' | 'inside' | 'off';
  enabled: boolean; lowFreq: number; lowGain: number; midFreq: number; midGain: number; midQ: number; highFreq: number; highGain: number;
  muted: boolean;
}
export function torusScene(): TorusScene {
  return {
    yaw: 0.62, pitch: 0.92, roll: 0, vy: 0, vp: 0, locked: false, pattern: 'steady' as typeof TORUS_PATTERNS[number],
    gx: 0, gy: -9.2, gz: 0, zoom: 1, grid: 6, chord: 1, a4: 432, space: 'wide' as 'wide' | 'inside' | 'off',
    enabled: true, lowFreq: 120, lowGain: 0, midFreq: 1000, midGain: 0, midQ: 1, highFreq: 5200, highGain: 0,
    muted: false,
  };
}
export type TorusSnapshot = { action: 'snapshot'; bodies: TorusBody[]; scene: TorusScene };
export type TorusAction = TorusSnapshot | { action: 'scene'; scene: TorusScene } |
  { action: typeof TORUS_ACTIONS[number]; body: TorusBody };
export type TorusEvent = TorusAction & { id: string; tick: number };
export type TorusPattern = {
  mode: 'reset' | 'free';
  /** Schedule Free events only on the first pass. Older studios fall back to looping Free. */
  once?: boolean;
  initial: TorusScene;
  events: TorusEvent[];
};
export type TorusCommand = TorusAction | { action: 'begin'; mode: TorusPattern['mode']; scene: TorusScene; reserved?: number[] } | { action: 'stop' };

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const between = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
function validBody(v: unknown): v is TorusBody {
  return record(v) && Number.isInteger(v.slot) && between(v.slot, 0, TORUS_LIMIT - 1)
    && TORUS_SHAPES.some(s => s === v.shape) && TORUS_VOICES.some(s => s === v.instrument)
    && between(v.scale, 0.45, 1.7) && between(v.volume, 0, 1) && typeof v.on === 'boolean' && typeof v.pinned === 'boolean'
    && (v.position === undefined || (record(v.position) && between(v.position.x, -5, 5)
      && between(v.position.y, -5, 5) && between(v.position.z, -5, 5)))
    && ['u', 'v', 'vx', 'vy', 'vz'].every(k => between(v[k], -1000, 1000));
}
function validScene(s: unknown): s is TorusScene {
  if (!record(s) || !TORUS_PATTERNS.some(p => p === s.pattern) || !['wide', 'inside', 'off'].some(p => p === s.space)) return false;
  return Object.entries(torusScene()).every(([k, v]) => typeof v === 'number' ? between(s[k], -16000, 16000) : typeof s[k] === typeof v)
    && between(s.grid, 4, 36) && Number.isInteger(s.grid) && between(s.chord, 1, 3) && Number.isInteger(s.chord)
    && between(s.a4, 392, 480) && between(s.zoom, 0.01, 10)
    && ['lowGain', 'midGain', 'highGain'].every(k => between(s[k], -12, 12))
    && between(s.lowFreq, 40, 400) && between(s.midFreq, 250, 4000) && between(s.midQ, 0.4, 4) && between(s.highFreq, 2000, 14000);
}
export function validTorusAction(v: unknown): v is TorusAction {
  if (!record(v)) return false;
  if (v.action === 'snapshot') return validScene(v.scene) && Array.isArray(v.bodies) && v.bodies.length <= TORUS_LIMIT
    && v.bodies.every(validBody) && new Set(v.bodies.map(b => b.slot)).size === v.bodies.length;
  if (v.action === 'scene') return validScene(v.scene);
  return TORUS_ACTIONS.some(a => a === v.action) && validBody(v.body);
}
export function validTorusPattern(v: unknown, length: number): v is TorusPattern {
  if (!record(v) || (v.mode !== 'free' && v.mode !== 'reset') || !validScene(v.initial) || !Array.isArray(v.events)) return false;
  if (v.once !== undefined && (typeof v.once !== 'boolean' || (v.once && v.mode !== 'free'))) return false;
  const ids = new Set<string>();
  for (const e of v.events) {
    if (!record(e) || typeof e.id !== 'string' || !e.id || ids.has(e.id) || !Number.isInteger(e.tick)
      || !between(e.tick, 0, length - 1)) return false;
    ids.add(e.id);
    if (!validTorusAction(e)) return false;
  }
  return true;
}
/** The module validates what arrives in a `data` event: the protocol leaves the payload opaque. */
export function validTorusCommand(v: unknown): v is TorusCommand {
  if (!record(v)) return false;
  if (v.action === 'stop') return true;
  if (v.action === 'begin') return (v.mode === 'reset' || v.mode === 'free') && validScene(v.scene)
    && (v.reserved === undefined || (Array.isArray(v.reserved) && v.reserved.every(s => Number.isInteger(s) && between(s, 0, TORUS_LIMIT - 1))));
  return validTorusAction(v);
}
