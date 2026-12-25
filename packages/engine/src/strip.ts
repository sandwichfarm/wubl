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

import {
  Biquad as RustBiquad, DelayLine as RustDelay, StripDsp as RustStrip,
  normal_hpf, normal_lpf, normal_width, strip_active,
} from './generated/engine.js';
import { checkBlockLength, signalBlock } from './signal-block.ts';
import type { SlotMs } from './slot.ts';

export { slotInput, slotOutput, type SlotMs } from './slot.ts';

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

// The file reader can supply non-numbers. Keep them distinct from numeric
// values before crossing the scalar wasm ABI, which otherwise coerces them.
function numeric(value: unknown): number { return typeof value === 'number' ? value : NaN; }

/** A clean high-pass cutoff, or undefined for off. */
export function normalHpf(v: unknown): number | undefined { return normal_hpf(numeric(v)); }

/** A clean low-pass cutoff, or undefined for off. */
export function normalLpf(v: unknown): number | undefined { return normal_lpf(numeric(v)); }

/** A clean width, or undefined for 1 (unchanged). */
export function normalWidth(v: unknown): number | undefined { return normal_width(numeric(v)); }

/** Whether these settings change the sound at all. */
export function stripActive(s: StripSettings | undefined): boolean {
  if (!s || (s.hpf === undefined && s.lpf === undefined && s.width === undefined)) return false;
  return strip_active(numeric(s.hpf), numeric(s.lpf), numeric(s.width));
}

/** A stereo Butterworth filter. Cutoff changes retain the double-precision state. */
export class Biquad {
  readonly type: 'lowpass' | 'highpass';
  private readonly filter: RustBiquad;

  constructor(type: 'lowpass' | 'highpass', freq: number, sampleRate: number) {
    this.type = type;
    this.filter = new RustBiquad(type === 'highpass', freq, sampleRate);
  }

  set(freq: number): void { this.filter.set(freq); }
  reset(): void { this.filter.reset(); }

  /** Filter interleaved stereo `src` into `dst` (may be the same array). */
  process(src: Float32Array, dst: Float32Array, frames: number): void {
    const block = signalBlock(src, Math.max(0, frames));
    block.overlap(dst, src);
    block.kernel.filter(this.filter);
    block.write(dst);
  }
}

/** Stereo width in place by mid/side, skipping the identity. */
export function applyWidth(pcm: Float32Array, frames: number, width: number): void {
  if (width === 1 || frames <= 0) return;
  const block = signalBlock(pcm, frames);
  block.kernel.width(width);
  block.write(pcm);
}

function processStrip(dsp: RustStrip, pcm: Float32Array, t0: number, frames: number, s: StripSettings | undefined): Float32Array {
  if (!dsp.set(numeric(s?.hpf), numeric(s?.lpf), numeric(s?.width))) return pcm;
  const block = signalBlock(pcm, frames);
  // Width alone works on a zero-initialized copy. Filters read the source directly.
  if (pcm.length < frames * 2 && normalHpf(s?.hpf) === undefined && normalLpf(s?.lpf) === undefined) {
    block.zeroTail(pcm.length);
  }
  block.kernel.strip(dsp, t0);
  return block.copy();
}

/** One strip's filters and width, with state across contiguous blocks. */
export class StripDsp {
  private readonly dsp: RustStrip;

  constructor(sampleRate: number) { this.dsp = new RustStrip(sampleRate); }

  process(pcm: Float32Array, t0: number, frames: number, s: StripSettings | undefined): Float32Array {
    return processStrip(this.dsp, pcm, t0, frames, s);
  }
}

// Free retired Rust states immediately, including long compensation buffers.
function release<T extends { free(): void }>(bank: Map<string, T>, key: string): void {
  bank.get(key)?.free();
  bank.delete(key);
}

function clear<T extends { free(): void }>(bank: Map<string, T>): void {
  for (const state of bank.values()) state.free();
  bank.clear();
}

/** Strip DSP state by stable strip id. */
export class StripBank {
  private readonly strips = new Map<string, RustStrip>();
  private readonly sampleRate: number;

  constructor(sampleRate: number) { this.sampleRate = sampleRate; }

  process(id: string, t0: number, pcm: Float32Array, frames: number, s: StripSettings | undefined): Float32Array {
    let dsp = this.strips.get(id);
    if (!dsp) {
      if (!stripActive(s)) return pcm;
      dsp = new RustStrip(this.sampleRate);
      this.strips.set(id, dsp);
    }
    const result = processStrip(dsp, pcm, t0, frames, s);
    if (result === pcm) release(this.strips, id);
    return result;
  }

  clear(): void { clear(this.strips); }
  get size(): number { return this.strips.size; }
}

function delayBlock(line: RustDelay, pcm: Float32Array | null, frames: number, t0?: number): Float32Array {
  const block = signalBlock(pcm, frames);
  block.kernel.delay(line, t0, pcm === null);
  return block.copy();
}

function createDelay(frames: number): RustDelay {
  checkBlockLength(frames, 1);
  return new RustDelay(frames);
}

/** Standalone lines always return a fresh block. A nonpositive delay copies
 * the input or produces silence without advancing an empty ring. */
export class DelayLine {
  readonly frames: number;
  private readonly line?: RustDelay;
  next = NaN;

  constructor(frames: number) {
    this.frames = frames;
    if (frames > 0) this.line = createDelay(frames);
  }

  process(pcm: Float32Array | null, n: number): Float32Array {
    if (this.line) return delayBlock(this.line, pcm, n);
    const copy = new Float32Array(n * 2);
    if (pcm) copy.set(pcm.subarray(0, copy.length));
    return copy;
  }
}

/** Mix edge and dry path delays, reset by Rust on a discontinuity. A null input clocks silence. */
export class DelayBank {
  private readonly lines = new Map<string, RustDelay>();

  process(key: string, t0: number, pcm: Float32Array | null, frames: number, delay: number): Float32Array | null {
    if (!(delay > 0)) { release(this.lines, key); return pcm; }
    let line = this.lines.get(key);
    if (line?.frames !== delay) {
      const next = createDelay(delay);
      line?.free();
      line = next;
      this.lines.set(key, line);
    }
    return delayBlock(line, pcm, frames, t0);
  }

  clear(): void { clear(this.lines); }
  get size(): number { return this.lines.size; }
}

/** Whether a slot needs the shell around its effect (mid/side, or a blend below full wet). */
export function slotActive(ms: SlotMs | undefined, mix: number | undefined): boolean {
  return ms === 'mid' || ms === 'side' || (Number.isFinite(mix) && mix! < 1);
}
