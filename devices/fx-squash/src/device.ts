import { clamp, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * fx-squash: three-band upward and downward compression, the "squash it
 * flat, then turn it up" sound electronic producers reach for on basses,
 * leads, vocals and whole buses.
 *
 * The input is split into LOW, MID and HIGH with Linkwitz-Riley crossovers
 * (24 dB/oct, the bands sum back flat). In each band one detector drives two
 * compressors that share a threshold: above it, DOWN pulls loud parts down
 * hard; below it, UP lifts quiet parts (tails, room, breaths, reverb) up
 * towards it. The band is then made up, given its own gain, summed, and
 * blended with the dry signal by DEPTH. TIME scales every attack and release.
 *
 * DEPTH = 0 passes the input through unchanged. Above that, the dry part of the
 * blend is the band split summed back unprocessed, so it lines up in phase
 * with the wet part and a partial DEPTH doesn't comb at the crossovers.
 */

const db = (id: string, name: string, min: number, max: number, def: number): ParamSpec => ({ id, name, min, max, default: def, unit: 'dB', step: 0.1 });
const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });

export const params: readonly ParamSpec[] = [
  pct('depth', 'DEPTH', 50),
  pct('time', 'TIME', 50),
  pct('up', 'UP', 100),
  pct('down', 'DOWN', 100),
  db('low', 'LOW', -24, 24, 0),
  db('mid', 'MID', -24, 24, 0),
  db('high', 'HIGH', -24, 24, 0),
  db('out', 'OUT', -24, 24, 0),
  db('in', 'IN', -24, 24, 0),
  { id: 'xlo', name: 'X LOW', min: 40, max: 400, default: 90, curve: 'exp', unit: 'Hz' },
  { id: 'xhi', name: 'X HIGH', min: 800, max: 9000, default: 2500, curve: 'exp', unit: 'Hz' },
];

/** Per band, LOW MID HIGH: the shared threshold, makeup at full DOWN, and base attack/release. */
const THRESH = [-34, -36, -32];
const MAKEUP = [17, 19, 15];
const ATTACK_MS = [45, 22, 12];
const RELEASE_MS = [280, 260, 140];
/** Above the threshold: 30:1. Below it: 4:1 upward, never more than +30 dB. */
const DOWN_SLOPE = 1 - 1 / 30;
const UP_SLOPE = 1 - 1 / 4;
const UP_MAX = 30;
/** Below this band level, upward gain fades out over 12 dB, so the noise floor is left alone. */
const FLOOR = -78;
/** Soft knee width for both compressors, dB. */
const KNEE = 6;

/**
 * What the surface draws, written by render and read by the surface. Both run in
 * the module's own frame. Display only: nothing here reaches the audio.
 */
export const meters = {
  /** Band level going into the compressors, dB. */
  level: [-120, -120, -120],
  /** Upward and downward gain applied in each band now, dB (up ≥ 0, down ≤ 0). */
  up: [0, 0, 0],
  down: [0, 0, 0],
  /** Output peak, 0..1, with a ~300 ms fall. */
  out: 0,
};
export const THRESHOLDS: readonly number[] = THRESH;

/** Transposed direct form II biquad, one channel. */
class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  private z1 = 0; private z2 = 0;
  /** RBJ cookbook, Q = 1/√2: Butterworth lowpass, highpass, or its allpass. */
  set(kind: 'lp' | 'hp' | 'ap', hz: number, sr: number): void {
    const w = (2 * Math.PI * Math.min(hz, sr * 0.45)) / sr;
    const cw = Math.cos(w); const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
    const a0 = 1 + alpha;
    let b0: number, b1: number, b2: number;
    if (kind === 'lp') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; }
    else if (kind === 'hp') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; }
    else { b0 = 1 - alpha; b1 = -2 * cw; b2 = 1 + alpha; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = (-2 * cw) / a0; this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
  clear(): void { this.z1 = this.z2 = 0; }
}

/** One channel of the 3-band Linkwitz-Riley split. LR4 = two Butterworth biquads in series. */
class Split {
  private readonly lo = [new Biquad(), new Biquad()];
  private readonly rest = [new Biquad(), new Biquad()];
  private readonly mid = [new Biquad(), new Biquad()];
  private readonly hi = [new Biquad(), new Biquad()];
  /** The low band goes through the upper crossover's allpass, so all three bands share its phase. */
  private readonly loAp = new Biquad();
  l = 0; m = 0; h = 0;
  set(xlo: number, xhi: number, sr: number): void {
    for (const f of this.lo) f.set('lp', xlo, sr);
    for (const f of this.rest) f.set('hp', xlo, sr);
    for (const f of this.mid) f.set('lp', xhi, sr);
    for (const f of this.hi) f.set('hp', xhi, sr);
    this.loAp.set('ap', xhi, sr);
  }
  run(x: number): void {
    this.l = this.loAp.run(this.lo[1]!.run(this.lo[0]!.run(x)));
    const r = this.rest[1]!.run(this.rest[0]!.run(x));
    this.m = this.mid[1]!.run(this.mid[0]!.run(r));
    this.h = this.hi[1]!.run(this.hi[0]!.run(r));
  }
  clear(): void { for (const f of [...this.lo, ...this.rest, ...this.mid, ...this.hi, this.loAp]) f.clear(); this.l = this.m = this.h = 0; }
}

/** Linear ramp to a target over a fixed time, exact on arrival. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  set(t: number, snap: boolean): void {
    this.target = t;
    if (snap) { this.value = t; this.left = 0; return; }
    this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc;
    return this.value;
  }
}

/** Gain change for a band at `level` dB (power), before makeup. Writes [up ≥ 0, down ≤ 0] into `out`. */
export function bandCurve(level: number, thresh: number, up: number, down: number, out: number[]): void {
  const over = level - thresh;
  // Downward: soft knee around the threshold, then DOWN_SLOPE dB off per dB over.
  let d = 0;
  if (over >= KNEE / 2) d = -over * DOWN_SLOPE;
  else if (over > -KNEE / 2) { const k = over + KNEE / 2; d = (-DOWN_SLOPE * k * k) / (2 * KNEE); }
  // Upward: the mirror image below the threshold, capped, and faded out near the floor.
  let u = 0;
  const under = -over;
  if (under >= KNEE / 2) u = under * UP_SLOPE;
  else if (under > -KNEE / 2) { const k = under + KNEE / 2; u = (UP_SLOPE * k * k) / (2 * KNEE); }
  if (u > UP_MAX) u = UP_MAX;
  const fade = (level - FLOOR) / 12;
  if (fade < 1) u *= fade > 0 ? fade : 0;
  out[0] = u * up; out[1] = d * down;
}

/** Output ceiling: linear to 0.8, then a soft shoulder that never passes 1. */
const ceiling = (x: number): number => {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
  return x < 0 ? -y : y;
};

const dbToGain = (d: number): number => Math.pow(10, d / 20);

export const definition: DeviceDefinition = {
  name: 'fx-squash',
  role: 'effect',
  offlineSpans: true,
  color: '#FF3D7F',
  params,
  pages: [
    { name: 'SQUASH', params: ['depth', 'time', 'up', 'down'] },
    { name: 'BANDS', params: ['low', 'mid', 'high', 'out'] },
    { name: 'SPLIT', params: ['in', 'xlo', 'xhi'] },
  ],
  // Factory presets: the four SQUASH controls. The surface's buttons set just those; the shell's preset
  // menu (and agents) set those and put everything else back to its default.
  presets: [
    { name: 'LIGHT', values: { depth: 25, time: 70, up: 50, down: 70 } },
    { name: 'MEDIUM', values: { depth: 50, time: 50, up: 100, down: 100 } },
    { name: 'HEAVY', values: { depth: 100, time: 25, up: 100, down: 100 } },
  ],
  surface: { w: 480, h: 240 },
  create({ sampleRate: sr }) {
    const sL = new Split(); const sR = new Split();
    let xlo = 90; let xhi = 2500;
    const resplit = (): void => { sL.set(xlo, xhi, sr); sR.set(xlo, xhi, sr); };
    resplit();
    const depth = new Ramp(0.5, 20, sr);
    const inG = new Ramp(1, 20, sr); const outG = new Ramp(1, 20, sr);
    const bandG = [new Ramp(1, 20, sr), new Ramp(1, 20, sr), new Ramp(1, 20, sr)];
    let up = 1; let down = 1; let time = 0.5;
    // Detector state per band: smoothed power (stereo-linked), and its coefficients.
    const env = [0, 0, 0];
    const aAtk = [0, 0, 0]; const aRel = [0, 0, 0];
    const retime = (): void => {
      const f = Math.pow(4, time * 2 - 1); // 0 → ×¼, 50 % → ×1, 100 % → ×4
      for (let b = 0; b < 3; b++) {
        aAtk[b] = 1 - Math.exp(-1 / ((ATTACK_MS[b]! * f) / 1000 * sr));
        aRel[b] = 1 - Math.exp(-1 / ((RELEASE_MS[b]! * f) / 1000 * sr));
      }
    };
    retime();
    // The gain curve is evaluated every CTRL samples and ramped between; that keeps log/pow out of the inner loop.
    const CTRL = 16;
    let tick = 0;
    const gNow = [1, 1, 1]; const gStep = [0, 0, 0]; const ud = [0, 0];
    let started = false;
    let outPeak = 0;
    const fall = Math.exp(-1 / (0.3 * sr));

    const control = (): void => {
      for (let b = 0; b < 3; b++) {
        const level = 10 * Math.log10(env[b]! + 1e-24);
        bandCurve(level, THRESH[b]!, up, down, ud);
        const u = ud[0]!; const d = ud[1]!;
        const target = dbToGain(u + d + MAKEUP[b]! * down);
        meters.level[b] = level; meters.up[b] = u; meters.down[b] = d;
        gStep[b] = (target - gNow[b]!) / CTRL;
      }
    };

    return {
      param(id, v) {
        switch (id) {
          case 'depth': depth.set(clamp(v, 0, 100) / 100, !started); break;
          case 'time': time = clamp(v, 0, 100) / 100; retime(); break;
          case 'up': up = clamp(v, 0, 100) / 100; break;
          case 'down': down = clamp(v, 0, 100) / 100; break;
          case 'low': bandG[0]!.set(dbToGain(clamp(v, -24, 24)), !started); break;
          case 'mid': bandG[1]!.set(dbToGain(clamp(v, -24, 24)), !started); break;
          case 'high': bandG[2]!.set(dbToGain(clamp(v, -24, 24)), !started); break;
          case 'out': outG.set(dbToGain(clamp(v, -24, 24)), !started); break;
          case 'in': inG.set(dbToGain(clamp(v, -24, 24)), !started); break;
          case 'xlo': xlo = clamp(v, 40, 400); resplit(); break;
          case 'xhi': xhi = clamp(v, 800, 9000); resplit(); break;
        }
      },
      panic() {
        sL.clear(); sR.clear();
        env[0] = env[1] = env[2] = 0; gStep[0] = gStep[1] = gStep[2] = 0; tick = 0;
        // Back to the resting gain (what the curve gives for silence), as at the start.
        control();
        for (let b = 0; b < 3; b++) { gNow[b] = gNow[b]! + gStep[b]! * CTRL; gStep[b] = 0; }
      },
      render(out, off, frames, ctx) {
        if (!started) {
          started = true;
          // Start each band's gain where the curve says for silence, so the first block doesn't ramp in from unity.
          control();
          for (let b = 0; b < 3; b++) { gNow[b] = gNow[b]! + gStep[b]! * CTRL; gStep[b] = 0; }
        }
        const inp = ctx.input;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          const dp = depth.next(); const ig = inG.next(); const og = outG.next();
          const g0 = bandG[0]!.next(); const g1 = bandG[1]!.next(); const g2 = bandG[2]!.next();
          if (dp === 0 && depth.target === 0) {
            // Bypass, but keep the split and detectors running so turning DEPTH up doesn't click.
            sL.run(xl * ig); sR.run(xr * ig);
            out[j] = xl; out[j + 1] = xr;
          } else {
            sL.run(xl * ig); sR.run(xr * ig);
            const lL = sL.l, mL = sL.m, hL = sL.h, lR = sR.l, mR = sR.m, hR = sR.h;
            // Dry, phase-matched: the split summed back unprocessed (without IN gain).
            const inv = ig > 0 ? 1 / ig : 0;
            const nl = (lL + mL + hL) * inv; const nr = (lR + mR + hR) * inv;
            const wl = (lL * gNow[0]! * g0 + mL * gNow[1]! * g1 + hL * gNow[2]! * g2) * og;
            const wr = (lR * gNow[0]! * g0 + mR * gNow[1]! * g1 + hR * gNow[2]! * g2) * og;
            // Fade from the true input to the phase-matched dry over the first 5 % of DEPTH.
            const k = dp >= 0.05 ? 1 : dp / 0.05;
            const dl = xl + k * (nl - xl); const dr = xr + k * (nr - xr);
            out[j] = ceiling(dl + dp * (wl - dl));
            out[j + 1] = ceiling(dr + dp * (wr - dr));
          }
          // Detectors: stereo-linked band power with per-band attack/release.
          const pl = sL.l * sL.l > sR.l * sR.l ? sL.l * sL.l : sR.l * sR.l;
          const pm = sL.m * sL.m > sR.m * sR.m ? sL.m * sL.m : sR.m * sR.m;
          const ph = sL.h * sL.h > sR.h * sR.h ? sL.h * sL.h : sR.h * sR.h;
          env[0] = env[0]! + (pl - env[0]!) * (pl > env[0]! ? aAtk[0]! : aRel[0]!);
          env[1] = env[1]! + (pm - env[1]!) * (pm > env[1]! ? aAtk[1]! : aRel[1]!);
          env[2] = env[2]! + (ph - env[2]!) * (ph > env[2]! ? aAtk[2]! : aRel[2]!);
          gNow[0] = gNow[0]! + gStep[0]!; gNow[1] = gNow[1]! + gStep[1]!; gNow[2] = gNow[2]! + gStep[2]!;
          if (++tick >= CTRL) { tick = 0; control(); }
          const a = Math.max(Math.abs(out[j]!), Math.abs(out[j + 1]!));
          outPeak = a > outPeak ? a : outPeak * fall;
        }
        meters.out = outPeak;
      },
    };
  },
};
