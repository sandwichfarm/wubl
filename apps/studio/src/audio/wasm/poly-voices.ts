import type { DeviceEvent } from '@wubl/protocol';
import { isExpression, type Expression, type LiveEvent } from '../../../../../experiments/dsp-wasm/host/chain.ts';

const VOICES = 8;
const SAMPLE_RATE = 48_000;
const samples = (ms: number) => Math.max(1, (ms / 1000) * SAMPLE_RATE);
const multiplier = (ms: number) => Math.exp(-6.9 / samples(ms));

type Stage = 'attack' | 'decay' | 'sustain' | 'release';
interface Voice {
  note: number;
  velocity: number;
  expression?: Expression;
  stage: Stage;
  value: number;
}
interface Amp {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}
export interface VoiceCheckpoint {
  readonly voices: readonly Readonly<Voice>[];
  readonly frame: number;
  readonly amp: Readonly<Amp>;
  readonly pending?: Readonly<Amp>;
}

function amplitude(params: Readonly<Record<string, number>>): Amp {
  return {
    attack: 1 / samples(params.atk ?? 6),
    decay: multiplier(params.dec ?? 600),
    sustain: Math.max(0, Math.min(100, params.sus ?? 75)) / 100,
    release: multiplier(params.rel ?? 420),
  };
}

/** Poly's voice ownership, oldest first. Advance only between relevant events.
 * Closed-form envelopes approximate the guest's repeated floating-point steps. */
export class PolyVoices {
  private voices: Voice[];
  private frame: number;
  private amp: Amp;
  private pending?: Amp;

  constructor(params: Readonly<Record<string, number>>, saved?: VoiceCheckpoint) {
    this.voices = saved?.voices.map(voice => ({ ...voice })) ?? [];
    this.frame = saved?.frame ?? 0;
    this.amp = saved ? { ...saved.amp } : amplitude(params);
    this.pending = saved?.pending && { ...saved.pending };
  }

  checkpoint(): VoiceCheckpoint {
    return { voices: this.voices.map(voice => ({ ...voice })), frame: this.frame, amp: { ...this.amp }, pending: this.pending && { ...this.pending } };
  }

  configure(params: Readonly<Record<string, number>>) {
    this.pending = amplitude(params);
  }

  private advance(to: number) {
    const elapsed = Math.max(0, to - this.frame);
    if (elapsed) {
      const { attack, decay, sustain, release } = this.amp;
      for (let i = this.voices.length - 1; i >= 0; i--) {
        const voice = this.voices[i]!;
        let remaining = elapsed;
        if (voice.stage === 'attack') {
          const attackFrames = Math.max(1, Math.ceil((1 - voice.value) / attack));
          if (remaining < attackFrames) {
            voice.value += remaining * attack;
            continue;
          }
          remaining -= attackFrames;
          voice.value = 1;
          voice.stage = 'decay';
        }
        if (!remaining) continue;
        if (voice.stage === 'decay') {
          voice.value = sustain + (voice.value - sustain) * Math.pow(decay, remaining);
          if (voice.value - sustain < 1e-4) voice.stage = 'sustain';
        }
        if (voice.stage === 'sustain') voice.value = sustain;
        if (voice.stage === 'release') {
          voice.value *= Math.pow(release, remaining);
          if (voice.value < 1e-5) this.voices.splice(i, 1);
        }
      }
      this.frame = to;
    }
    if (this.pending) {
      this.amp = this.pending;
      this.pending = undefined;
    }
  }

  remember(event: LiveEvent | DeviceEvent, at: number) {
    switch (event.kind) {
      case 'on': {
        if (!(event.vel > 0)) return;
        this.advance(at);
        const atNote = this.voices.findIndex(voice => voice.note === event.note);
        const slot = atNote !== -1 ? atNote : this.voices.length === VOICES ? 0 : this.voices.length;
        const [previous] = this.voices.splice(slot, 1);
        this.voices.push({ note:event.note, velocity:event.vel, stage:'attack', value:previous?.value ?? 0 });
        break;
      }
      case 'off': {
        this.advance(at);
        const voice = this.voices.find(voice => voice.note === event.note);
        if (voice) voice.stage = 'release';
        break;
      }
      case 'data': {
        if (!isExpression(event.data)) return;
        const expression = event.data;
        const voice = this.voices.find(voice => voice.note === expression.note && voice.stage !== 'release');
        if (voice) voice.expression = { ...expression };
        break;
      }
      case 'panic':
        this.advance(at);
        this.voices.length = 0;
        break;
      case 'param': {
        const { id, value } = event;
        if (!Number.isFinite(value)) return;
        switch (id) {
          case 'atk': this.advance(at); this.amp.attack = 1 / samples(value); break;
          case 'dec': this.advance(at); this.amp.decay = multiplier(value); break;
          case 'sus': this.advance(at); this.amp.sustain = Math.max(0, Math.min(100, value)) / 100; break;
          case 'rel': this.advance(at); this.amp.release = multiplier(value); break;
        }
        break;
      }
    }
  }

  resume(t0: number, events: DeviceEvent[]) {
    for (const voice of this.voices) {
      if (voice.stage === 'release') continue;
      events.push({ kind:'on', note:voice.note, vel:voice.velocity, t:t0 });
      if (voice.expression) events.push({ kind:'data', data:{ ...voice.expression }, t:t0 });
    }
  }

  restart(t0: number) {
    this.advance(t0);
    this.voices = this.voices.filter(voice => voice.stage !== 'release');
    for (const voice of this.voices) {
      voice.stage = 'attack';
      voice.value = 0;
    }
  }
}
