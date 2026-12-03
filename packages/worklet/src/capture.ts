/**
 * The live input's capture processor. It interleaves what the input gives it
 * (a mono input is copied to both sides) and posts it to the main thread in
 * chunks of CHUNK frames, transferred, with the chunk's peak. The studio
 * feeds the chunks to a jitter buffer (`LiveFifo`), from which instruments
 * with a live sidechain take their blocks.
 *
 * It must be pulled by the graph to run: the studio connects it to the
 * destination through a zero gain.
 */
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(); }

const CHUNK = 512;

class Capture extends AudioWorkletProcessor {
  private buf = new Float32Array(CHUNK * 2);
  private n = 0;
  private peak = 0;
  private running = true;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ t: string }>) => { if (e.data?.t === 'stop') this.running = false; };
  }

  process(inputs: Float32Array[][]): boolean {
    const inp = inputs[0];
    const L = inp?.[0];
    if (!L) return this.running; // not connected yet, or the input ended
    const R = inp[1] ?? L;
    for (let i = 0; i < L.length; i++) {
      const l = L[i]!; const r = R[i]!;
      this.buf[this.n * 2] = l; this.buf[this.n * 2 + 1] = r;
      const a = Math.max(l < 0 ? -l : l, r < 0 ? -r : r);
      if (a > this.peak) this.peak = a;
      if (++this.n === CHUNK) {
        this.port.postMessage({ t: 'live', data: this.buf, peak: this.peak, sampleRate }, [this.buf.buffer]);
        this.buf = new Float32Array(CHUNK * 2);
        this.n = 0;
        this.peak = 0;
      }
    }
    return this.running;
  }
}

registerProcessor('wubl-capture', Capture);
