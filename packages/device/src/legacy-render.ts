import type { Block } from '@sandwichfarm/flow/types';
import { decodeNativeAudioWork, decodePcm, encodePcm, flowPayload, hostSpan, ownedPcm, type Encoding, type FlowValue } from '@wubl/protocol';
import type { FlowHandle, FlowPull } from '@wubl/sdk';

type Report = (meta: unknown, data?: Uint8Array) => boolean;
const clone = globalThis.structuredClone.bind(globalThis);
const write = Function.prototype.call.bind(Uint8Array.prototype.set);
const freeze = Object.freeze;
const Completion = Promise;

/** Only the adapter can see the destination. The historical API borrows a
 * view or surrenders the entire exclusive result. Snapshot before returning. */
export class LegacyRender {
  readonly pull: FlowPull;
  readonly done: Promise<void>;
  private finish!: () => void;
  private readonly output: Uint8Array;

  constructor(id: string, block: Block, private readonly encoding: Encoding, readonly report: Report) {
    const { destination, input, sidechain, ...render } = decodeNativeAudioWork(block);
    const payload = flowPayload({
      ...render,
      input: input && encodePcm(input, encoding),
      sidechain: sidechain && encodePcm(sidechain, encoding),
    });
    this.output = block.output;
    this.pull = freeze({ id, start: block.start, length: block.count, payload });
    this.done = new Completion(resolve => { this.finish = resolve; });
  }

  release() { this.finish(); }

  private samples(value: unknown) {
    if (this.encoding === 'f32') return value;
    const { length } = this.pull;
    if (typeof value !== 'string' || value.length > Math.ceil(length * 4 / 3) * 4) return;
    return decodePcm(value, length);
  }

  accept(value: FlowValue, options: Parameters<FlowHandle['reply']>[2]) {
    const { start, length } = this.pull;
    if (!value || typeof value !== 'object' || !('type' in value) ||
        value.type !== 'block' || value.t0 !== start || value.frames !== length) return false;
    const pcm = this.samples(value.pcm);
    const bytes = hostSpan(pcm, length * 8);
    if (!bytes) return false;
    const transfer = options?.transfer;
    if (transfer?.length) {
      const owned = ownedPcm(pcm);
      if (!owned || transfer.length !== 1 || transfer[0] !== owned) return false;
      write(this.output, clone(bytes, { transfer: [owned] }));
    } else write(this.output, bytes);
    return true;
  }
}
