import { FractionalDelay } from '@wubl/device';

/**
 * The resonating bore (§9.3, §9.5), shared by every model: one air column as two travelling-wave delay
 * lines (the library's `FractionalDelay`) joined where the player excites it.
 *
 * - **Reeds** sit at a point β along an equivalent cylinder open at both ends (after Scavone's
 *   cylindrical model of a cone): β = 0.5 is exactly a cylinder closed at the reed (only odd modes have a
 *   pressure maximum there: the clarinet), a small β a truncated cone (every mode: oboe, bassoon). SHAPE
 *   moves β between the two. `incoming()` is the pressure the waves bring to the reed, `inject(x)` sends
 *   the reed's flow into both directions.
 * - **Jets** blow across the open end: `returning()` is the wave arriving back at the mouth after a full
 *   round trip, `feed(x)` sends the jet's drive in.
 *
 * The reflection at the far end loses energy through a linear-phase low-pass (a triangle kernel mixed with
 * the straight path): the harmonics below the tone-hole lattice's cutoff reflect almost whole and keep
 * the note going; those above it mostly leave (§9.5). Every harmonic is delayed alike, so the modes stay
 * harmonic and the note stays in tune at any dynamic (a recursive loss filter pulls a mode-locked reed
 * sharp by up to 30 cents as the spectrum fills in). With these losses a soft note is nearly sinusoidal
 * and a loud one, with the reed beating, fills in up to the cutoff, as a real clarinet does.
 *
 * `radiated` is the wave arriving at the open end. What leaves it (rising with frequency up to the
 * tone-hole cutoff, then falling) is shaped by the device's radiation chain, so the balance between the
 * fundamental and the harmonics is set by the model's cutoff rather than by the loop's loss.
 */
export class Bore {
  private readonly a: FractionalDelay;
  private readonly b: FractionalDelay;
  /** Loop delay (samples) now, its target, and the per-sample glide toward it. */
  private D = 100; private Dt = 100; private glideK = 1;
  private bend = 1;
  beta = 0.5;
  /**
   * Loss: a linear-phase low-pass (two cascaded boxcars of length L: a triangle kernel, constant delay
   * L − 1) mixed with the straight path by `depth`, then the per-pass gain g. Low harmonics reflect almost
   * whole, those above about sr/L (the tone-hole lattice's cutoff) lose up to `depth` per pass.
   */
  private L = 1; private depth = 0.5; private g = 0.99;
  private readonly hist = new Float64Array(256); private readonly hist2 = new Float64Array(256); private hp = 0;
  private s1 = 0; private s2 = 0; private resync = 0;
  private aIn = 0; private bIn = 0; private bRaw = 0;
  /** The transmitted (radiated) wave of the last sample. */
  radiated = 0;
  private quiet = 0;
  idle = true;
  /**
   * Extra loss per pass once the player has stopped (the lips and tongue settle on the reed, the mouth
   * closes over the embouchure hole): 1 while playing. Without it the column's lowest frequencies, which
   * the reed's nonlinearity keeps feeding, die away over many seconds.
   */
  damping = 1;

  constructor(readonly sampleRate: number, lowestHz: number) {
    const len = Math.ceil(sampleRate / Math.max(10, lowestHz)) + 16;
    this.a = new FractionalDelay(len);
    this.b = new FractionalDelay(len);
  }

  /**
   * Tune the bore to `hz` (the sounding pitch) with this reflection loss. `glide` > 0 moves there over
   * about that many samples (fingers changing during a slur), 0 jumps. `extra` is delay the exciter adds
   * (samples), taken off the tube so the loop keeps its period.
   */
  tune(hz: number, t60: number, depth: number, cutoff: number, glide = 0): void {
    const f = Math.max(10, Number.isFinite(hz) ? hz : 220);
    const period = this.sampleRate / f;
    // The kernel's first null sits 1.6× above the cutoff; never longer than a quarter of the period.
    const L = Math.max(1, Math.min(Math.floor(period / 4), Math.round(this.sampleRate / (1.6 * Math.max(200, cutoff))), 120));
    if (L !== this.L) {
      // A new length mid-note (a slur across the throat, say): re-sum the kept history for it, no dropout.
      this.L = L; const h = this.hist; const h2 = this.hist2; const n = h.length; let a = 0; let c = 0;
      for (let k = 0; k < L; k++) { const i = (this.hp - 1 - k + 2 * n) % n; a += h[i]!; c += h2[i]!; }
      this.s1 = a; this.s2 = c;
    }
    this.depth = L > 1 ? Math.max(0, Math.min(0.95, depth)) : 0;
    this.Dt = Math.max(4, period - (L - 1));
    // The loss passes the fundamental at (1 − depth) + depth·(sin(Lω/2) / (L·sin(ω/2)))²; g makes the T60 there.
    const wf = (2 * Math.PI * f) / this.sampleRate;
    const box = L > 1 ? Math.sin((L * wf) / 2) / (L * Math.sin(wf / 2)) : 1;
    const h = 1 - this.depth + this.depth * box * box;
    this.g = Math.min(0.9995, Math.pow(10, -3 / (Math.max(0.01, t60) * f)) / Math.max(1e-6, h));
    if (glide > 0 && !this.idle) this.glideK = 1 - Math.exp(-1 / Math.max(1, glide));
    else { this.D = this.Dt; this.glideK = 1; }
  }

  /** Pitch bend as a frequency factor (vibrato, the embouchure, a scoop), applied at once. */
  setBend(factor: number): void { this.bend = factor > 0.5 && factor < 2 ? factor : 1; }

  private advance(): number {
    if (this.D !== this.Dt) { this.D += (this.Dt - this.D) * this.glideK; if (Math.abs(this.D - this.Dt) < 1e-6) this.D = this.Dt; }
    return this.D / this.bend;
  }

  private loss(x: number): number {
    const L = this.L;
    if (L <= 1) return x * this.g * this.damping;
    const h = this.hist; const h2 = this.hist2; const n = h.length; const p = this.hp;
    // Running sums (re-summed exactly now and then so rounding cannot drift).
    const old = h[(p - L + n) % n]!;
    h[p] = x; this.s1 += x - old;
    const y = this.s1 / L;
    const old2 = h2[(p - L + n) % n]!;
    h2[p] = y; this.s2 += y - old2;
    const tri = this.s2 / L;
    const straight = h[(p - (L - 1) + n) % n]!;
    this.hp = p + 1 === n ? 0 : p + 1;
    if (++this.resync >= 8192) {
      this.resync = 0; let a = 0; let c = 0;
      for (let k = 0; k < L; k++) { a += h[(this.hp - 1 - k + 2 * n) % n]!; c += h2[(this.hp - 1 - k + 2 * n) % n]!; }
      this.s1 = a; this.s2 = c;
    }
    return ((1 - this.depth) * straight + this.depth * tri) * this.g * this.damping;
  }

  /** Reed mode: the pressure the two waves bring to the reed this sample. */
  incoming(): number {
    const D = this.advance();
    // β places the reed along the whole loop, the loss filter's delay included (it sits on the long side).
    const dA = Math.max(2, (D + this.L - 1) * this.beta); const dB = Math.max(2, D - dA);
    // The short segment is lossless while playing (its losses are lumped into the long one's, which
    // keeps the threshold and tuning where the measurements put them), but not once the air stops.
    this.aIn = -this.a.read(dA) * this.damping;
    const raw = this.b.read(dB);
    const refl = this.loss(raw);
    this.bRaw = raw; this.bIn = -refl;
    this.radiated = raw;
    return this.aIn + this.bIn;
  }
  /** Reed mode: the reed's injection x goes both ways. */
  inject(x: number): void {
    if (!Number.isFinite(x)) x = 0;
    this.a.write(this.bIn + x);
    this.b.write(this.aIn + x);
    this.settle(x);
  }

  /** Jet mode: the wave back at the mouth after a full round trip (both open ends invert: +1). */
  returning(): number {
    const D = this.advance();
    const raw = this.b.read(D);
    const refl = this.loss(raw);
    this.bRaw = raw; this.bIn = refl;
    this.radiated = raw;
    return refl;
  }
  feed(x: number): void {
    if (!Number.isFinite(x)) x = 0;
    this.b.write(this.bIn + x);
    this.settle(x);
  }

  private settle(x: number): void {
    const v = Math.abs(this.bRaw) + Math.abs(x);
    if (v < 1e-9) { if (++this.quiet > this.D + 8) this.clear(); }
    else { this.quiet = 0; this.idle = false; }
  }

  /** Approximate peak level in the bore now (for voice freeing). */
  get level(): number { return Math.abs(this.bRaw); }

  clear(): void {
    this.a.clear(); this.b.clear();
    this.hist.fill(0); this.hist2.fill(0); this.s1 = 0; this.s2 = 0; this.hp = 0; this.resync = 0;
    this.aIn = this.bIn = this.bRaw = 0; this.radiated = 0;
    this.quiet = 0; this.idle = true; this.D = this.Dt; this.glideK = 1; this.damping = 1;
  }
}
