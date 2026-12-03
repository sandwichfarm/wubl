import { softclip } from '@wubl/device';
import { Filter } from './parts.ts';

/**
 * The FX rack: ten modules in a user-set order, each skipped when off.
 * All buffers are made in the constructor; `process` never allocates.
 */

const TAU = 2 * Math.PI;

/** Current (modulated) FX settings, refreshed by the synth every control tick. */
export class FxVals {
  on = new Uint8Array(10);
  order = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  bpm = 120;
  hydet = 0.25; hyrate = 0.6; hymix = 0.5;
  dimode = 0; didrive = 0.25; dimix = 1;
  flrate = 0.25; flfb = 0.5; flmix = 0.5;
  phrate = 0.3; phfreq = 800; phfb = 0.4; phmix = 0.5;
  chrate = 0.8; chdepth = 0.4; chmix = 0.5;
  dlbeats = 0.75; dlfb = 0.4; dlping = 0; dlmix = 0.3;
  cothresh = -18; coratio = 4; comulti = 0; comix = 1;
  eqlow = 0; eqmid = 0; eqhigh = 0;
  xftype = 0; xfcut = 5000; xfres = 0.1; xfmix = 1;
  rvsize = 0.6; rvdamp = 0.5; rvwidth = 1; rvmix = 0.25;
}

class Line {
  readonly b: Float32Array; w = 0;
  constructor(n: number) { this.b = new Float32Array(n); }
  push(x: number): void { this.b[this.w] = x; this.w = this.w + 1 === this.b.length ? 0 : this.w + 1; }
  /** `d` samples ago, fractional. */
  tap(d: number): number {
    const n = this.b.length; let p = this.w - 1 - d; while (p < 0) p += n;
    const i = p | 0; const f = p - i; const a = this.b[i]!; const c = this.b[i + 1 === n ? 0 : i + 1]!;
    return a + (c - a) * f;
  }
  clear(): void { this.b.fill(0); this.w = 0; }
}

/** RBJ biquad, direct form I, stereo. */
class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  private readonly z = new Float64Array(8);
  set(kind: 'low' | 'peak' | 'high', f: number, q: number, db: number, sr: number): void {
    const A = Math.pow(10, db / 40); const w = (TAU * f) / sr; const c = Math.cos(w); const s = Math.sin(w); const al = s / (2 * q);
    let b0: number; let b1: number; let b2: number; let a0: number; let a1: number; let a2: number;
    if (kind === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
    else {
      const sq = 2 * Math.sqrt(A) * al; const sgn = kind === 'low' ? 1 : -1;
      b0 = A * ((A + 1) - sgn * (A - 1) * c + sq); b1 = sgn * 2 * A * ((A - 1) - sgn * (A + 1) * c); b2 = A * ((A + 1) - sgn * (A - 1) * c - sq);
      a0 = (A + 1) + sgn * (A - 1) * c + sq; a1 = -sgn * 2 * ((A - 1) + sgn * (A + 1) * c); a2 = (A + 1) + sgn * (A - 1) * c - sq;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  run(ch: number, x: number): number {
    const o = ch * 4; const z = this.z;
    const y = this.b0 * x + this.b1 * z[o]! + this.b2 * z[o + 1]! - this.a1 * z[o + 2]! - this.a2 * z[o + 3]!;
    z[o + 1] = z[o]!; z[o] = x; z[o + 3] = z[o + 2]!; z[o + 2] = y;
    return y;
  }
  clear(): void { this.z.fill(0); }
}

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];

export class Rack {
  private readonly sr: number;
  // HYPER: four detuned voices per side.
  private readonly hy = [new Line(4096), new Line(4096)]; private hyPh = 0;
  // DIST
  private dsHold = [0, 0]; private dsCount = 0; private readonly dsDc = [0, 0];
  // FLANGER, CHORUS
  private readonly fl = [new Line(1024), new Line(1024)]; private flPh = 0; private readonly flFb = [0, 0];
  private readonly ch = [new Line(4096), new Line(4096)]; private chPh = 0;
  // PHASER: six allpasses per side.
  private readonly ph = new Float64Array(12); private phPh = 0; private phN = 0; private readonly phA = new Float64Array(2); private readonly phFb = [0, 0];
  // DELAY
  private readonly dl: Line[]; private dlTime = 0; private readonly dlLp = [0, 0];
  // COMP: single envelope, or three bands (Linkwitz-Riley-ish via two one-pole splits).
  private coEnv = 0; private readonly coBand = new Float64Array(3); private readonly split = new Float64Array(4);
  // EQ
  private readonly eq = [new Biquad(), new Biquad(), new Biquad()]; private readonly eqKey = new Float64Array([NaN, NaN, NaN]);
  // FILTER
  private readonly xf: Filter; private readonly xfKey = new Float64Array([NaN, NaN, NaN]);
  // REVERB (Freeverb-style)
  private readonly combs: Line[]; private readonly combLp: Float64Array; private readonly aps: Line[];
  constructor(sr: number) {
    this.sr = sr;
    this.dl = [new Line(Math.ceil(sr * 4) + 4), new Line(Math.ceil(sr * 4) + 4)];
    this.xf = new Filter(sr);
    const scale = sr / 44100;
    this.combs = [0, 1].flatMap((c) => COMBS.map((n) => new Line(Math.round((n + c * 23) * scale))));
    this.combLp = new Float64Array(16);
    this.aps = [0, 1].flatMap((c) => ALLPASSES.map((n) => new Line(Math.round((n + c * 23) * scale))));
  }
  reset(): void {
    for (const l of [...this.hy, ...this.fl, ...this.ch, ...this.dl, ...this.combs, ...this.aps]) l.clear();
    this.dsHold = [0, 0]; this.dsDc[0] = this.dsDc[1] = 0; this.dsCount = 0; this.flFb[0] = this.flFb[1] = 0; this.ph.fill(0); this.phFb[0] = this.phFb[1] = 0;
    this.dlLp[0] = this.dlLp[1] = 0; this.coEnv = 0; this.coBand.fill(0); this.split.fill(0); this.combLp.fill(0);
    for (const e of this.eq) e.clear(); this.xf.reset(); this.dlTime = 0; this.eqKey.fill(NaN); this.xfKey.fill(NaN);
  }
  /** Run the enabled modules in order over `L`/`R` from `off` for `n` samples, in place. */
  process(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    for (let k = 0; k < 10; k++) {
      const m = v.order[k]!;
      if (!v.on[m]) continue;
      switch (m) {
        case 0: this.hyper(L, R, off, n, v); break;
        case 1: this.dist(L, R, off, n, v); break;
        case 2: this.flanger(L, R, off, n, v); break;
        case 3: this.phaser(L, R, off, n, v); break;
        case 4: this.chorus(L, R, off, n, v); break;
        case 5: this.delay(L, R, off, n, v); break;
        case 6: this.comp(L, R, off, n, v); break;
        case 7: this.eqz(L, R, off, n, v); break;
        case 8: this.filter(L, R, off, n, v); break;
        default: this.reverb(L, R, off, n, v);
      }
    }
  }
  private hyper(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const sr = this.sr; const inc = v.hyrate / sr; const depth = (0.3 + v.hydet * 6) * sr / 1000; const base = 12 * sr / 1000;
    for (let i = off; i < off + n; i++) {
      const l = L[i]!; const r = R[i]!;
      this.hy[0]!.push(l); this.hy[1]!.push(r);
      let wl = 0; let wr = 0;
      for (let j = 0; j < 4; j++) {
        const ph = this.hyPh + j * 0.25;
        const d = base + j * 2.3 * sr / 1000 + depth * (0.5 + 0.5 * Math.sin(TAU * ph));
        const a = this.hy[j & 1]!.tap(d);
        if (j & 1) wr += a; else wl += a;
      }
      this.hyPh += inc * (1 + v.hydet); if (this.hyPh >= 1) this.hyPh -= 1;
      // Wet: the dry voice with its two detuned twins, like a unison stack.
      L[i] = l + ((l + wl) * 0.5 - l) * v.hymix; R[i] = r + ((r + wr) * 0.5 - r) * v.hymix;
    }
  }
  private dist(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const g = 1 + v.didrive * v.didrive * 40; const mode = v.dimode; const mix = v.dimix;
    const hold = Math.max(1, Math.round(1 + v.didrive * 40));
    for (let i = off; i < off + n; i++) {
      for (let c = 0; c < 2; c++) {
        const A = c === 0 ? L : R; const x = A[i]!; const u = x * g; let y: number;
        switch (mode) {
          case 0: y = (Math.tanh(u + 0.25) - Math.tanh(0.25)) * 0.9; break;
          case 1: y = softclip(u); break;
          case 2: y = u > 1 ? 1 : u < -1 ? -1 : u; break;
          case 3: y = u > 0 ? 1 - Math.exp(-u) : -0.4 * (1 - Math.exp(u * 0.6)); break;
          case 4: { let t = (u + 1) * 0.25; t -= Math.floor(t); y = t < 0.5 ? 4 * t - 1 : 3 - 4 * t; break; }
          case 5: y = Math.sin(u * Math.PI * 0.5); break;
          case 6: { if (this.dsCount === 0) this.dsHold[c] = x; y = this.dsHold[c]!; break; }
          default: y = Math.abs(softclip(u)) * 1.5; break;
        }
        // DC blocker: rectifying and asymmetric curves add an offset.
        const dc = this.dsDc[c]! + (y - this.dsDc[c]!) * 0.0015; this.dsDc[c] = dc; y -= dc;
        A[i] = x + (y - x) * mix;
      }
      if (mode === 6) { this.dsCount++; if (this.dsCount >= hold) this.dsCount = 0; }
    }
  }
  private flanger(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const sr = this.sr; const inc = v.flrate / sr; const fb = v.flfb * 0.95;
    for (let i = off; i < off + n; i++) {
      for (let c = 0; c < 2; c++) {
        const A = c === 0 ? L : R; const x = A[i]!;
        const d = (0.3 + 3.5 * (0.5 + 0.5 * Math.sin(TAU * (this.flPh + c * 0.25)))) * sr / 1000;
        this.fl[c]!.push(x + this.flFb[c]! * fb);
        const y = this.fl[c]!.tap(d); this.flFb[c] = y;
        A[i] = x + (0.5 * (x + y) - x) * v.flmix;
      }
      this.flPh += inc; if (this.flPh >= 1) this.flPh -= 1;
    }
  }
  private phaser(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const sr = this.sr; const inc = v.phrate / sr;
    for (let i = off; i < off + n; i++) {
      for (let c = 0; c < 2; c++) {
        const A = c === 0 ? L : R; const x = A[i]!;
        if ((this.phN & 15) === 0) {
          const f = Math.min(sr * 0.22, v.phfreq * Math.pow(2, 1.5 * Math.sin(TAU * (this.phPh + c * 0.25))));
          const t = Math.tan((Math.PI * f) / sr); this.phA[c] = (t - 1) / (t + 1);
        }
        const a = this.phA[c]!;
        let u = x + this.phFb[c]! * v.phfb * 0.9;
        for (let s = 0; s < 6; s++) { const o = c * 6 + s; const y = a * u + this.ph[o]!; this.ph[o] = u - a * y; u = y; }
        this.phFb[c] = u;
        A[i] = x + (0.5 * (x + u) - x) * v.phmix;
      }
      this.phPh += inc; if (this.phPh >= 1) this.phPh -= 1;
      this.phN++;
    }
  }
  private chorus(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const sr = this.sr; const inc = v.chrate / sr; const depth = v.chdepth * 6 * sr / 1000;
    for (let i = off; i < off + n; i++) {
      for (let c = 0; c < 2; c++) {
        const A = c === 0 ? L : R; const x = A[i]!;
        this.ch[c]!.push(x);
        const d1 = 9 * sr / 1000 + depth * (0.5 + 0.5 * Math.sin(TAU * (this.chPh + c * 0.33)));
        const d2 = 15 * sr / 1000 + depth * (0.5 + 0.5 * Math.sin(TAU * (this.chPh + 0.5 + c * 0.33)));
        const y = 0.5 * (this.ch[c]!.tap(d1) + this.ch[c]!.tap(d2));
        A[i] = x + (y - x) * v.chmix;
      }
      this.chPh += inc; if (this.chPh >= 1) this.chPh -= 1;
    }
  }
  private delay(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const sr = this.sr;
    const target = Math.min(sr * 4, Math.max(1, (v.dlbeats * 60 / Math.max(20, v.bpm)) * sr));
    if (this.dlTime <= 0) this.dlTime = target;
    const lp = 1 - Math.exp((-TAU * 6000) / sr);
    for (let i = off; i < off + n; i++) {
      this.dlTime += (target - this.dlTime) * 0.0005;
      const l = L[i]!; const r = R[i]!;
      const yl = this.dl[0]!.tap(this.dlTime); const yr = this.dl[1]!.tap(this.dlTime);
      this.dlLp[0] = this.dlLp[0]! + lp * (yl - this.dlLp[0]!); this.dlLp[1] = this.dlLp[1]! + lp * (yr - this.dlLp[1]!);
      const fl = this.dlLp[0]! * v.dlfb * 0.98; const fr = this.dlLp[1]! * v.dlfb * 0.98;
      if (v.dlping) { this.dl[0]!.push((l + r) * 0.5 + fr); this.dl[1]!.push(fl); }
      else { this.dl[0]!.push(l + fl); this.dl[1]!.push(r + fr); }
      L[i] = l + yl * v.dlmix; R[i] = r + yr * v.dlmix;
    }
  }
  private comp(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const sr = this.sr; const att = 1 - Math.exp(-1 / (0.005 * sr)); const rel = 1 - Math.exp(-1 / (0.12 * sr));
    const th = v.cothresh; const slope = 1 - 1 / v.coratio;
    const makeup = Math.pow(10, (-th * slope * 0.5) / 20);
    const gain = (env: number): number => { const db = 20 * Math.log10(env + 1e-9); return db > th ? Math.pow(10, (-(db - th) * slope) / 20) : 1; };
    const a1 = 1 - Math.exp((-TAU * 150) / sr); const a2 = 1 - Math.exp((-TAU * 2500) / sr);
    for (let i = off; i < off + n; i++) {
      const l = L[i]!; const r = R[i]!;
      if (!v.comulti) {
        const lvl = Math.max(Math.abs(l), Math.abs(r));
        this.coEnv += (lvl - this.coEnv) * (lvl > this.coEnv ? att : rel);
        const g = gain(this.coEnv) * makeup;
        L[i] = l + (l * g - l) * v.comix; R[i] = r + (r * g - r) * v.comix;
      } else {
        // Three bands from two one-pole splits per side (low, mid, high sum back to the input).
        const S = this.split;
        S[0] = S[0]! + a1 * (l - S[0]!); S[1] = S[1]! + a1 * (r - S[1]!);
        S[2] = S[2]! + a2 * (l - S[2]!); S[3] = S[3]! + a2 * (r - S[3]!);
        let ol = 0; let or = 0;
        for (let b = 0; b < 3; b++) {
          const xl = b === 0 ? S[0]! : b === 1 ? S[2]! - S[0]! : l - S[2]!;
          const xr = b === 0 ? S[1]! : b === 1 ? S[3]! - S[1]! : r - S[3]!;
          const lvl = Math.max(Math.abs(xl), Math.abs(xr));
          const e = this.coBand[b]!; this.coBand[b] = e + (lvl - e) * (lvl > e ? att : rel);
          const g = gain(this.coBand[b]!) * makeup;
          ol += xl * g; or += xr * g;
        }
        L[i] = l + (ol - l) * v.comix; R[i] = r + (or - r) * v.comix;
      }
    }
  }
  private eqz(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const k = this.eqKey;
    if (k[0] !== v.eqlow || k[1] !== v.eqmid || k[2] !== v.eqhigh) {
      k[0] = v.eqlow; k[1] = v.eqmid; k[2] = v.eqhigh;
      this.eq[0]!.set('low', 150, 0.7, v.eqlow, this.sr); this.eq[1]!.set('peak', 1000, 0.7, v.eqmid, this.sr); this.eq[2]!.set('high', 6000, 0.7, v.eqhigh, this.sr);
    }
    for (let i = off; i < off + n; i++) {
      let l = L[i]!; let r = R[i]!;
      for (const e of this.eq) { l = e.run(0, l); r = e.run(1, r); }
      L[i] = l; R[i] = r;
    }
  }
  private filter(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const k = this.xfKey;
    if (k[0] !== v.xftype || k[1] !== v.xfcut || k[2] !== v.xfres) { k[0] = v.xftype; k[1] = v.xfcut; k[2] = v.xfres; this.xf.set(v.xftype, v.xfcut, v.xfres, 0, 0); }
    for (let i = off; i < off + n; i++) {
      const l = L[i]!; const r = R[i]!;
      this.xf.process(l, r);
      L[i] = l + (this.xf.out0 - l) * v.xfmix; R[i] = r + (this.xf.out1 - r) * v.xfmix;
    }
  }
  private reverb(L: Float32Array, R: Float32Array, off: number, n: number, v: FxVals): void {
    const fb = 0.7 + v.rvsize * 0.28; const damp = v.rvdamp * 0.4; const w = v.rvwidth;
    const wet1 = 0.5 * (1 + w); const wet2 = 0.5 * (1 - w);
    for (let i = off; i < off + n; i++) {
      const l = L[i]!; const r = R[i]!; const x = (l + r) * 0.015;
      let o0 = 0; let o1 = 0;
      for (let c = 0; c < 2; c++) {
        let acc = 0;
        for (let k = 0; k < 8; k++) {
          const j = c * 8 + k; const line = this.combs[j]!;
          const y = line.b[line.w]!;
          this.combLp[j] = y * (1 - damp) + this.combLp[j]! * damp;
          line.push(x + this.combLp[j]! * fb);
          acc += y;
        }
        for (let k = 0; k < 4; k++) {
          const line = this.aps[c * 4 + k]!; const b = line.b[line.w]!;
          line.push(acc + b * 0.5);
          acc = b - acc;
        }
        if (c === 0) o0 = acc; else o1 = acc;
      }
      const wl = o0 * wet1 + o1 * wet2; const wr = o1 * wet1 + o0 * wet2;
      L[i] = l * (1 - v.rvmix * 0.5) + wl * v.rvmix * 3; R[i] = r * (1 - v.rvmix * 0.5) + wr * v.rvmix * 3;
    }
  }
}
