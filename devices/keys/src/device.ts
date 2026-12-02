import { Noise, VoiceAllocator, clamp, midiToHz, softclip, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * keys: a 10-voice keyboard for slow, warm music.
 *
 * - EP: a tine electric piano. A 1:1 FM pair whose index falls after the
 *   strike (the bark), plus a short tine partial an octave and a fifth up.
 * - FELT: a felted upright. Six slightly stretched partials, the higher ones
 *   quieter and shorter, a second detuned string on the fundamental, and a
 *   soft hammer thump.
 * - BELL: a glassy FM bell (3.5:1) for plucks and arps.
 *
 * Every voice decays like a struck instrument (lower notes ring longer).
 * A shared tremolo pans the bus, then a gentle drive warms it.
 */

export const MODELS = ['EP', 'FELT', 'BELL'] as const;
const VOICES = 10;
const PARTIALS = 6;
const TAU = 2 * Math.PI;
const STRETCH = 0.00035;

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const ms = (id: string, name: string, min: number, max: number, def: number): ParamSpec => ({ id, name, min, max, default: def, curve: 'exp', unit: 'ms' });

export const params: readonly ParamSpec[] = [
  { id: 'model', name: 'MODEL', min: 0, max: 2, default: 0, step: 1, options: MODELS },
  pct('tone', 'TONE', 45),
  ms('decay', 'DECAY', 300, 12000, 3200),
  ms('release', 'RELEASE', 20, 3000, 260),
  pct('trem', 'TREM', 25),
  { id: 'rate', name: 'RATE', min: 0.5, max: 9, default: 4.2, curve: 'exp', unit: 'Hz' },
  pct('drive', 'DRIVE', 20),
  pct('hammer', 'HAMMER', 35),
  pct('velsens', 'VEL', 70),
  pct('spread', 'SPREAD', 40),
  { id: 'detune', name: 'DETUNE', min: 0, max: 20, default: 4, unit: 'ct' },
];

class Voice {
  note = -1; age = 0;
  vel = 0; gain = 0;
  on = false;
  /** Amp envelope: attack ramp, then a per-sample decay; release swaps the multiplier. */
  env = 0; att = 0; attInc = 0; dk = 1; rk = 1; released = false;
  /** FM/EP state. */
  pc = 0; pm = 0; pt = 0; ic = 0; im = 0; it = 0; idx = 0; ie = 0; ik = 1; floor = 0.22; te = 0; tk = 1;
  /** FELT partials. */
  readonly ph = new Float64Array(PARTIALS + 1);
  readonly inc = new Float64Array(PARTIALS + 1);
  readonly amp = new Float64Array(PARTIALS + 1);
  readonly pe = new Float64Array(PARTIALS + 1);
  readonly pk = new Float64Array(PARTIALS + 1);
  ham = 0; hk = 1; hlp = 0;
  pl = 1; pr = 1;
  constructor(i: number) {
    // Non-zero start phases: a note's first sample is never an exact zero.
    this.pc = 0.05 + i * 0.013; this.pm = 0.11; this.pt = 0.07;
    for (let k = 0; k <= PARTIALS; k++) this.ph[k] = (0.05 + k * 0.137 + i * 0.021) % 1;
  }
  active(): boolean { return this.on; }
}

export const definition: DeviceDefinition = {
  name: 'keys',
  role: 'instrument',
  color: '#FFB36B',
  params,
  pages: [
    { name: 'KEYS', params: ['model', 'tone', 'decay', 'release'] },
    { name: 'MOOD', params: ['trem', 'rate', 'drive', 'hammer'] },
    { name: 'PLAY', params: ['velsens', 'spread', 'detune'] },
  ],
  create({ sampleRate: sr }) {
    const pool = new VoiceAllocator(Array.from({ length: VOICES }, (_, i) => new Voice(i)));
    const voices = pool.voices;
    const noise = new Noise(0x6b657973);
    const p = { model: 0, tone: 0.45, decay: 3.2, release: 0.26, trem: 0.25, rate: 4.2, drive: 0.2, hammer: 0.35, velsens: 0.7, spread: 0.4, detune: 4 };
    let lfo = 0.25;
    const hamA = 1 - Math.exp((-TAU * 900) / sr);
    const per60 = (seconds: number): number => Math.exp(-6.9 / Math.max(1, seconds * sr));

    const start = (v: Voice, note: number, vel: number): void => {
      const f = midiToHz(note);
      const bright = clamp(p.tone * 0.8 + vel * 0.45 * (0.4 + p.velsens), 0, 1.4);
      // Lower notes ring longer; the top of the keyboard is short.
      const len = p.decay * Math.pow(2, (60 - note) / 30);
      v.vel = vel;
      v.gain = (1 - p.velsens + p.velsens * vel) * 0.3 * Math.pow(2, (60 - note) / 60);
      v.attInc = 1 / Math.max(1, 0.002 * sr);
      v.att = v.env > 0 ? v.env : 0; // a stolen voice ramps from where it is (no click)
      v.env = v.att;
      v.dk = per60(len); v.rk = per60(p.release); v.released = false;
      v.on = true;
      const pos = clamp((note - 60) / 30, -1, 1) * p.spread;
      v.pl = Math.sqrt(0.5 - 0.5 * pos) * Math.SQRT2; v.pr = Math.sqrt(0.5 + 0.5 * pos) * Math.SQRT2;
      v.ham = p.hammer * (0.4 + 0.6 * vel); v.hk = per60(p.model === 1 ? 0.035 : 0.012);
      if (p.model === 1) {
        for (let k = 1; k <= PARTIALS; k++) {
          v.inc[k] = (f * k * Math.sqrt(1 + STRETCH * k * k)) / sr;
          v.amp[k] = k === 1 ? 1 : Math.pow(k, -(2.6 - 1.6 * bright));
          v.pe[k] = 1;
          v.pk[k] = per60(len / (1 + 0.7 * (k - 1)));
        }
        v.inc[0] = (f * Math.pow(2, p.detune / 1200)) / sr; // the second string
        v.amp[0] = 0.55; v.pe[0] = 1; v.pk[0] = v.pk[1]!;
        v.gain *= 0.75;
      } else {
        const bell = p.model === 2;
        v.ic = f / sr;
        v.im = (f * (bell ? 3.5 : 1)) / sr;
        v.it = (f * (bell ? 7.11 : 3.0) * Math.pow(2, p.detune / 1200)) / sr;
        v.idx = (bell ? 1.2 + 2.2 * bright : 0.3 + 2.4 * bright);
        v.ie = 1; v.ik = per60(bell ? 0.6 : 0.9);
        // After the bark the index settles to a floor that TONE sets (dull tine … glassy tine).
        v.floor = 0.12 + 0.4 * p.tone;
        v.te = bell ? 0.18 * bright : 0.22 + 0.35 * bright; v.tk = per60(bell ? 0.25 : 0.08);
      }
    };

    return {
      noteOn(note, vel) {
        if (!(vel > 0)) return;
        start(pool.take(note), note, clamp(vel, 0, 1));
      },
      noteOff(note) {
        for (const v of voices) if (v.note === note && v.on && !v.released) v.released = true;
      },
      panic() {
        for (const v of voices) { v.on = false; v.env = 0; v.hlp = 0; v.ham = 0; }
      },
      param(id, x) {
        switch (id) {
          case 'model': p.model = clamp(Math.round(x), 0, 2); break;
          case 'tone': p.tone = clamp(x, 0, 100) / 100; break;
          case 'decay': p.decay = clamp(x, 100, 20000) / 1000; break;
          case 'release': p.release = clamp(x, 5, 5000) / 1000; break;
          case 'trem': p.trem = clamp(x, 0, 100) / 100; break;
          case 'rate': p.rate = clamp(x, 0.1, 20); break;
          case 'drive': p.drive = clamp(x, 0, 100) / 100; break;
          case 'hammer': p.hammer = clamp(x, 0, 100) / 100; break;
          case 'velsens': p.velsens = clamp(x, 0, 100) / 100; break;
          case 'spread': p.spread = clamp(x, 0, 100) / 100; break;
          case 'detune': p.detune = clamp(x, 0, 50); break;
        }
      },
      render(out, off, frames) {
        let any = false;
        for (const v of voices) {
          if (!v.on) continue;
          any = true;
          const felt = p.model === 1;
          for (let i = 0; i < frames; i++) {
            // Envelope.
            if (v.att < 1) { v.att += v.attInc; if (v.att > 1) v.att = 1; v.env = v.att; }
            else v.env *= v.released ? v.rk : v.dk;
            let x: number;
            if (felt) {
              x = 0;
              for (let k = 0; k <= PARTIALS; k++) {
                x += Math.sin(TAU * v.ph[k]!) * v.amp[k]! * v.pe[k]!;
                let ph = v.ph[k]! + v.inc[k]!; if (ph >= 1) ph -= 1; v.ph[k] = ph;
                v.pe[k] = v.pe[k]! * v.pk[k]!;
              }
            } else {
              x = Math.sin(TAU * v.pc + v.idx * v.ie * Math.sin(TAU * v.pm)) + Math.sin(TAU * v.pt) * v.te;
              v.pc += v.ic; if (v.pc >= 1) v.pc -= 1;
              v.pm += v.im; if (v.pm >= 1) v.pm -= 1;
              v.pt += v.it; if (v.pt >= 1) v.pt -= 1;
              v.ie = v.floor + (v.ie - v.floor) * v.ik;
              v.te *= v.tk;
            }
            // Hammer thump: low-passed noise, a few ms long.
            if (v.ham > 1e-4) { v.hlp += (noise.next() * v.ham - v.hlp) * hamA; v.ham *= v.hk; x += v.hlp * 2.2; }
            const y = x * v.env * v.gain;
            const j = (off + i) * 2;
            out[j] = out[j]! + y * v.pl;
            out[j + 1] = out[j + 1]! + y * v.pr;
            if (v.att >= 1 && v.env < 1e-5) { v.on = false; v.env = 0; v.hlp = 0; v.ham = 0; break; }
          }
        }
        if (!any) { lfo += (p.rate * frames) / sr; lfo -= Math.floor(lfo); return; }
        // Tremolo as an auto-pan, then warmth.
        const g = 1 + p.drive * 3;
        const makeup = 1 / (1 + p.drive * 1.2);
        const dl = p.rate / sr;
        for (let i = 0; i < frames; i++) {
          const s = Math.sin(TAU * lfo) * p.trem;
          lfo += dl; if (lfo >= 1) lfo -= 1;
          const j = (off + i) * 2;
          const l = out[j]!; const r = out[j + 1]!;
          if (l === 0 && r === 0) continue;
          out[j] = softclip(l * (1 - 0.5 * s) * g) * makeup;
          out[j + 1] = softclip(r * (1 + 0.5 * s) * g) * makeup;
        }
      },
    };
  },
};
