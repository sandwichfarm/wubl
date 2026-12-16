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
 * The strings that are free to ring: two octaves of comb resonators (C1–B2), each tuned to its key.
 * Their harmonics cover every pitch above, so a played G sets the C strings' third partial ringing
 * when the C dampers are off. Each comb opens with the sustain pedal, or while its own key is held.
 */
export class Sympathetic {
  static readonly COUNT = 24;
  static readonly FIRST = 24;
  private readonly buf: Float64Array[] = [];
  private readonly len = new Float64Array(Sympathetic.COUNT);
  private readonly pos = new Int32Array(Sympathetic.COUNT);
  private readonly lp = new Float64Array(Sympathetic.COUNT);
  /** Per-comb feedback now and target (open strings ring for seconds, damped ones die at once). */
  private readonly fb = new Float64Array(Sympathetic.COUNT);
  readonly open = new Float64Array(Sympathetic.COUNT);
  private readonly pan = new Float64Array(Sympathetic.COUNT);
  private fbOpen = 0.999;
  private fbClosed = 0.5;
  constructor(private readonly sr: number) {
    for (let i = 0; i < Sympathetic.COUNT; i++) { this.buf.push(new Float64Array(Math.ceil(sr / 28) + 4)); this.pan[i] = (i % 12) / 11 - 0.5; }
  }
  /** Tune comb i to f Hz with an open-string decay of t60 s. */
  tune(i: number, f: number, t60: number): void {
    this.len[i] = Math.min(this.buf[i]!.length - 3, this.sr / f - 0.5);
    if (i === 0) {
      this.fbOpen = Math.pow(10, -3 / (t60 * f));
      this.fbClosed = Math.pow(10, -3 / (0.08 * f));
    }
  }
  setDecay(fOpen: number): void { this.fbOpen = fOpen; }
  clear(): void { for (const b of this.buf) b.fill(0); this.lp.fill(0); }
  /** One sample in; stereo out. `amt` is the resonance level. */
  tick(input: number, o: Float64Array): void {
    let L = 0; let R = 0;
    for (let i = 0; i < Sympathetic.COUNT; i++) {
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
