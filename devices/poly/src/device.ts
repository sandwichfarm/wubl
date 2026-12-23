import { Adsr, Noise, Osc, Svf, VoiceAllocator, clamp, midiToHz, softclip, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * poly: an 8-voice subtractive synth. Per voice: two oscillators (each with an
 * optional unison twin), a square sub an octave down, noise, a stereo pair of
 * state-variable lowpasses with envelope and key tracking, an amp envelope and
 * drive. Pitch and filter coefficients update at control rate (every CTL samples).
 */

export const WAVES = ['SAW', 'SQR', 'TRI', 'SIN'] as const;
const VOICES = 8;
const CTL = 16;
const ENV_OCTAVES = 6;

const pct = (id: string, name: string, def: number, min = 0): ParamSpec => ({ id, name, min, max: 100, default: def, unit: '%' });
const ms = (id: string, name: string, min: number, max: number, def: number): ParamSpec => ({ id, name, min, max, default: def, curve: 'exp', unit: 'ms' });

export const params: readonly ParamSpec[] = [
  // OSC
  { id: 'wave1', name: 'WAVE1', min: 0, max: 3, default: 0, step: 1, options: WAVES },
  { id: 'wave2', name: 'WAVE2', min: 0, max: 3, default: 0, step: 1, options: WAVES },
  { id: 'detune', name: 'DETUNE', min: 0, max: 50, default: 9, unit: 'ct' },
  { id: 'tune2', name: 'TUNE2', min: -24, max: 24, default: 0, step: 1, unit: 'st' },
  // MIX
  pct('osc1', 'OSC1', 80), pct('osc2', 'OSC2', 70), pct('sub', 'SUB', 25), pct('noise', 'NOISE', 3),
  // FILTER
  { id: 'cutoff', name: 'CUTOFF', min: 30, max: 18000, default: 2200, curve: 'exp', unit: 'Hz' },
  pct('res', 'RES', 22),
  pct('envamt', 'ENV AMT', 40, -100),
  pct('keytrk', 'KEYTRK', 50),
  // ENV (filter)
  ms('fatk', 'F.ATK', 1, 5000, 3), ms('fdec', 'F.DEC', 5, 5000, 420), pct('fsus', 'F.SUS', 30), ms('frel', 'F.REL', 5, 8000, 500),
  // AMP
  ms('atk', 'ATTACK', 1, 5000, 6), ms('dec', 'DECAY', 5, 5000, 600), pct('sus', 'SUSTAIN', 75), ms('rel', 'RELEASE', 5, 8000, 420),
  // MOD
  ms('glide', 'GLIDE', 1, 2000, 1),
  { id: 'unison', name: 'UNISON', min: 0, max: 1, default: 0, step: 1, options: ['OFF', 'ON'] },
  pct('spread', 'SPREAD', 40),
  pct('drive', 'DRIVE', 15),
];

/** Current values the voices read (the core owns the canonical ones). */
interface Patch {
  wave1: number; wave2: number; /** cents */ detune: number; tune2: number;
  osc1: number; osc2: number; sub: number; noise: number;
  cutoff: number; res: number; envamt: number; keytrk: number;
  glide: number; unison: boolean; spread: number; drive: number;
}

class Voice {
  note = -1; age = 0;
  vel = 0; cur = 60; pan = 0;
  bend = 0; slide = 0; pressure = 0;
  targetBend = 0; targetSlide = 0; targetPressure = 0;
  /** Semitones per control tick while gliding. */
  step = 0;
  ctl = 0;
  pitch = NaN;
  unison = false;
  private cutoff = NaN;
  private octaves = NaN;
  private resonance = NaN;
  /** Phase increments in cycles per sample, fixed until the next control tick. */
  cycles1 = 0; cycles1b = 0; cycles2 = 0; cycles2b = 0; subCycles = 0;
  readonly o1 = new Osc(); readonly o1b = new Osc(); readonly o2 = new Osc(); readonly o2b = new Osc(); readonly so = new Osc();
  readonly fl: Svf; readonly fr: Svf;
  readonly amp: Adsr; readonly fenv: Adsr;
  constructor(sr: number, i: number) {
    this.fl = new Svf(sr); this.fr = new Svf(sr); this.amp = new Adsr(sr); this.fenv = new Adsr(sr);
    // Free-running, non-zero start phases: a new note never starts on an exact zero.
    this.o1.phase = (0.11 + i * 0.173) % 1; this.o1b.phase = (0.61 + i * 0.29) % 1;
    this.o2.phase = (0.37 + i * 0.211) % 1; this.o2b.phase = (0.83 + i * 0.07) % 1;
    this.so.phase = (0.19 + i * 0.131) % 1;
    this.pan = (i % 2 === 0 ? -1 : 1) * (0.35 + 0.65 * ((i >> 1) / 3));
  }
  active(): boolean { return this.amp.active; }

  // Reset only clears filter integrators. The coefficients remain valid
  // across a quiet voice, a new note or a panic until these inputs change.
  tuneFilters(p: Patch): void {
    const env = this.fenv.value * p.envamt * (0.5 + 0.5 * this.vel) * ENV_OCTAVES;
    const key = (p.keytrk * (this.cur - 60)) / 12;
    const shift = env + key + 2 * this.slide;
    if (shift === this.octaves && p.cutoff === this.cutoff && p.res === this.resonance) return;
    this.octaves = shift;
    this.cutoff = p.cutoff;
    this.resonance = p.res;
    const fc = p.cutoff * Math.pow(2, shift);
    this.fl.set(fc, p.res);
    this.fr.set(fc, p.res);
  }
}

export const definition: DeviceDefinition = {
  name: 'poly',
  role: 'instrument',
  offlineSpans: true,
  color: '#3D7BFF',
  surface: { w: 760, h: 240 },
  params,
  pages: [
    { name: 'OSC', params: ['wave1', 'wave2', 'detune', 'tune2'] },
    { name: 'MIX', params: ['osc1', 'osc2', 'sub', 'noise'] },
    { name: 'FILTER', params: ['cutoff', 'res', 'envamt', 'keytrk'] },
    { name: 'ENV', params: ['fatk', 'fdec', 'fsus', 'frel'] },
    { name: 'AMP', params: ['atk', 'dec', 'sus', 'rel'] },
    { name: 'MOD', params: ['glide', 'unison', 'spread', 'drive'] },
  ],
  create({ sampleRate: sr }) {
    const pool = new VoiceAllocator(Array.from({ length: VOICES }, (_, i) => new Voice(sr, i)));
    const voices = pool.voices;
    const noise = new Noise(0x0b1e55ed);
    const p: Patch = {
      wave1: 0, wave2: 0, detune: 9, tune2: 0, osc1: 0.8, osc2: 0.7, sub: 0.25, noise: 0.03,
      cutoff: 2200, res: 0.22, envamt: 0.4, keytrk: 0.5, glide: 0, unison: false, spread: 0.4, drive: 0.15,
    };
    // Patch ratios only change with the two tuning parameters. Keep the same
    // multiply/divide order at each control tick, including bends and glides.
    let tune1 = 1, tune2 = 1, unisonRatio = 1;
    const retune = () => {
      // A patch change takes effect on each voice's own next control tick.
      for (const v of voices) v.pitch = NaN;
      const det = p.detune / 1200;
      tune1 = Math.pow(2, -det / 2);
      tune2 = Math.pow(2, p.tune2 / 12 + det / 2);
      unisonRatio = Math.pow(2, (11 + p.detune) / 1200);
    };
    retune();
    let lastNote = -1;
    // Smooth the steps between MIDI samples over about 3 ms.
    const slew = 1 - Math.exp(-CTL / (0.003 * sr));

    const tick = (v: Voice): void => {
      if (v.cur !== v.note) {
        v.cur += v.step;
        if ((v.step > 0 && v.cur >= v.note) || (v.step < 0 && v.cur <= v.note) || v.step === 0) v.cur = v.note;
      }
      v.bend += (v.targetBend - v.bend) * slew;
      v.slide += (v.targetSlide - v.slide) * slew;
      v.pressure += (v.targetPressure - v.pressure) * slew;
      const pitch = v.cur + v.bend;
      if (v.pitch !== pitch || v.unison !== p.unison) {
        v.pitch = pitch;
        v.unison = p.unison;
        const hz = midiToHz(pitch);
        const hz1 = hz * tune1, hz2 = hz * tune2;
        v.cycles1 = hz1 / sr;
        v.cycles2 = hz2 / sr;
        if (p.unison) {
          v.cycles1b = hz1 * unisonRatio / sr;
          v.cycles2b = hz2 / unisonRatio / sr;
        }
        v.subCycles = hz * 0.5 / sr;
      }
      v.tuneFilters(p);
    };

    const setEnv = (key: 'attack' | 'decay' | 'sustain' | 'release', which: 'amp' | 'fenv', value: number): void => {
      for (const v of voices) v[which][key] = value;
    };

    return {
      // Live per-note expression via protocol 0.5 data. Bend is in semitones,
      // slide is bipolar and pressure is unipolar. Leave release tails alone.
      data(data) {
        if (!data || typeof data !== 'object') return;
        const { action, note, bend, slide, pressure } = data as Record<string, unknown>;
        if (action !== 'expression' || typeof bend !== 'number' || typeof slide !== 'number' ||
            typeof pressure !== 'number' || !Number.isFinite(bend) || !Number.isFinite(slide) || !Number.isFinite(pressure)) return;
        for (const v of voices) if (v.note === note && v.amp.active && v.amp.stage !== 4) {
          v.targetBend = clamp(bend, -48, 48);
          v.targetSlide = clamp(slide, -1, 1);
          v.targetPressure = clamp(pressure, 0, 1);
        }
      },
      noteOn(note, vel) {
        if (!(vel > 0)) return;
        const v = pool.take(note);
        v.bend = v.slide = v.pressure = v.targetBend = v.targetSlide = v.targetPressure = 0;
        v.vel = clamp(vel, 0, 1);
        // Glide: every new note slides in from the last note played, arriving exactly GLIDE ms later.
        v.cur = p.glide > 0 && lastNote >= 0 ? lastNote : note;
        v.step = (note - v.cur) / Math.max(1, (p.glide / 1000) * sr / CTL);
        lastNote = note;
        v.amp.gate(true); v.fenv.gate(true);
        v.ctl = 0;
      },
      noteOff(note) {
        for (const v of voices) if (v.note === note && v.amp.active && v.amp.stage !== 4) { v.amp.gate(false); v.fenv.gate(false); }
      },
      panic() {
        for (const v of voices) { v.amp.kill(); v.fenv.kill(); v.fl.reset(); v.fr.reset(); }
      },
      param(id, x) {
        switch (id) {
          case 'wave1': p.wave1 = clamp(Math.round(x), 0, 3); break;
          case 'wave2': p.wave2 = clamp(Math.round(x), 0, 3); break;
          case 'detune': p.detune = clamp(x, 0, 50); retune(); break;
          case 'tune2': p.tune2 = clamp(Math.round(x), -24, 24); retune(); break;
          case 'osc1': p.osc1 = clamp(x, 0, 100) / 100; break;
          case 'osc2': p.osc2 = clamp(x, 0, 100) / 100; break;
          case 'sub': p.sub = clamp(x, 0, 100) / 100; break;
          case 'noise': p.noise = clamp(x, 0, 100) / 100; break;
          case 'cutoff': p.cutoff = clamp(x, 20, 20000); break;
          case 'res': p.res = (clamp(x, 0, 100) / 100) * 0.97; break;
          case 'envamt': p.envamt = clamp(x, -100, 100) / 100; break;
          case 'keytrk': p.keytrk = clamp(x, 0, 100) / 100; break;
          case 'fatk': setEnv('attack', 'fenv', x / 1000); break;
          case 'fdec': setEnv('decay', 'fenv', x / 1000); break;
          case 'fsus': setEnv('sustain', 'fenv', clamp(x, 0, 100) / 100); break;
          case 'frel': setEnv('release', 'fenv', x / 1000); break;
          case 'atk': setEnv('attack', 'amp', x / 1000); break;
          case 'dec': setEnv('decay', 'amp', x / 1000); break;
          case 'sus': setEnv('sustain', 'amp', clamp(x, 0, 100) / 100); break;
          case 'rel': setEnv('release', 'amp', x / 1000); break;
          case 'glide': p.glide = x <= 2 ? 0 : x; break;
          case 'unison': p.unison = x >= 0.5; break;
          case 'spread': p.spread = clamp(x, 0, 100) / 100; break;
          case 'drive': p.drive = clamp(x, 0, 100) / 100; break;
        }
      },
      render(out, off, frames) {
        const { wave1, wave2, osc1, osc2, sub, unison, spread } = p;
        const nz = p.noise * 0.5;
        const aL = 0.5 + 0.5 * spread; const aR = 0.5 - 0.5 * spread;
        const uniGain = unison ? 0.62 : 1;
        const g = 1 + p.drive * 5; const makeup = 0.32 / (1 + p.drive * 1.8);
        for (const v of voices) {
          if (!v.amp.active) continue;
          const vg = makeup * (0.35 + 0.65 * v.vel);
          const pan = v.pan * spread * 0.5;
          const pl = 1 - Math.max(0, pan); const pr = 1 + Math.min(0, pan);
          for (let i = 0; i < frames; i++) {
            if (v.ctl === 0) { tick(v); v.ctl = CTL; }
            v.ctl--;
            const a = (wave1 === 0 ? v.o1.nextSaw(v.cycles1) : v.o1.nextStep(v.cycles1, wave1)) * osc1 * uniGain;
            const b = (wave2 === 0 ? v.o2.nextSaw(v.cycles2) : v.o2.nextStep(v.cycles2, wave2)) * osc2 * uniGain;
            let bass = 0;
            if (sub === 0) v.so.advance(v.subCycles);
            else bass = v.so.nextStep(v.subCycles, 1) * sub * 0.8;
            const common = bass + noise.next() * nz;
            let l: number; let r: number;
            if (unison) {
              const a2 = (wave1 === 0 ? v.o1b.nextSaw(v.cycles1b) : v.o1b.nextStep(v.cycles1b, wave1)) * osc1 * uniGain;
              const b2 = (wave2 === 0 ? v.o2b.nextSaw(v.cycles2b) : v.o2b.nextStep(v.cycles2b, wave2)) * osc2 * uniGain;
              l = a * aL + a2 * aR + b * aL + b2 * aR + common;
              r = a * aR + a2 * aL + b * aR + b2 * aL + common;
            } else {
              l = a * aL + b * aR + common;
              r = a * aR + b * aL + common;
            }
            const lpL = v.fl.processLowpass(l); const lpR = v.fr.processLowpass(r);
            v.fenv.next();
            const e = v.amp.next() * vg * (1 + 0.5 * v.pressure);
            const j = (off + i) * 2;
            out[j] = out[j]! + softclip(lpL * g) * e * pl;
            out[j + 1] = out[j + 1]! + softclip(lpR * g) * e * pr;
            if (!v.amp.active) { v.fenv.kill(); v.fl.reset(); v.fr.reset(); break; }
          }
        }
        // Gentle bus limiter: bounded output however many voices pile up.
        for (let i = off * 2, n = (off + frames) * 2; i < n; i++) { const x = out[i]!; if (x !== 0) out[i] = softclip(x); }
      },
    };
  },
};
