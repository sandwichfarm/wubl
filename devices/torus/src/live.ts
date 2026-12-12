/**
 * The stage runs the original, continuous Web Audio graph. The studio pulls
 * stereo blocks in bursts on a separate clock. Keep a small bounded cushion,
 * re-prime on underrun and discard old audio after a stall.
 */
export class StageAudio {
  private readonly data = new Float32Array(8192 * 2);
  private written = 0;
  private read = 0;
  private primed = false;
  private stopped = false;

  connect(output: GainNode): void {
    // The sandbox forbids worklets. This tap only reads the post-limiter
    // signal. Its zero-filled output keeps the graph ticking without a
    // second audible route to the speakers, even if the host stops pulling.
    const ctx = output.context;
    const tap = ctx.createScriptProcessor(1024, 2, 2);
    tap.onaudioprocess = ({ inputBuffer }) => {
      this.push(inputBuffer.getChannelData(0), inputBuffer.getChannelData(1));
    };
    output.connect(tap);
    tap.connect(ctx.destination);
  }

  push(left: Float32Array, right: Float32Array): void {
    if (this.stopped) return;
    for (let i = 0; i < left.length; i++) {
      const j = (this.written++ % 8192) * 2;
      this.data[j] = left[i]!;
      this.data[j + 1] = right[i]!;
    }
    if (this.written - this.read > 8192) this.read = this.written - 3072;
  }

  mix(out: Float32Array, offset: number, frames: number): void {
    const available = this.written - this.read;
    if (!this.primed && available < 3072) return;
    this.primed = available >= frames;
    const count = Math.min(available, frames);
    for (let i = 0; i < count; i++) {
      const j = (this.read++ % 8192) * 2;
      const k = (offset + i) * 2;
      out[k] = out[k]! + this.data[j]!;
      out[k + 1] = out[k + 1]! + this.data[j + 1]!;
    }
  }

  panic(): void {
    this.stopped = true;
    this.read = this.written;
    this.primed = false;
  }

  wake(): void { this.stopped = false; }
}
