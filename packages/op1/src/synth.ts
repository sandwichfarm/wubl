import { Adsr, clamp, midiToHz, softclip, type DeviceDefinition, type DeviceProcessor, type ParamSpec } from '@wubl/device';
import { meterSpan } from './meter.ts';

/**
 * One voice of an OP-1 synth engine. The shared layer owns notes, the
 * envelope, play mode and portamento; the engine only makes the sound.
 */
export interface VoiceCore {
  /** A note starts on this voice. `retrig` is false for a legato glide. */
  start(vel: number, hz: number, retrig: boolean): void;
  /** One stereo sample at `hz` into o[0] (L) and o[1] (R), pre-envelope, about ±1. Must be non-zero on the first sample after start. */
  tick(hz: number, o: Float32Array): void;
}

export interface EngineCore {
  param(id: string, v: number): void;
  voice(index: number): VoiceCore;
  /** Optional once-per-span hook (for control-rate work shared by voices). */
  span?(frames: number): void;
}

export interface SynthSpec {
  name: string;
  color?: string;
  /** Engine params (T1, plus shift page if any). */
  params: readonly ParamSpec[];
  t1: readonly [string, string, string, string];
  shift?: readonly [string, string, string, string];
  surface: { w: number; h: number };
  /** Max voices (OP-1: 6). */
  voices?: number;
  /** Output trim, default 0.32. */
  gain?: number;
  create(sr: number): EngineCore;
}

export const MODES = ['POLY', 'MONO', 'LEGATO', 'UNISON'] as const;

/** The OP-1's shared T2 page (envelope) and its shift page (play mode), as wubl params. */
export const SHARED_PARAMS: readonly ParamSpec[] = [
  { id: 'atk', name: 'ATTACK', min: 0, max: 99, default: 0, step: 1 },
  { id: 'dec', name: 'DECAY', min: 0, max: 99, default: 50, step: 1 },
  { id: 'sus', name: 'SUSTAIN', min: 0, max: 99, default: 70, step: 1 },
  { id: 'rel', name: 'RELEASE', min: 0, max: 99, default: 40, step: 1 },
  { id: 'mode', name: 'PLAY', min: 0, max: 3, default: 0, step: 1, options: MODES },
  { id: 'porta', name: 'PORTA', min: 0, max: 99, default: 0, step: 1 },
  { id: 'vol', name: 'VOLUME', min: 0, max: 99, default: 75, step: 1 },
];

/** 0..99 → seconds, 1 ms .. ~5 s on a log curve (0 = instant). */
export const envTime = (v: number): number => (v <= 0 ? 0 : 0.001 * Math.pow(5000, v / 99));

class Slot {
  note = -1; age = 0; hz = 440; target = 440; vel = 0; detune = 1; panL = 1; panR = 1;
  readonly env: Adsr;
  constructor(sr: number, readonly core: VoiceCore) { this.env = new Adsr(sr); }
}

/** Build an OP-1 style synth module: engine T1 page (+ shift), ENV and PLAY pages, 6-voice poly / mono / legato / unison. */
export function defineSynth(spec: SynthSpec): DeviceDefinition {
  const params = [...spec.params, ...SHARED_PARAMS];
  const pages = [{ name: spec.name.toUpperCase(), params: [...spec.t1] }];
  if (spec.shift) pages.push({ name: 'SHIFT', params: [...spec.shift] });
  pages.push({ name: 'ENV', params: ['atk', 'dec', 'sus', 'rel'] }, { name: 'PLAY', params: ['mode', 'porta', 'vol'] });
  const n = spec.voices ?? 6;
  return {
    name: spec.name,
    role: 'instrument',
    color: spec.color ?? '#2E5A94',
    params,
    pages,
    surface: spec.surface,
    create({ sampleRate: sr }): DeviceProcessor {
      const engine = spec.create(sr);
      const slots = Array.from({ length: n }, (_, i) => new Slot(sr, engine.voice(i)));
      const o = new Float32Array(2);
      const held: number[] = [];
      let mode = 0; let glideA = 1; let vol = 0.75; let age = 0; let lastHz = 0;
      const trim = spec.gain ?? 0.32;
      const env = { a: 0, d: 0.3, s: 0.7, r: 0.3 };
      const applyEnv = (sl: Slot): void => { sl.env.attack = env.a; sl.env.decay = env.d; sl.env.sustain = env.s; sl.env.release = env.r; };
      const glideFrom = (sl: Slot, hz: number, fresh: boolean): void => {
        sl.target = hz;
        if (glideA >= 1) sl.hz = hz;
        else if (fresh) sl.hz = lastHz || hz;
      };
      const begin = (sl: Slot, note: number, vel: number, retrig: boolean): void => {
        const hz = midiToHz(note) * sl.detune;
        const fresh = !sl.env.active;
        sl.note = note; sl.age = ++age; sl.vel = vel;
        glideFrom(sl, hz, fresh);
        if (retrig || fresh) { applyEnv(sl); sl.env.gate(true); }
        sl.core.start(vel, sl.hz, retrig || fresh);
      };
      const monoSlots = (): Slot[] => (mode === 3 ? slots : [slots[0]!]);
      const setUnison = (): void => {
        slots.forEach((sl, i) => {
          const k = mode === 3 ? (i - (n - 1) / 2) / ((n - 1) / 2 || 1) : 0;
          sl.detune = Math.pow(2, (k * 12) / 1200);
          const pan = mode === 3 ? k * 0.7 : 0;
          sl.panL = Math.sqrt(0.5 * (1 - pan)) * Math.SQRT2; sl.panR = Math.sqrt(0.5 * (1 + pan)) * Math.SQRT2;
        });
      };
      setUnison();
      return {
        param(id, v) {
          switch (id) {
            case 'atk': env.a = envTime(v); break;
            case 'dec': env.d = Math.max(0.005, envTime(v)); break;
            case 'sus': env.s = clamp(v / 99, 0, 1); break;
            case 'rel': env.r = Math.max(0.005, envTime(v)); break;
            case 'mode': {
              const m = clamp(Math.round(v), 0, 3);
              if (m !== mode) { for (const sl of slots) sl.env.gate(false); held.length = 0; mode = m; setUnison(); }
              break;
            }
            case 'porta': glideA = v <= 0 ? 1 : 1 - Math.exp(-1 / (0.0006 * Math.pow(800, v / 99) * sr)); break;
            case 'vol': vol = clamp(v / 99, 0, 1); break;
            default: engine.param(id, v);
          }
          if (id === 'atk' || id === 'dec' || id === 'sus' || id === 'rel') for (const sl of slots) if (sl.env.stage !== 4) { sl.env.attack = env.a; sl.env.decay = env.d; sl.env.sustain = env.s; } else sl.env.release = env.r;
        },
        noteOn(note, vel) {
          if (mode === 0) {
            let sl = slots.find((s) => s.note === note && s.env.active) ?? slots.find((s) => !s.env.active);
            if (!sl) sl = slots.reduce((a, b) => (a.age <= b.age ? a : b));
            begin(sl, note, vel, true);
          } else {
            const i = held.indexOf(note); if (i >= 0) held.splice(i, 1);
            const legato = mode !== 1 && held.length > 0 && slots[0]!.env.active && slots[0]!.env.stage !== 4;
            held.push(note);
            for (const sl of monoSlots()) begin(sl, note, vel, !legato);
          }
          lastHz = midiToHz(note);
        },
        noteOff(note) {
          if (mode === 0) { for (const sl of slots) if (sl.note === note && sl.env.active) sl.env.gate(false); return; }
          const i = held.indexOf(note); if (i < 0) return;
          const top = i === held.length - 1;
          held.splice(i, 1);
          if (!top) return;
          const next = held[held.length - 1];
          for (const sl of monoSlots()) {
            if (next === undefined) sl.env.gate(false);
            else { sl.note = next; sl.target = midiToHz(next) * sl.detune; if (glideA >= 1) sl.hz = sl.target; }
          }
        },
        panic() { for (const sl of slots) { sl.env.kill(); sl.note = -1; } held.length = 0; },
        render(out, offset, frames) {
          engine.span?.(frames);
          let any = false;
          for (const sl of slots) {
            if (!sl.env.active) continue;
            any = true;
            const g = sl.vel * trim * vol;
            for (let i = 0; i < frames; i++) {
              if (sl.hz !== sl.target) { sl.hz += (sl.target - sl.hz) * glideA; if (Math.abs(sl.hz - sl.target) < 1e-3) sl.hz = sl.target; }
              const e = sl.env.next();
              if (e === 0 && !sl.env.active) break;
              sl.core.tick(sl.hz, o);
              const j = (offset + i) * 2;
              out[j] = out[j]! + o[0]! * e * g * sl.panL;
              out[j + 1] = out[j + 1]! + o[1]! * e * g * sl.panR;
            }
          }
          if (!any) return;
          for (let i = offset * 2; i < (offset + frames) * 2; i++) out[i] = softclip(out[i]!);
          meterSpan(out, offset, frames, sr);
        },
      };
    },
  };
}
