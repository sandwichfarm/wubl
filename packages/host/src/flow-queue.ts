import { decodeValue, encodeValue } from '@sandwichfarm/flow/cbor';
import type { Work } from '@sandwichfarm/flow/types';
import { WUBL_FLOW, type Block, type ReportMessage } from '@wubl/protocol';

/** The scheduler and session share the same private token. Only the scheduler
 * can loan it again, after retirement of the current submission. */
export abstract class RenderSlot {
  t0 = 0;
  frames = 0;
  ordinal = 0;
  cancelled = false;
  offline = false;
  bypass?: DataView;
  block?: Block & { pcm: Float32Array };
  reports?: ReportMessage[];
  abstract release(): void;
}

type Command = { charge: number; data?: Uint8Array; meta: Uint8Array | number; request?: { slot: RenderSlot; work: Work } };
const QUEUE_LIMIT = 16 * 1024 * 1024;
const SCALAR_BYTES = 9;

// This slow path runs only behind sample ACKs or temporary session pressure.
// A donated backing detaches now. Each borrowed plane gets a private snapshot,
// including two independent planes when the caller supplied the same storage.
function snapshot(work: Work) {
  const { input, auxiliary } = work;
  if (!input || !work.carrier) return;
  const transfer: ArrayBuffer[] = [];
  if (work.moveInput && input.buffer instanceof ArrayBuffer) transfer.push(input.buffer);
  if (work.moveAuxiliary && auxiliary?.buffer instanceof ArrayBuffer) transfer.push(auxiliary.buffer);
  const planes = structuredClone({ input, auxiliary }, { transfer });
  work.input = planes.input;
  work.moveInput = true;
  if (planes.auxiliary) {
    work.auxiliary = planes.auxiliary.buffer === planes.input.buffer ? planes.auxiliary.slice() : planes.auxiliary;
    work.moveAuxiliary = true;
  }
}

/** An independent pending-command budget precedes session admission. Store
 * private encoded metadata, not a mutable object or an unbounded caller slab. */
export class ProcessorQueue {
  private readonly commands: Command[] = [];
  private used = 0;

  get first() { return this.commands[0]; }

  add(meta: unknown, request?: Command['request'], data?: Uint8Array) {
    if (this.commands.length >= WUBL_FLOW.capacity) throw new Error('device queue full');
    // Tempo is already an immutable scalar. Charge the native scalar allowance.
    const encoded = typeof meta === 'number' ? meta : encodeValue(meta);
    const work = request?.work;
    const charge = 128 + (typeof encoded === 'number' ? SCALAR_BYTES : encoded.byteLength) + (work?.input?.byteLength ?? 0)
      + (work?.auxiliary?.byteLength ?? 0) + (work?.outputBytes ?? 0)
      + (work?.carrier ? work.retainedBytes ?? 0 : 0) + (data?.byteLength ?? 0);
    if (this.used + charge > QUEUE_LIMIT) throw new Error('device queue full');
    if (work) {
      snapshot(work);
      work.meta = undefined;
    }
    // A binary patch already owns the exact span encoded by the binding.
    this.commands.push({ charge, meta: encoded, request, data });
    this.used += charge;
  }

  remove(slot: RenderSlot) {
    const index = this.commands.findIndex(c => c.request?.slot === slot);
    if (index >= 0) {
      this.used -= this.commands[index]!.charge;
      this.commands.splice(index, 1);
    }
  }

  flush(ready: () => boolean, control: (value: unknown, data?: Uint8Array) => void, submit: (slot: RenderSlot, work: Work) => boolean) {
    while (this.first && ready()) {
      const current = this.first;
      const meta = typeof current.meta === 'number' ? current.meta : decodeValue(current.meta);
      if (current.request) {
        const { slot, work } = current.request;
        work.meta = meta;
        if (!submit(slot, work)) { work.meta = undefined; return; }
      } else if (current.data) control(meta, current.data);
      else control(meta);
      if (this.first !== current) return;
      this.used -= current.charge;
      this.commands.shift();
    }
  }

  clear() {
    this.commands.length = 0;
    this.used = 0;
  }
}
