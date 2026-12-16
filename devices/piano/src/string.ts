/**
 * One piano string as a digital waveguide (Smith; Bank & Välimäki; Rauhala & Välimäki):
 * a delay line closed by a frequency-dependent loss filter, a cascade of identical first-order
 * allpasses that makes the partials sharp the way a stiff string's are (f_k = k·f₁·√((1+Bk²)/(1+B))),
 * and a first-order Thiran allpass for the fraction of a sample the pitch needs.
 *
 * The design is numeric, not tabled: for a note's f₁ and B we search the allpass coefficient that
 * puts the first partials where stiffness puts them, then size the delay so the fundamental is exact
 * (every filter's phase delay at f₁ included). Tests measure the rendered partials against B.
 */

const TAU = 2 * Math.PI;

/** Phase delay (samples) of the allpass (a + z⁻¹)/(1 + a z⁻¹) at ω (radians/sample). */
export function apDelay(a: number, w: number): number {
  const s = Math.sin(w); const c = Math.cos(w);
  const ph = Math.atan2(-s, a + c) - Math.atan2(-a * s, 1 + a * c);
  return -ph / w;
}

/** Phase delay (samples) of the one-pole loss filter g(1+b)/(1 + b z⁻¹) at ω. */
export function lossDelay(b: number, w: number): number {
  return -Math.atan2(b * Math.sin(w), 1 + b * Math.cos(w)) / w;
}

/** |H(ω)| of the one-pole loss filter without its gain g. */
const lossMag = (b: number, w: number): number => (1 + b) / Math.sqrt(1 + 2 * b * Math.cos(w) + b * b);

/**
 * A one-pole loss filter that loses `g1` per period at ω₁ and `g2` (≤ g1) at ω₂.
 * Returns { g, b } for y = g(1+b)·x − b·y₁.
 */
export function designLoss(g1: number, g2: number, w1: number, w2: number): { g: number; b: number } {
  const want = Math.min(1, g2 / g1);
  let lo = -0.999; let hi = 0;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    const r = lossMag(mid, w2) / lossMag(mid, w1);
    if (r > want) hi = mid; else lo = mid;
  }
  const b = (lo + hi) / 2;
  const g = Math.min(0.999995, g1 / lossMag(b, w1));
  return { g, b };
}

/** The frequency of partial k of a stiff string whose first partial is f1. */
export const partial = (f1: number, B: number, k: number): number => k * f1 * Math.sqrt((1 + B * k * k) / (1 + B));

export interface Dispersion { readonly a: number; readonly m: number }

/**
 * Fit `m` identical allpasses to stiffness B at f1 (sample rate sr): least squares on the loop delay
 * each partial needs, partials up to `kMax` or 0.42·sr. The loss filter's own dispersion is included.
 */
export function fitDispersion(f1: number, B: number, sr: number, lossB: number, m: number): Dispersion {
  if (m <= 0 || B <= 0) return { a: 0, m: 0 };
  const w1 = (TAU * f1) / sr;
  const ks: number[] = [];
  // The partials that carry the pitch and the timbre's inharmonic colour: up to the 18th, below 8 kHz.
  for (let k = 2; k <= 18; k++) { const f = partial(f1, B, k); if (f > 0.42 * sr || f > 8000) break; ks.push(k); }
  if (ks.length === 0) return { a: 0, m: 0 };
  const err = (a: number): number => {
    const base = sr / f1 - m * apDelay(a, w1) - lossDelay(lossB, w1);
    let e = 0;
    for (const k of ks) {
      const fk = partial(f1, B, k); const wk = (TAU * fk) / sr;
      const d = base + m * apDelay(a, wk) + lossDelay(lossB, wk) - (k * sr) / fk;
      // Weighted by frequency error in cents-ish terms (delay error relative to the loop), lower partials count more.
      const rel = d / ((k * sr) / fk);
      e += (rel * rel) / k;
    }
    return e;
  };
  // Golden-section search over a ∈ (−0.97, 0).
  let lo = -0.97; let hi = 0;
  const g = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - g * (hi - lo); let x2 = lo + g * (hi - lo);
  let e1 = err(x1); let e2 = err(x2);
  for (let i = 0; i < 40; i++) {
    if (e1 < e2) { hi = x2; x2 = x1; e2 = e1; x1 = hi - g * (hi - lo); e1 = err(x1); }
    else { lo = x1; x1 = x2; e1 = e2; x2 = lo + g * (hi - lo); e2 = err(x2); }
  }
  const a = (lo + hi) / 2;
  // The cascade must leave room for at least two samples of plain delay.
  if (sr / f1 - m * apDelay(a, w1) < 3) return m > 1 ? fitDispersion(f1, B, sr, lossB, m - 1) : { a: 0, m: 0 };
  return { a, m };
}

/** How many allpass sections a note gets: many in the bass (many partials below Nyquist), few up top. */
export const sectionsFor = (f1: number): number => (f1 < 45 ? 16 : f1 < 70 ? 12 : f1 < 110 ? 10 : f1 < 300 ? 8 : f1 < 600 ? 6 : f1 < 1200 ? 4 : f1 < 2400 ? 2 : 1);

export interface StringDesign {
  /** Integer delay. */
  readonly n: number;
  /** Thiran coefficient for the fractional part. */
  readonly c: number;
  readonly g: number; readonly b: number;
  readonly a: number; readonly m: number;
}

/**
 * The whole loop for a string at `f1` Hz: loss filter from the decay times at f₁ and at a
 * high reference frequency, dispersion from B, and the delay that puts f₁ exactly where asked.
 */
export function designString(f1: number, B: number, sr: number, t60Low: number, t60High: number, fHigh: number, disp?: (lossB: number) => Dispersion): StringDesign {
  const w1 = (TAU * f1) / sr;
  const wh = (TAU * Math.min(fHigh, 0.45 * sr)) / sr;
  const perPeriod = (t60: number): number => Math.pow(10, -3 / (Math.max(0.005, t60) * f1));
  const { g, b } = designLoss(perPeriod(t60Low), perPeriod(Math.min(t60Low, t60High)), w1, Math.max(wh, w1 * 1.01));
  const d = disp ? disp(b) : fitDispersion(f1, B, sr, b, sectionsFor(f1));
  const total = sr / f1 - d.m * apDelay(d.a, w1) - lossDelay(b, w1);
  // Integer part plus a Thiran fraction in [0.5, 1.5): refine twice with the Thiran's real phase delay at f₁.
  let n = Math.max(1, Math.floor(total - 0.5));
  let frac = total - n;
  let c = (1 - frac) / (1 + frac);
  for (let i = 0; i < 3; i++) {
    const got = apDelay(c, w1);
    frac += (total - n) - got;
    frac = Math.min(1.9, Math.max(0.1, frac));
    c = (1 - frac) / (1 + frac);
  }
  return { n, c, g, b, a: d.a, m: d.m };
}

/** The pitch (Hz) the loop actually resonates at near f: solves ω·D(ω) = 2π for the first mode. */
export function loopPitch(s: StringDesign, sr: number, f: number, k = 1): number {
  const D = (w: number): number => s.n + s.m * apDelay(s.a, w) + lossDelay(s.b, w) + apDelay(s.c, w);
  let w = (TAU * f) / sr;
  for (let i = 0; i < 30; i++) w = (TAU * k) / D(w);
  return (w * sr) / TAU;
}
