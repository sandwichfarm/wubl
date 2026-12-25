import { SignalBlock, signal_memory } from './generated/engine.js';

/** A Rust allocation must fit in wasm32's signed pointer range. Reject invalid
 * frame counts before conversion to usize could truncate or wrap them. */
export function checkBlockLength(frames: number, planes: 1 | 2): void {
  const bytes = frames * 2 * planes * Float32Array.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(frames) || frames < 0 || bytes > 0x7fff_ffff) {
    throw new RangeError('Invalid audio block length');
  }
}

/** Copy only the requested span. Missing input samples behave like a read past
 * the end of a typed array. A missing delay input is filled by Rust. */
function read(dst: Float32Array, src: Float32Array | null, offset: number): void {
  if (!src) return;
  if (offset === 0 && src.length === dst.length) { dst.set(src); return; }
  const start = offset * 2;
  const from = Math.max(start, 0), to = Math.min(start + dst.length, src.length);
  if (to - from !== dst.length) dst.fill(NaN);
  if (from < to) dst.set(src.subarray(from, to), from - start);
}

/**
 * One transient stereo pair per JS realm. Operations are synchronous, never
 * retain the views and return only owned copies. A new Rust handle or a
 * larger block can grow linear memory and detach both cached views.
 */
class PcmBlock {
  readonly kernel = new SignalBlock();
  private readonly memory = signal_memory();
  private primary = new Float32Array(0);
  private secondary = new Float32Array(0);

  load(pcm: Float32Array | null, frames: number, offset: number): void {
    const samples = frames * 2;
    if (this.primary.length !== samples || !this.primary.buffer.byteLength) {
      checkBlockLength(frames, 2);
      const ptr = this.kernel.prepare(frames);
      this.primary = new Float32Array(this.memory.buffer, ptr, samples);
      this.secondary = new Float32Array(this.memory.buffer, ptr + this.primary.byteLength, samples);
    }
    read(this.primary, pcm, offset);
  }

  input(pcm: Float32Array, offset = 0): void {
    read(this.secondary, pcm, offset);
  }

  zeroTail(start: number): void { this.primary.fill(0, start); }

  /** Account for earlier output frames that replace later input samples.
   * Only the intersection of the two typed-array views can be overwritten. */
  overlap(dst: Float32Array, src: Float32Array, dstOff = 0, srcOff = 0): void {
    if (dst.buffer !== src.buffer) return;
    const lag = (dst.byteOffset - src.byteOffset) / Float32Array.BYTES_PER_ELEMENT + (dstOff - srcOff) * 2;
    if (lag <= 0 || lag >= this.primary.length) return;
    const first = Math.max(lag, lag - dstOff * 2, -srcOff * 2);
    const end = Math.min(this.primary.length, lag + dst.length - dstOff * 2, src.length - srcOff * 2);
    if (first < end) this.kernel.overlap(lag, first, end);
  }

  write(dst: Float32Array, offset = 0): void {
    const start = offset * 2;
    const from = Math.max(start, 0), to = Math.min(start + this.primary.length, dst.length);
    if (to - from === this.primary.length) dst.set(this.primary, from);
    else if (from < to) dst.set(this.primary.subarray(from - start, to - start), from);
  }

  copy(): Float32Array { return new Float32Array(this.primary); }
}

let shared: PcmBlock | undefined;

export function signalBlock(pcm: Float32Array | null, frames: number, offset = 0): PcmBlock {
  shared ??= new PcmBlock();
  shared.load(pcm, frames, offset);
  return shared;
}
