/**
 * Everything after the strings: the undamped strings that answer the played ones (sympathetic
 * resonance), the soundboard, and the room. All of it is exactly silent until something feeds it,
 * and `clear()` empties it at once (panic).
 */

/** A feedback delay network: N lines, Householder mixing, one-pole damping per line. Stereo out. */
export class Fdn {
  private readonly bufs: Float64Array[];
  private readonly lens: Int32Array;
  private readonly pos: Int32Array;
  private readonly lp: Float64Array;
  private readonly g: Float64Array;
  private damp = 0.3;
  private readonly n: number;
  private readonly x: Float64Array;
  constructor(private readonly sr: number, private readonly baseMs: readonly number[], maxScale: number) {
    this.n = baseMs.length;
    this.bufs = baseMs.map((ms) => new Float64Array(Math.ceil((ms * maxScale * sr) / 1000) + 4));
    this.lens = new Int32Array(this.n); this.pos = new Int32Array(this.n);
    this.lp = new Float64Array(this.n); this.g = new Float64Array(this.n); this.x = new Float64Array(this.n);
    this.set(1, 1, 0.3);
  }
  /** Delay lengths scaled by `scale`, decay to −60 dB in `t60` s at low frequencies, `damp` 0…0.95 dulls the tail. */
  set(scale: number, t60: number, damp: number): void {
    for (let i = 0; i < this.n; i++) {
      const len = Math.max(8, Math.min(this.bufs[i]!.length - 2, Math.round((this.baseMs[i]! * scale * this.sr) / 1000)));
      this.lens[i] = len;
      this.g[i] = Math.pow(10, (-3 * len) / (Math.max(0.05, t60) * this.sr));
    }
    this.damp = damp;
  }
  clear(): void { for (const b of this.bufs) b.fill(0); this.lp.fill(0); this.x.fill(0); }
  /** One sample in (mono), stereo out written into o[0], o[1]. */
  tick(input: number, o: Float64Array): void {
    const n = this.n; const x = this.x;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const b = this.bufs[i]!; let p = this.pos[i]! - this.lens[i]!; if (p < 0) p += b.length;
      const v = b[p]!;
      const l = this.lp[i]! + (v - this.lp[i]!) * (1 - this.damp);
      this.lp[i] = Math.abs(l) < 1e-25 ? 0 : l;
      x[i] = l * this.g[i]!;
      sum += x[i]!;
    }
    const h = (2 / n) * sum;
    let L = 0; let R = 0;
    for (let i = 0; i < n; i++) {
      const b = this.bufs[i]!; const p = this.pos[i]!;
      b[p] = x[i]! - h + input;
      this.pos[i] = p + 1 >= b.length ? 0 : p + 1;
      if (i & 1) R += x[i]!; else L += x[i]!;
    }
    o[0] = L; o[1] = R;
  }
}

/**
 * The strings that are free to ring: up to three octaves of comb resonators (C1–B3), each tuned to its
 * key. Their harmonics cover every pitch above, so a played G sets the C strings' third partial ringing
 * when the C dampers are off. Each comb opens with the sustain pedal, or while its own key is held.
 *
 * QUALITY picks how many of them are computed (`setRange`): C2–B2 at SKETCH, C1–B2 at PLAY, C1–B3 at
 * RENDER. A comb leaving the range is emptied, so coming back is deterministic.
 */
export class Sympathetic {
  /** Combs at PLAY. */
  static readonly COUNT = 24;
  static readonly MAX = 36;
  static readonly FIRST = 24;
  private readonly buf: Float64Array[] = [];
  private readonly len = new Float64Array(Sympathetic.MAX);
  private readonly pos = new Int32Array(Sympathetic.MAX);
  private readonly lp = new Float64Array(Sympathetic.MAX);
  /** Per-comb feedback now and target (open strings ring for seconds, damped ones die at once). */
  private readonly fb = new Float64Array(Sympathetic.MAX);
  readonly open = new Float64Array(Sympathetic.MAX);
  private readonly pan = new Float64Array(Sympathetic.MAX);
  private fbOpen = 0.999;
  private fbClosed = 0.5;
  private lo = 0;
  private hi = Sympathetic.COUNT;
  /** Whether the feedback has been set yet: a fresh or emptied comb starts where an idle one rests. */
  private primed = false;
  /** How far the pedal alone lifts the dampers (0…1): where an idle comb's feedback rests. */
  base = 0;
  constructor(private readonly sr: number) {
    for (let i = 0; i < Sympathetic.MAX; i++) { this.buf.push(new Float64Array(Math.ceil(sr / 28) + 4)); this.pan[i] = (i % 12) / 11 - 0.5; }
  }
  /** Tune comb i to f Hz with an open-string decay of t60 s (and `closed` s with the damper on: worn felt damps slower). */
  tune(i: number, f: number, t60: number, closed = 0.08): void {
    this.len[i] = Math.min(this.buf[i]!.length - 3, this.sr / f - 0.5);
    if (i === 0) {
      this.fbOpen = Math.pow(10, -3 / (t60 * f));
      this.fbClosed = Math.pow(10, -3 / (closed * f));
    }
  }
  /** The combs computed: [lo, hi). */
  setRange(lo: number, hi: number): void {
    lo = Math.max(0, Math.min(Sympathetic.MAX, lo)); hi = Math.max(lo, Math.min(Sympathetic.MAX, hi));
    for (let i = 0; i < Sympathetic.MAX; i++) if ((i < lo || i >= hi) && i >= this.lo && i < this.hi) this.clearOne(i);
    this.lo = lo; this.hi = hi;
  }
  setDecay(fOpen: number): void { this.fbOpen = fOpen; }
  private clearOne(i: number): void { this.buf[i]!.fill(0); this.lp[i] = 0; this.fb[i] = this.fbClosed + (this.fbOpen - this.fbClosed) * this.base; }
  clear(): void { for (const b of this.buf) b.fill(0); this.lp.fill(0); this.primed = false; }
  /** One sample in; stereo out. `amt` is the resonance level. */
  tick(input: number, o: Float64Array): void {
    let L = 0; let R = 0;
    if (!this.primed) { for (let i = 0; i < Sympathetic.MAX; i++) this.fb[i] = this.fbClosed + (this.fbOpen - this.fbClosed) * this.base; this.primed = true; }
    for (let i = this.lo; i < this.hi; i++) {
      const target = this.fbClosed + (this.fbOpen - this.fbClosed) * this.open[i]!;
      const fb = (this.fb[i] = this.fb[i]! + (target - this.fb[i]!) * 0.002);
      const b = this.buf[i]!; const p = this.pos[i]!;
      let r = p - this.len[i]!; if (r < 0) r += b.length;
      const r0 = Math.floor(r); const fr = r - r0;
      const a = b[r0]!; const c = b[r0 + 1 >= b.length ? 0 : r0 + 1]!;
      const v = a + (c - a) * fr;
      // The string's own losses: a gentle low-pass in the loop, so it rings like wire, not a comb.
      const l = (this.lp[i] = this.lp[i]! * 0.35 + v * 0.65);
      const y = l * fb;
      b[p] = Math.abs(y) < 1e-25 ? input * this.open[i]! : y + input * this.open[i]!;
      this.pos[i] = p + 1 >= b.length ? 0 : p + 1;
      L += v * (0.5 - this.pan[i]!); R += v * (0.5 + this.pan[i]!);
    }
    o[0] = L; o[1] = R;
  }
}

/** A 2-in/2-out early-reflection tap set (the lid and the room's first bounces). */
export class Early {
  private readonly buf: Float64Array;
  private pos = 0;
  private readonly taps: { d: number; gl: number; gr: number }[] = [];
  constructor(private readonly sr: number) { this.buf = new Float64Array(Math.ceil(sr * 0.12) + 2); }
  set(scale: number): void {
    const ms = [7.1, 11.3, 17.9, 23.3, 31.7, 41.9, 53.1, 67.7];
    this.taps.length = 0;
    ms.forEach((m, i) => {
      const d = Math.min(this.buf.length - 1, Math.round((m * scale * this.sr) / 1000));
      const g = 0.62 * Math.pow(0.82, i);
      this.taps.push({ d, gl: i % 2 ? g * 0.55 : g, gr: i % 2 ? g : g * 0.55 });
    });
  }
  clear(): void { this.buf.fill(0); }
  tick(input: number, o: Float64Array): void {
    const b = this.buf; b[this.pos] = input;
    let L = 0; let R = 0;
    for (const t of this.taps) { let p = this.pos - t.d; if (p < 0) p += b.length; const v = b[p]!; L += v * t.gl; R += v * t.gr; }
    this.pos = this.pos + 1 >= b.length ? 0 : this.pos + 1;
    o[0] = L; o[1] = R;
  }
}
