/**
 * Capture (LI-001 §5.2): how the instrument radiates (`Radiator`) and how a stereo pair hears it
 * (`MicPair`, the shared RECORDING page: DISTANCE, POSITION, WIDTH, AIR).
 *
 * Nothing here makes sound by itself: no hiss, no noise floor, and the nearest microphone hears each
 * source with no added delay, so a note still starts on its exact sample. Width comes from geometry
 * (different distances, angles and arrival times per source), never from duplicating and delaying the
 * output.
 */

const C = 343;
const flush = (x: number): number => (x > -1e-20 && x < 1e-20 ? 0 : x);
const clamp01 = (x: number): number => (Number.isFinite(x) ? (x < 0 ? 0 : x > 1 ? 1 : x) : 0);

export interface RadiatorOptions {
  /** Radiating size, metres (a violin top ≈ 0.18, a cello ≈ 0.35, a horn bell ≈ 0.15, a kick head ≈ 0.25). */
  readonly size?: number;
  /** 0 omnidirectional … 1 strongly beaming highs (a trumpet bell). */
  readonly beaming?: number;
  /** Where the listener is: 0 on axis … 1 behind. */
  readonly angle?: number;
}

/**
 * Frequency-dependent radiation: a small radiator is inefficient below the frequency whose wavelength
 * matches it (lows are weaker, at most −12 dB), and highs beam along its axis, so off axis they fall
 * away. No delay, no added sound.
 */
export class Radiator {
  private aLow = 0; private aHigh = 0; private keepLow = 1; private beam = 0;
  private lpLow = 0; private lpHigh = 0;
  constructor(readonly sampleRate: number, o: RadiatorOptions = {}) { this.set(o); }

  set(o: RadiatorOptions): void {
    const size = Math.max(0.02, Math.min(3, Number.isFinite(o.size) ? o.size! : 0.3));
    const fLow = Math.max(15, Math.min(2000, C / (2 * Math.PI * size)));
    const fHigh = Math.max(600, Math.min(14000, (C / (Math.PI * size)) * 1.5));
    this.aLow = 1 - Math.exp((-2 * Math.PI * fLow) / this.sampleRate);
    this.aHigh = 1 - Math.exp((-2 * Math.PI * fHigh) / this.sampleRate);
    this.keepLow = 0.25;
    this.beam = clamp01(o.beaming ?? 0.3) * clamp01(o.angle ?? 0);
  }

  process(x: number): number {
    if (!Number.isFinite(x)) x = 0;
    this.lpLow = flush(this.lpLow + this.aLow * (x - this.lpLow));
    let y = x - (1 - this.keepLow) * this.lpLow;
    this.lpHigh = flush(this.lpHigh + this.aHigh * (y - this.lpHigh));
    y += (this.lpHigh - y) * this.beam;
    return y;
  }
  reset(): void { this.lpLow = 0; this.lpHigh = 0; }
}

/** The shared recording page (§5.2), each 0–1. */
export interface Perspective {
  /** 0 close (12 cm) … 1 far (6 m): direct-to-body balance, mechanical detail, highs, reflections. */
  readonly distance: number;
  /** Where along the instrument the pair is centred: 0 one end (hammers, bridge, keys) … 1 the other (tail, body, bell). */
  readonly position: number;
  /** 0 a coincident pair … 1 a wide spaced pair with outward-angled cardioids. */
  readonly width: number;
  /** Openness: a little more top and more early reflections. Never noise. */
  readonly air: number;
}

export interface MicSource {
  /** Where the source sits along the instrument, 0–1 (same axis as `position`). */
  readonly x: number;
  /** 0 a point (a hammer, a mouthpiece) … 1 diffuse (the whole body radiating): diffuse sources barely fall off with distance. */
  readonly spread?: number;
  /** Mechanical detail (key clicks, finger noise): falls off faster with distance. */
  readonly mechanical?: boolean;
}

export interface MicPairOptions {
  /** Length of the instrument, metres (default 1.5). */
  readonly size?: number;
  /** Early reflections of the floor and nearby walls (default true). */
  readonly reflections?: boolean;
}

/**
 * A stereo microphone pair in front of an instrument of `size` metres. Each source (`setSource`) is heard
 * by each microphone with its own gain (distance, cardioid angle), arrival time (relative to the nearer
 * microphone, so nothing is late) and high-frequency loss. Feed each source every sample with
 * `input(i, x)`, then `process(out)` writes L and R.
 */
export class MicPair {
  readonly sources: number;
  private readonly size: number;
  private readonly refl: boolean;
  private readonly inBuf: Float64Array;
  private readonly rings: Float64Array;
  private readonly ringLen: number;
  private w = 0;
  // Per source × mic (2): gain and delay now and target, and the high-loss filter state.
  private readonly g: Float64Array; private readonly gT: Float64Array;
  private readonly d: Float64Array; private readonly dT: Float64Array;
  private readonly lp: Float64Array; private readonly aT: Float64Array; private readonly a: Float64Array;
  private readonly x: Float64Array; private readonly spread: Float64Array; private readonly mech: Uint8Array;
  private readonly er: Float64Array; private erW = 0;
  /** Early-reflection taps: times at scale 1 (samples) and gains; the scale follows DISTANCE smoothly (no jumps). */
  private readonly tapT = new Float64Array(8);
  private readonly tapG = new Float64Array(8);
  private erScale = 1; private erScaleT = 1;
  private erLevel = 0; private erLevelT = 0;
  private airK = 0; private airKT = 0; private airA = 0; private airL = 0; private airR = 0;
  private readonly smooth: number;
  private p: Perspective = { distance: 0.3, position: 0.5, width: 0.5, air: 0.3 };
  private first = true;

  constructor(readonly sampleRate: number, sources = 4, o: MicPairOptions = {}) {
    const n = Math.max(1, Math.floor(sources));
    this.sources = n;
    this.size = Math.max(0.1, Math.min(12, o.size ?? 1.5));
    this.refl = o.reflections ?? true;
    this.inBuf = new Float64Array(n);
    // Arrival differences up to the instrument's length plus the widest spacing.
    this.ringLen = Math.ceil(((this.size + 1.2) / C) * sampleRate) + 4;
    this.rings = new Float64Array(n * this.ringLen);
    this.g = new Float64Array(n * 2); this.gT = new Float64Array(n * 2);
    this.d = new Float64Array(n * 2); this.dT = new Float64Array(n * 2);
    this.lp = new Float64Array(n * 2); this.aT = new Float64Array(n * 2); this.a = new Float64Array(n * 2);
    this.x = new Float64Array(n).fill(0.5); this.spread = new Float64Array(n); this.mech = new Uint8Array(n);
    this.er = new Float64Array(Math.ceil(0.05 * sampleRate) + 4);
    this.smooth = 1 - Math.exp(-1 / (0.03 * sampleRate));
    const ms = [2.3, 3.9, 5.6, 8.1, 11.7, 14.3, 19.1, 23.9];
    for (let t = 0; t < 8; t++) { this.tapT[t] = (ms[t]! * sampleRate) / 1000; this.tapG[t] = Math.pow(0.78, t) * (t % 2 ? -1 : 1) * 0.5; }
    this.update();
  }

  setSource(i: number, s: MicSource): void {
    if (i < 0 || i >= this.sources) return;
    this.x[i] = clamp01(s.x); this.spread[i] = clamp01(s.spread ?? 0); this.mech[i] = s.mechanical ? 1 : 0;
    this.update();
  }

  setPerspective(p: Partial<Perspective>): void {
    this.p = {
      distance: clamp01(p.distance ?? this.p.distance), position: clamp01(p.position ?? this.p.position),
      width: clamp01(p.width ?? this.p.width), air: clamp01(p.air ?? this.p.air),
    };
    this.update();
  }
  get perspective(): Perspective { return this.p; }

  private update(): void {
    const { distance, position, width, air } = this.p;
    const sr = this.sampleRate;
    const D = 0.12 + distance * distance * 5.88;
    const X = position * this.size;
    const spacing = width * 0.9;
    const aim = 0.2 + 0.6 * width; // cardioid aim, radians outward
    for (let i = 0; i < this.sources; i++) {
      const sx = this.x[i]! * this.size;
      let dMin = Infinity;
      const dist = [0, 0];
      for (let m = 0; m < 2; m++) {
        const mx = X + (m === 0 ? -spacing / 2 : spacing / 2);
        const dx = sx - mx;
        const dd = Math.sqrt(dx * dx + D * D);
        dist[m] = dd; if (dd < dMin) dMin = dd;
        const theta = Math.atan2(dx, D);
        const pattern = 0.5 + 0.5 * Math.cos(theta - (m === 0 ? -aim : aim));
        const k = this.mech[i] ? 1.3 : 0.75;
        const point = Math.min(3, Math.pow(0.6 / dd, k));
        const sp = this.spread[i]!;
        this.gT[i * 2 + m] = pattern * (point * (1 - sp) + 0.85 * sp);
        // High loss: distance and the off-axis cardioid; AIR opens it a little.
        const fc = Math.min(0.45 * sr, (19000 * (1 + 0.35 * air)) / (1 + 0.3 * dd + (this.mech[i] ? 0.4 * dd : 0)) * (0.7 + 0.3 * pattern));
        this.aT[i * 2 + m] = 1 - Math.exp((-2 * Math.PI * fc) / sr);
      }
      for (let m = 0; m < 2; m++) this.dT[i * 2 + m] = Math.min(this.ringLen - 3, ((dist[m]! - dMin) / C) * sr);
    }
    this.erLevelT = this.refl ? (0.05 + 0.3 * distance) * (0.6 + 0.8 * air) : 0;
    this.erScaleT = 0.5 + D / 3;
    this.airKT = 0.35 * air;
    this.airA = 1 - Math.exp((-2 * Math.PI * 7000) / sr);
    if (this.first) {
      this.g.set(this.gT); this.d.set(this.dT); this.a.set(this.aT);
      this.erLevel = this.erLevelT; this.erScale = this.erScaleT; this.airK = this.airKT; this.first = false;
    }
  }

  /** Add `x` to source i for this sample. */
  input(i: number, x: number): void { if (i >= 0 && i < this.sources && Number.isFinite(x)) this.inBuf[i] = this.inBuf[i]! + x; }

  /** Stereo out for this sample into out[0], out[1]; consumes this sample's inputs. */
  process(out: Float64Array): void {
    const sm = this.smooth; const L = this.ringLen; const w = this.w;
    let l = 0; let r = 0;
    for (let i = 0; i < this.sources; i++) {
      const base = i * L;
      this.rings[base + w] = this.inBuf[i]!;
      this.inBuf[i] = 0;
      for (let m = 0; m < 2; m++) {
        const k = i * 2 + m;
        const g = (this.g[k] = this.g[k]! + (this.gT[k]! - this.g[k]!) * sm);
        const d = (this.d[k] = this.d[k]! + (this.dT[k]! - this.d[k]!) * sm);
        const a = (this.a[k] = this.a[k]! + (this.aT[k]! - this.a[k]!) * sm);
        const n = Math.floor(d); const f = d - n;
        let p0 = w - n; if (p0 < 0) p0 += L;
        let p1 = p0 - 1; if (p1 < 0) p1 += L;
        const v = this.rings[base + p0]! + (this.rings[base + p1]! - this.rings[base + p0]!) * f;
        const y = (this.lp[k] = flush(this.lp[k]! + a * (v * g - this.lp[k]!)));
        if (m === 0) l += y; else r += y;
      }
    }
    this.w = w + 1 >= L ? 0 : w + 1;
    // AIR: a touch of top (a gentle shelf from a one-pole split), nothing added when silent.
    this.airK += (this.airKT - this.airK) * sm;
    this.airL = flush(this.airL + this.airA * (l - this.airL)); this.airR = flush(this.airR + this.airA * (r - this.airR));
    l += (l - this.airL) * this.airK; r += (r - this.airR) * this.airK;
    // Early reflections (no feedback, so they end exactly).
    this.erLevel += (this.erLevelT - this.erLevel) * sm;
    this.erScale += (this.erScaleT - this.erScale) * sm;
    if (this.erLevel > 1e-6) {
      const E = this.er; const n = E.length; const sc = this.erScale;
      E[this.erW] = 0.5 * (l + r);
      let el = 0; let erR = 0;
      for (let t = 0; t < 8; t++) {
        const d = Math.min(n - 3, Math.max(1, this.tapT[t]! * sc)); const k = Math.floor(d); const f = d - k;
        let p = this.erW - k; if (p < 0) p += n;
        let q = p - 1; if (q < 0) q += n;
        const v = (E[p]! + (E[q]! - E[p]!) * f) * this.tapG[t]!;
        if (t & 1) erR += v; else el += v;
      }
      this.erW = this.erW + 1 >= n ? 0 : this.erW + 1;
      l += el * this.erLevel; r += erR * this.erLevel;
    }
    out[0] = l; out[1] = r;
  }

  clear(): void { this.rings.fill(0); this.inBuf.fill(0); this.lp.fill(0); this.er.fill(0); this.airL = 0; this.airR = 0; }
}
