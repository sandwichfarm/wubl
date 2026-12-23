import { Noise, clamp, softclip, type DeviceDefinition, type DeviceProcessor, type ParamSpec } from '@wubl/device';
import { auxSpan, defineSynth, meter, meterSpan, type VoiceCore } from '@wubl/op1/module';

/**
 * vocoder: a channel vocoder. The keys play a carrier synth; the sidechain
 * (protocol 0.3: another track's sound, or the live input, picked in the
 * studio) is the modulator. Both go through matching banks of band-pass
 * filters; each modulator band's envelope sets the level of the same carrier
 * band, so the carrier "speaks" with the modulator's spectrum.
 *
 * The OP-1 guide gives the four labels only; the mappings are inferred:
 *   Q WAVEFORM  the carrier: saw → square (0–33), square → narrowing pulse
 *               (33–66), then pulse → noise (66–99). Bright, buzzy carriers
 *               vocode clearest; noise lets consonants through.
 *   W FORMANT   shifts the carrier bands against the modulator bands by
 *               −1 .. +1 octave (50 = none): lower is a bigger, darker voice,
 *               higher a smaller one.
 *   E BANDS     how many bands, 4 .. 32 (log-spaced 100 Hz .. 8 kHz): few is
 *               robotic and smeared, many is intelligible.
 *   R MIX       0 is the plain carrier, 99 only the vocoded sound. Below 99
 *               the keys are audible with no sidechain at all.
 * Each band is a 4-pole band-pass (two biquads) on both sides; the follower
 * has a 2 ms attack and 30 ms release. Bands alternate a little left and
 * right. The modulator never reaches the output on its own: no note, no sound.
 */
export const params: readonly ParamSpec[] = [
  { id: 'wave', name: 'WAVEFORM', min: 0, max: 99, default: 20, step: 1 },
  { id: 'formant', name: 'FORMANT', min: 0, max: 99, default: 50, step: 1 },
  { id: 'bands', name: 'BANDS', min: 0, max: 99, default: 65, step: 1 },
  { id: 'mix', name: 'MIX', min: 0, max: 99, default: 85, step: 1 },
];
export const T1 = ['wave', 'formant', 'bands', 'mix'] as const;

export const F_LO = 100;
export const F_HI = 8000;
/** BANDS 0..99 → 4..32 bands. */
export const bandCount = (v: number): number => Math.round(4 + (clamp(v, 0, 99) / 99) * 28);
/** FORMANT 0..99 → carrier frequency ratio, 0.5 .. 2 (50 → 1). */
export const formantRatio = (v: number): number => Math.pow(2, (clamp(v, 0, 99) - 49.5) / 49.5);

/** Band centre k of n, log-spaced. */
export const bandHz = (k: number, n: number): number => F_LO * Math.pow(F_HI / F_LO, (k + 0.5) / n);

function blep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

/** The carrier: one waveform for all voices (the shared OP-1 layer does notes, envelope and play mode). */
const carrier = defineSynth({
  name: 'vocoder',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.5,
  create(sr) {
    let wave = 20 / 99;
    const noise = new Noise(0x5eed);
    const voice = (): VoiceCore => {
      let ph = 0;
      return {
        start(_vel, _hz, retrig) { if (retrig) ph = 0.3; },
        tick(hz, o) {
          const dt = Math.min(0.5, hz / sr);
          const t = ph;
          const pulse = (pw: number): number => (t < pw ? 1 : -1) + blep(t, dt) - blep((t - pw + 1) % 1, dt);
          let x: number;
          if (wave < 1 / 3) { const a = wave * 3; x = (2 * t - 1 - blep(t, dt)) * (1 - a) + pulse(0.5) * a; }
          else if (wave < 2 / 3) x = pulse(0.5 - 0.42 * (wave - 1 / 3) * 3);
          else { const a = (wave - 2 / 3) * 3; x = pulse(0.08) * (1 - 0.75 * a) + noise.next() * 0.9 * a; }
          ph += dt; if (ph >= 1) ph -= 1;
          o[0] = x; o[1] = x;
        },
      };
    };
    return {
      param(id, v) { if (id === 'wave') wave = clamp(v / 99, 0, 1); },
      voice: () => voice(),
    };
  },
});

/** Two cascaded RBJ band-pass biquads per band (0 dB peak), transposed direct form II. */
class BandBank {
  n = 0;
  private b0 = new Float64Array(0);
  private a1 = new Float64Array(0);
  private a2 = new Float64Array(0);
  /** States: [s1, s2] for stage 1 then stage 2, per band. */
  private s = new Float64Array(0);
  constructor(private readonly sr: number) {}

  /** Retune to n bands at `ratio` × the analysis centres. Keeps the state when n is unchanged. */
  tune(n: number, ratio: number): void {
    if (n !== this.n) {
      this.n = n;
      this.b0 = new Float64Array(n); this.a1 = new Float64Array(n); this.a2 = new Float64Array(n);
      this.s = new Float64Array(n * 4);
    }
    // Bandwidth: one band's share of the range (in octaves), a little overlapped.
    const bw = (Math.log2(F_HI / F_LO) / n) * 1.15;
    for (let k = 0; k < n; k++) {
      const f = Math.min(this.sr * 0.45, bandHz(k, n) * ratio);
      const w = (2 * Math.PI * f) / this.sr;
      const alpha = Math.sin(w) * Math.sinh((Math.LN2 / 2) * bw * (w / Math.sin(w)));
      const a0 = 1 + alpha;
      this.b0[k] = alpha / a0; this.a1[k] = (-2 * Math.cos(w)) / a0; this.a2[k] = (1 - alpha) / a0;
    }
  }

  /** Advance the two cascades and the envelope together, in sample order.
   * Keep the four delays of each band local until this chunk is complete. */
  add(k: number, car: BandBank, mix: BandMix, frames: number, quiet: boolean): void {
    const j = k * 4;
    const mb = this.b0[k]!, ma1 = this.a1[k]!, ma2 = this.a2[k]!;
    const cb = car.b0[k]!, ca1 = car.a1[k]!, ca2 = car.a2[k]!;
    let m0 = this.s[j]!, m1 = this.s[j + 1]!, m2 = this.s[j + 2]!, m3 = this.s[j + 3]!;
    let c0 = car.s[j]!, c1 = car.s[j + 1]!, c2 = car.s[j + 2]!, c3 = car.s[j + 3]!;
    const { speech, keys, left, right, attack, release } = mix;
    const pl = mix.pan[2 * k]!, pr = mix.pan[2 * k + 1]!;
    let envelope = mix.follow[k]!;
    for (let i = 0; i < frames; i++) {
      const m = speech[i]!;
      const first = mb * m + m0;
      m0 = -ma1 * first + m1;
      m1 = -mb * m - ma2 * first;
      const voice = mb * first + m2;
      m2 = -ma1 * voice + m3;
      m3 = -mb * first - ma2 * voice;
      const level = voice < 0 ? -voice : voice;
      envelope += (level - envelope) * (level > envelope ? attack : release);
      if (quiet) continue;

      // Even at zero envelope the carrier state matters on reconnection.
      const c = keys[i]!;
      const stage = cb * c + c0;
      c0 = -ca1 * stage + c1;
      c1 = -cb * c - ca2 * stage;
      const tone = cb * stage + c2;
      c2 = -ca1 * tone + c3;
      c3 = -cb * stage - ca2 * tone;
      const sample = tone * envelope;
      left[i] = left[i]! + sample * pl;
      right[i] = right[i]! + sample * pr;
    }
    mix.follow[k] = envelope;
    this.s[j] = m0;
    this.s[j + 1] = m1;
    this.s[j + 2] = m2;
    this.s[j + 3] = m3;
    car.s[j] = c0;
    car.s[j + 1] = c1;
    car.s[j + 2] = c2;
    car.s[j + 3] = c3;
  }

  /** Largest state magnitude (to skip a silent carrier bank). */
  energy(): number { let m = 0; for (const v of this.s) { const a = v < 0 ? -v : v; if (a > m) m = a; } return m; }
  reset(): void { this.s.fill(0); }
}

// Stage mono inputs once. Bands accumulate in their original order at full
// precision, with just one Float32 rounding at the final dry/wet mix.
const CHUNK = 256;

class BandMix {
  readonly speech = new Float64Array(CHUNK);
  readonly keys = new Float64Array(CHUNK);
  readonly left = new Float64Array(CHUNK);
  readonly right = new Float64Array(CHUNK);
  readonly attack: number;
  readonly release: number;
  follow = new Float64Array(0);
  pan = new Float64Array(0);

  constructor(sr: number) {
    this.attack = 1 - Math.exp(-1 / (0.002 * sr));
    this.release = 1 - Math.exp(-1 / (0.03 * sr));
  }

  resize(n: number): void {
    this.follow = new Float64Array(n);
    this.pan = new Float64Array(n * 2);
    for (let k = 0; k < n; k++) {
      const p = (k % 2 ? 1 : -1) * 0.35;
      this.pan[k * 2] = Math.sqrt(0.5 * (1 - p)) * Math.SQRT2;
      this.pan[k * 2 + 1] = Math.sqrt(0.5 * (1 + p)) * Math.SQRT2;
    }
  }

  read(out: Float32Array, sc: Float32Array | null, start: number, frames: number): number {
    let peak = 0;
    for (let i = 0; i < frames; i++) {
      const j = 2 * (start + i);
      const m = sc ? (sc[j]! + sc[j + 1]!) * 0.5 : 0;
      const level = Math.abs(m);
      if (level > peak) peak = level;
      this.speech[i] = m;
      this.keys[i] = (out[j]! + out[j + 1]!) * 0.5;
      this.left[i] = 0;
      this.right[i] = 0;
    }
    return peak;
  }

  write(out: Float32Array, start: number, frames: number, gain: number, mix: number): void {
    for (let i = 0; i < frames; i++) {
      const j = 2 * (start + i);
      out[j] = softclip(out[j]! * (1 - mix) + this.left[i]! * gain * mix);
      out[j + 1] = softclip(out[j + 1]! * (1 - mix) + this.right[i]! * gain * mix);
    }
  }
}

export const definition: DeviceDefinition = {
  ...carrier,
  name: 'vocoder',
  sidechain: true,
  create(env): DeviceProcessor {
    const sr = env.sampleRate;
    const inner = carrier.create(env);
    const mod = new BandBank(sr);
    const car = new BandBank(sr);
    let n = bandCount(65); let ratio = 1; let mix = 85 / 99;
    const bands = new BandMix(sr);
    const retune = (): void => {
      if (mod.n !== n) bands.resize(n);
      mod.tune(n, 1);
      car.tune(n, ratio);
    };
    retune();
    let carrierQuiet = true;
    return {
      ...inner,
      param(id, v) {
        if (id === 'formant') { ratio = formantRatio(v); car.tune(n, ratio); return; }
        if (id === 'bands') { const m = bandCount(v); if (m !== n) { n = m; retune(); } return; }
        if (id === 'mix') { mix = clamp(v / 99, 0, 1); return; }
        inner.param?.(id, v);
      },
      panic() {
        inner.panic?.();
        mod.reset(); car.reset(); bands.follow.fill(0); carrierQuiet = true;
      },
      render(out, offset, frames, ctx) {
        inner.render(out, offset, frames, ctx);
        const sc = ctx.sidechain;
        const end = offset + frames;
        // A carrier span that is silent, with its bank rung out, needs no carrier filtering: only the analysis runs.
        let silent = true;
        for (let i = offset * 2; i < end * 2; i++) if (out[i] !== 0) { silent = false; break; }
        if (silent && car.energy() < 1e-7) { car.reset(); carrierQuiet = true; } else carrierQuiet = false;
        // Make-up gain, measured (test/behaviour): a modulator at speech level (rms 0.1) vocodes to about the
        // carrier's own level. Narrower bands pass less of both sides, hence the n^0.73.
        const g = 22 * Math.pow(n, 0.73);
        let scPeak = 0;
        for (let start = offset; start < end; start += CHUNK) {
          const count = Math.min(end - start, CHUNK);
          const peak = bands.read(out, sc, start, count);
          if (peak > scPeak) scPeak = peak;
          for (let k = 0; k < n; k++) mod.add(k, car, bands, count, carrierQuiet);
          if (!carrierQuiet) bands.write(out, start, count, g, mix);
        }
        meterSpan(out, offset, frames, sr);
        auxSpan(scPeak, frames, sr);
        // The screen's band display: follower levels, scaled to read 0..1 on speech-level input.
        if (!meter.bands || meter.bands.length !== n) meter.bands = new Float32Array(n);
        for (let k = 0; k < n; k++) meter.bands[k] = Math.min(1, bands.follow[k]! * 4);
      },
    };
  },
};
