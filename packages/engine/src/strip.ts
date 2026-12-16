/**
 * Strip and slot DSP that the shell runs itself (issue #45): per-strip high- and low-pass filters and stereo
 * width, the delay lines of latency compensation, and an effect slot's mid/side mode and dry/wet blend.
 *
 * The mixers (the AudioWorklet, the Rust mixer) only ever see a chain's output after this: strip filters and
 * width are applied to a chain's output before it goes to the mixer ring or the bus sums, so their direct path
 * (fader and pan) is unchanged. Everything here is pure and deterministic, so an export is the same bytes as
 * playback from the same start.
 *
 * State (filter memory, delay lines) is kept per stable key (a strip's id, a device instance, a mix edge) and is
 * reset when a block does not follow on from the last one (a stall or a skip, the start of an offline render).
 * Settings that do nothing (no filter, width 1, delay 0, a slot at full wet in stereo) pass the block through
 * untouched, without a copy.
 */

/** A strip's tone and width settings (tracks, groups and returns). */
export interface StripSettings {
  /** High-pass cutoff in Hz (12 dB/oct). Absent or 0: off. */
  readonly hpf?: number;
  /** Low-pass cutoff in Hz (12 dB/oct). Absent or ≥ `FILTER_MAX`: off. */
  readonly lpf?: number;
  /** Stereo width: 0 = mono, 1 = unchanged (default), 2 = double the side. */
  readonly width?: number;
}

/** Lowest cutoff a strip filter takes (Hz). */
export const FILTER_MIN = 20;
/** Highest cutoff (Hz): a low-pass here or above is off. */
export const FILTER_MAX = 20000;
export const WIDTH_MAX = 2;
/** The most frames of latency the shell compensates per device (one second at 48 kHz). */
export const LATENCY_MAX = 48000;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A clean high-pass cutoff, or undefined for off. */
export function normalHpf(v: unknown): number | undefined {
  return finite(v) && v > 0 ? Math.min(FILTER_MAX, Math.max(FILTER_MIN, v)) : undefined;
}
/** A clean low-pass cutoff, or undefined for off. */
export function normalLpf(v: unknown): number | undefined {
  return finite(v) && v > 0 && v < FILTER_MAX ? Math.max(FILTER_MIN, v) : undefined;
}
/** A clean width, or undefined for 1 (unchanged). */
export function normalWidth(v: unknown): number | undefined {
  if (!finite(v)) return undefined;
  const w = Math.min(WIDTH_MAX, Math.max(0, v));
  return w === 1 ? undefined : w;
}

/** Whether these settings change the sound at all. */
export function stripActive(s: StripSettings | undefined): boolean {
  return !!s && (normalHpf(s.hpf) !== undefined || normalLpf(s.lpf) !== undefined || normalWidth(s.width) !== undefined);
}

// ---------------------------------------------------------------- biquad

/**
 * A stereo RBJ biquad (transposed direct form II, double-precision state), low- or high-pass, Butterworth
 * (Q = 1/√2): 12 dB/oct, the cutoff is the -3 dB point.
 */
export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private zl1 = 0; private zl2 = 0; private zr1 = 0; private zr2 = 0;
  private f = -1;

  constructor(readonly type: 'lowpass' | 'highpass', freq: number, private readonly sampleRate: number) { this.set(freq); }

  /** Set the cutoff (Hz); the state is kept, so a move does not click. */
  set(freq: number): void {
    const f = Math.min(this.sampleRate * 0.49, Math.max(1, freq));
    if (f === this.f) return;
    this.f = f;
    const w0 = (2 * Math.PI * f) / this.sampleRate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
    const a0 = 1 + alpha;
    if (this.type === 'lowpass') {
      this.b0 = (1 - cos) / 2 / a0; this.b1 = (1 - cos) / a0; this.b2 = this.b0;
    } else {
      this.b0 = (1 + cos) / 2 / a0; this.b1 = -(1 + cos) / a0; this.b2 = this.b0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  reset(): void { this.zl1 = this.zl2 = this.zr1 = this.zr2 = 0; }

  /** Filter interleaved stereo `src` into `dst` (may be the same array). */
  process(src: Float32Array, dst: Float32Array, frames: number): void {
    const { b0, b1, b2, a1, a2 } = this;
    let zl1 = this.zl1, zl2 = this.zl2, zr1 = this.zr1, zr2 = this.zr2;
    for (let i = 0; i < frames; i++) {
      const xl = src[i * 2]!;
      const xr = src[i * 2 + 1]!;
      const yl = b0 * xl + zl1;
      zl1 = b1 * xl - a1 * yl + zl2;
      zl2 = b2 * xl - a2 * yl;
      const yr = b0 * xr + zr1;
      zr1 = b1 * xr - a1 * yr + zr2;
      zr2 = b2 * xr - a2 * yr;
      dst[i * 2] = yl;
      dst[i * 2 + 1] = yr;
    }
    // Flush denormals: a long silence after sound must not slow the filter down.
    this.zl1 = Math.abs(zl1) < 1e-30 ? 0 : zl1; this.zl2 = Math.abs(zl2) < 1e-30 ? 0 : zl2;
    this.zr1 = Math.abs(zr1) < 1e-30 ? 0 : zr1; this.zr2 = Math.abs(zr2) < 1e-30 ? 0 : zr2;
  }
}

// ---------------------------------------------------------------- width

/**
 * Stereo width in place, by mid/side: M = (L+R)/2, S = (L−R)/2 × `width`, L = M+S, R = M−S.
 * Width 0 makes L and R exactly equal; width 1 is skipped (identity).
 */
export function applyWidth(pcm: Float32Array, frames: number, width: number): void {
  if (width === 1) return;
  for (let i = 0; i < frames; i++) {
    const l = pcm[i * 2]!;
    const r = pcm[i * 2 + 1]!;
    const m = (l + r) * 0.5;
    const s = (l - r) * 0.5 * width;
    pcm[i * 2] = m + s;
    pcm[i * 2 + 1] = m - s;
  }
}

// ---------------------------------------------------------------- one strip

/** One strip's filters and width, with state across blocks. */
export class StripDsp {
  private hp: Biquad | null = null;
  private lp: Biquad | null = null;
  private next = NaN;

  constructor(private readonly sampleRate: number) {}

  /**
   * Strip block `t0` (interleaved stereo, `frames` long). Returns `pcm` itself when the settings do nothing,
   * else a new array. A block that does not follow the last one starts the filters from silence.
   */
  process(pcm: Float32Array, t0: number, frames: number, s: StripSettings | undefined): Float32Array {
    const hpf = normalHpf(s?.hpf);
    const lpf = normalLpf(s?.lpf);
    const width = normalWidth(s?.width) ?? 1;
    const contiguous = t0 === this.next;
    this.next = t0 + frames;
    if (hpf === undefined) this.hp = null;
    if (lpf === undefined) this.lp = null;
    if (hpf === undefined && lpf === undefined && width === 1) return pcm;
    if (!contiguous) { this.hp?.reset(); this.lp?.reset(); }
    const out = new Float32Array(frames * 2);
    let src = pcm;
    if (hpf !== undefined) {
      if (!this.hp) this.hp = new Biquad('highpass', hpf, this.sampleRate); else this.hp.set(hpf);
      this.hp.process(src, out, frames);
      src = out;
    }
    if (lpf !== undefined) {
      if (!this.lp) this.lp = new Biquad('lowpass', lpf, this.sampleRate); else this.lp.set(lpf);
      this.lp.process(src, out, frames);
      src = out;
    }
    if (src !== out) out.set(pcm.subarray(0, frames * 2));
    applyWidth(out, frames, width);
    return out;
  }
}

/** Strip DSP state by strip id. */
export class StripBank {
  private readonly strips = new Map<string, StripDsp>();
  constructor(private readonly sampleRate: number) {}

  /** Strip `id`'s block `t0`: `pcm` itself when `s` does nothing (and its state is dropped), else a new array. */
  process(id: string, t0: number, pcm: Float32Array, frames: number, s: StripSettings | undefined): Float32Array {
    if (!stripActive(s)) { this.strips.delete(id); return pcm; }
    let d = this.strips.get(id);
    if (!d) { d = new StripDsp(this.sampleRate); this.strips.set(id, d); }
    return d.process(pcm, t0, frames, s);
  }

  clear(): void { this.strips.clear(); }
  get size(): number { return this.strips.size; }
}

// ---------------------------------------------------------------- delay lines

/** A stereo delay of a whole number of frames, with state across blocks. */
export class DelayLine {
  private readonly buf: Float32Array;
  private pos = 0;
  next = NaN;

  constructor(readonly frames: number) { this.buf = new Float32Array(Math.max(1, frames) * 2); }

  /** Delay block `pcm` (`n` frames): returns a new array, the first `frames` frames from the end of the last block. */
  process(pcm: Float32Array | null, n: number): Float32Array {
    const out = new Float32Array(n * 2);
    const d = this.frames;
    const buf = this.buf;
    let pos = this.pos;
    for (let i = 0; i < n; i++) {
      const k = pos * 2;
      out[i * 2] = buf[k]!;
      out[i * 2 + 1] = buf[k + 1]!;
      buf[k] = pcm ? pcm[i * 2]! : 0;
      buf[k + 1] = pcm ? pcm[i * 2 + 1]! : 0;
      pos = pos + 1 === d ? 0 : pos + 1;
    }
    this.pos = pos;
    return out;
  }
}

/** Delay lines by key (a mix edge, a slot's dry path). */
export class DelayBank {
  private readonly lines = new Map<string, DelayLine>();

  /**
   * Delay block `t0` of `key` by `delay` frames. Delay 0 returns `pcm` itself (and drops the line). A null `pcm`
   * is silence, so the line keeps time. A new delay, or a block that does not follow the last one, starts the
   * line from silence.
   */
  process(key: string, t0: number, pcm: Float32Array | null, frames: number, delay: number): Float32Array | null {
    if (!(delay > 0)) { this.lines.delete(key); return pcm; }
    let line = this.lines.get(key);
    if (!line || line.frames !== delay || line.next !== t0) { line = new DelayLine(delay); this.lines.set(key, line); }
    line.next = t0 + frames;
    return line.process(pcm, frames);
  }

  clear(): void { this.lines.clear(); }
  get size(): number { return this.lines.size; }
}

// ---------------------------------------------------------------- effect slots

/** An effect slot's mid/side mode: process only the mid or only the side. Absent: stereo. */
export type SlotMs = 'mid' | 'side';

/** Whether a slot needs the shell around its effect (mid/side, or a blend below full wet). */
export function slotActive(ms: SlotMs | undefined, mix: number | undefined): boolean {
  return ms === 'mid' || ms === 'side' || (finite(mix) && mix < 1);
}

/** What an effect in mid/side mode is sent: L = R = the mid (or the side) of `pcm`. Stereo: `pcm` itself. */
export function slotInput(pcm: Float32Array, frames: number, ms: SlotMs | undefined): Float32Array {
  if (ms !== 'mid' && ms !== 'side') return pcm;
  const out = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const l = pcm[i * 2]!;
    const r = pcm[i * 2 + 1]!;
    const v = ms === 'mid' ? (l + r) * 0.5 : (l - r) * 0.5;
    out[i * 2] = v;
    out[i * 2 + 1] = v;
  }
  return out;
}

/**
 * A slot's output from its effect's output `wet` and its input `dry` (delayed by the effect's latency, so the
 * two line up). Mid/side: the effect's output (the mean of its channels) replaces the mid (or the side) and the
 * other half comes from the dry, then decoded to L/R. Then the blend: `dry × (1 − mix) + wet × mix`. `mix` 0 is
 * the dry exactly, `mix` 1 the wet exactly. Returns `wet` itself when there is nothing to do.
 */
export function slotOutput(wet: Float32Array, dry: Float32Array, frames: number, ms: SlotMs | undefined, mix: number | undefined): Float32Array {
  const m = finite(mix) ? Math.min(1, Math.max(0, mix)) : 1;
  if (m <= 0) return dry;
  let out = wet;
  if (ms === 'mid' || ms === 'side') {
    out = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) {
      const dl = dry[i * 2]!;
      const dr = dry[i * 2 + 1]!;
      const fx = (wet[i * 2]! + wet[i * 2 + 1]!) * 0.5;
      const mid = ms === 'mid' ? fx : (dl + dr) * 0.5;
      const side = ms === 'side' ? fx : (dl - dr) * 0.5;
      out[i * 2] = mid + side;
      out[i * 2 + 1] = mid - side;
    }
  }
  if (m >= 1) return out;
  const blend = new Float32Array(frames * 2);
  const d = 1 - m;
  for (let i = 0; i < frames * 2; i++) blend[i] = dry[i]! * d + out[i]! * m;
  return blend;
}
