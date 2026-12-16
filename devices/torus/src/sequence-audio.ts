import type { TorusBody, TorusScene } from './performance.ts';
import { binauralMixForVoice, eqCoefficients, listenerForZoom, polyphonyHeadroom, VOICE_PROFILES } from './instrument/audio.ts';
import { midiToHz } from './instrument/theory.ts';
import { INSTRUMENTS, type InstrumentId } from './instrument/types.ts';
import type { Vec3 } from './instrument/motion.ts';
import { sample, TABLE, waves } from './waves.ts';

type Coefficients = ReturnType<typeof eqCoefficients>;

class Filter {
  x = 0;
  y = 0;
  process(value: number, c: Coefficients) {
    const out = (c.b0 * value + this.x) / c.a0;
    this.x = c.b1 * value - c.a1 * out + this.y;
    this.y = c.b2 * value - c.a2 * out;
    return out;
  }
}

// A fixed bank for each shape. Like SpatialEngine, glide between triangles
// without restarting oscillator phases, and ignore brief crossings.
class Layer {
  private instrument?: InstrumentId;
  private parts = Array.from({ length: 3 }, () => ({ a: 0, b: 0, step: 0, target: 0, gain: 0, level: 0 }));
  private table = waves[0]!;
  private ratio = 1;
  private rate = 0;
  private next = '';
  private since = 0;
  private chord: number[] = [];
  private left = 0;
  private right = 0;
  private panL = 0;
  private panR = 0;
  private delayL = 0;
  private delayR = 0;
  private alphaL = 0;
  private alphaR = 0;
  private lpL = 0;
  private lpR = 0;
  private delay = new Float32Array(512);
  private cursor = 0;
  private glide: number;
  private panRate: number;
  active = false;
  constructor(private sr: number) {
    this.glide = 1 - Math.exp(-1 / (0.022 * sr));
    this.panRate = 1 - Math.exp(-1 / (0.048 * sr));
  }

  update(body: TorusBody, notes: number[], pos: Vec3, listener: Vec3, scene: TorusScene, headroom: number, frame: number) {
    const voice = body.instrument;
    const profile = VOICE_PROFILES[voice];
    const key = notes.join(',');
    if (key !== this.next) { this.next = key; this.since = frame; }
    if (voice !== this.instrument || !this.chord.length || frame - this.since >= this.sr * 0.09) this.chord = notes;
    this.instrument = voice;
    this.table = waves[INSTRUMENTS.indexOf(voice)]!;
    this.rate = 1 - Math.exp(-1 / ((profile.attack ?? 0.045) * this.sr));
    this.ratio = 2 ** ((profile.detuneCents ?? 0) / 1200);
    const cutoff = 10000 * (profile.cutoffScale ?? 1);
    const mix = binauralMixForVoice(pos, listener, scene.space, cutoff);
    this.panL = mix.gainL;
    this.panR = mix.gainR;
    this.delayL = Math.round(mix.delayL * this.sr);
    this.delayR = Math.round(mix.delayR * this.sr);
    this.alphaL = 1 - Math.exp(-2 * Math.PI * Math.min(cutoff, mix.shadowL) / this.sr);
    this.alphaR = 1 - Math.exp(-2 * Math.PI * Math.min(cutoff, mix.shadowR) / this.sr);
    if (!this.active) { this.left = this.panL; this.right = this.panR; }
    this.active = true;
    const gain = body.volume * profile.gain * headroom / Math.sqrt(Math.max(1, this.chord.length) * (this.ratio === 1 ? 1 : 2));
    this.parts.forEach((v, i) => {
      const note = this.chord[i];
      v.level = note === undefined || !body.on || scene.muted ? 0 : gain;
      if (note === undefined) return;
      v.target = midiToHz(note, scene.a4) * (profile.octave ?? 1) * TABLE / this.sr;
      if (!v.step) v.step = v.target;
    });
  }

  release() {
    this.chord = [];
    for (const v of this.parts) v.level = 0;
  }

  render(out: Float32Array, count: number) {
    if (!this.active) return;
    let alive = false;
    for (let i = 0; i < count; i++) {
      let x = 0;
      for (const v of this.parts) {
        if (!v.level && v.gain < 1e-6) continue;
        alive = true;
        v.step += (v.target - v.step) * this.glide;
        v.gain += (v.level - v.gain) * this.rate;
        v.a = (v.a + v.step / this.ratio) % TABLE;
        x += sample(this.table, v.a) * v.gain;
        if (this.ratio !== 1) {
          v.b = (v.b + v.step * this.ratio) % TABLE;
          x += sample(this.table, v.b) * v.gain;
        }
      }
      this.left += (this.panL - this.left) * this.panRate;
      this.right += (this.panR - this.right) * this.panRate;
      this.delay[this.cursor & 511] = x;
      this.lpL += (this.delay[(this.cursor - this.delayL) & 511]! - this.lpL) * this.alphaL;
      this.lpR += (this.delay[(this.cursor - this.delayR) & 511]! - this.lpR) * this.alphaR;
      this.cursor++;
      out[2 * i] = out[2 * i]! + this.lpL * this.left;
      out[2 * i + 1] = out[2 * i + 1]! + this.lpR * this.right;
    }
    this.active = alive;
  }
}

/** Synchronous stereo render for both transport playback and faster-than-real-time WAV. */
export class SequenceAudio {
  private layers: Layer[];
  private scratch = new Float32Array(2048);
  private filters = Array.from({ length: 6 }, () => new Filter());
  private eq: Coefficients[] = [];
  constructor(private sr: number) {
    this.layers = Array.from({ length: 9 }, () => new Layer(sr));
  }
  setEq(s: TorusScene) {
    this.eq = s.enabled ? [
      eqCoefficients('lowshelf', s.lowFreq, s.lowGain, 0.707, this.sr),
      eqCoefficients('peaking', s.midFreq, s.midGain, s.midQ, this.sr),
      eqCoefficients('highshelf', s.highFreq, s.highGain, 0.707, this.sr),
    ] : [];
  }
  sync(bodies: TorusBody[], notes: number[][], positions: Vec3[], scene: TorusScene, frame: number) {
    const { pos } = listenerForZoom(scene.zoom * 12, 12, scene.space);
    const gain = polyphonyHeadroom(bodies.filter(b => b.on && b.volume > 0).length);
    this.layers.forEach((layer, slot) => {
      const i = bodies.findIndex(b => b.slot === slot);
      if (i < 0) { if (layer.active) layer.release(); }
      else layer.update(bodies[i]!, notes[i]!, positions[i]!, pos, scene, gain, frame);
    });
  }
  render(out: Float32Array, offset: number, frames: number) {
    this.scratch.fill(0, 0, frames * 2);
    for (const layer of this.layers) layer.render(this.scratch, frames);
    for (let i = 0; i < frames * 2; i++) {
      let x = this.scratch[i]!;
      for (let j = 0; j < this.eq.length; j++) x = this.filters[2 * j + (i & 1)]!.process(x, this.eq[j]!);
      const ix = 2 * offset + i;
      out[ix] = out[ix]! + Math.tanh(x);
    }
  }
}
