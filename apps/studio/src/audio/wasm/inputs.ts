import { FRAMES } from '../../../../../experiments/dsp-wasm/host/chain.ts';

interface Slot { frame: number; ready?: () => void }

/**
 * A projected insert may depend on an iframe, a sidechain or an asynchronous
 * bus sum. Reserve in scheduler order and release in that order even if the
 * sources finish on different ports. Only a genuinely missing input holds
 * subsequent PCM. Its deadline and a hard queue bound prevent leaks.
 */
export class OrderedInputs {
  private readonly queue: Slot[] = [];
  private through = -1;
  constructor(private readonly lost: (frame: number) => void) {}

  get pending(): number { return this.queue.length; }

  reserve(frame: number, audibleFrame: number) {
    this.drain(audibleFrame);
    if (frame <= this.through || frame <= (this.queue.at(-1)?.frame ?? -1)) return;
    if (this.queue.length >= 32) {
      this.drop();
      this.drain(audibleFrame);
    }
    this.queue.push({frame});
  }

  provide(frame: number, ready: () => void) {
    const slot = this.queue.find(item => item.frame === frame);
    if (!slot || slot.ready) return false;
    slot.ready = ready;
    this.drain(-1);
    return true;
  }

  private drain(audibleFrame: number) {
    while (this.queue.length) {
      const first = this.queue[0]!;
      if (first.frame + FRAMES <= audibleFrame) this.drop();
      else if (!first.ready) return;
      else {
        this.through = first.frame;
        this.queue.shift();
        first.ready();
      }
    }
  }

  private drop() {
    this.through = this.queue.shift()!.frame;
    this.lost(this.through);
  }

  clear() {
    this.queue.length = 0;
    this.through = -1;
  }
}
