/** A single Wubl processor over the standalone binary transport. No shell services cross this port. */
import { connect } from '@sandwichfarm/flow/session';
import type { Description, FlowSession, Ready, Result } from '@sandwichfarm/flow/types';
import {
  AUDIO_PROFILE, decodeAudioResult, decodeDeviceSignal, encodeAudioWork, encodeShellSignal,
  WUBL_FLOW, type Block, type Hello, type ParamSpec,
} from '@wubl/protocol';
import { record } from './device-payload.ts';
import { message } from './device-registration.ts';
import type { SampleChunk, SampleRequest } from './device-samples.ts';

export interface FlowBinding {
  windowId: string;
  channel: string;
  generation: number;
  rate: number;
  description?: Description;
  port: MessagePort;
}

interface Listener {
  open(hello: Hello): void;
  signal(value: unknown): void;
  upload(request: SampleRequest): void;
  result(id: string, block: Block): void;
  closed(reason: string): void;
}

type Work = ReturnType<typeof encodeAudioWork>;
type Command = { id: string; work: Work } | { signal: unknown };
type Pending = string | { id: string; bypass: DataView };
const MAX_CHUNK = 4 * 1024 * 1024;

/** One ordered queue covers a sample upload and temporary transport backpressure.
 * Render metadata and borrowed input are snapshotted before returning to the scheduler.
 * The sample store separately lends immutable PCM until the last acknowledged chunk.
 */
export class FlowProcessor {
  private readonly session: FlowSession;
  private readonly pending = new Map<number, Pending>();
  private readonly queue: Command[] = [];
  private sequence = 0;
  private sampleTicket?: number;
  private awaitingAck = false;
  private maxBytes = 0;
  private identity?: Record<string, unknown>;
  private hello?: Hello;
  private parameters?: Map<string, ParamSpec>;
  private configuring = 0;

  constructor(binding: FlowBinding, private readonly listener: Listener) {
    const { port, generation, rate, description } = binding;
    this.session = connect(port, {
      generation, timeoutMs: 15000,
      offer: { profile: AUDIO_PROFILE, minor: 0, rate, capacity: WUBL_FLOW.capacity, maxBytes: MAX_CHUNK },
      onReady: ready => this.ready(ready, description),
      onSignal: (meta, data) => this.receive(meta, data),
      onResult: result => this.result(result),
      onRetired: id => { this.pending.delete(id); this.flush(); },
      onClosed: reason => {
        this.sampleTicket = undefined;
        this.queue.length = 0;
        this.pending.clear();
        listener.closed(reason);
      },
    });
  }

  private ready(ready: Ready, expected?: Description) {
    const identity = record(ready.description);
    if (!identity || expected && (expected.name !== identity.name || expected.role !== identity.role)) {
      this.session.close('processor description mismatch');
      return;
    }
    this.identity = identity;
    this.maxBytes = ready.maxBytes;
    if (identity.type === 'hello') this.receive(identity);
  }

  private receive(meta: unknown, data?: Uint8Array) {
    try {
      if (record(meta)?.type === 'sample.ack') {
        if (!this.sampleTicket || !this.awaitingAck || data?.length) throw new Error('invalid sample acknowledgement');
        this.awaitingAck = false;
        return this.listener.upload({ ticket: this.sampleTicket, ack: meta });
      }
      const value = decodeDeviceSignal(meta, data);
      if (value.type === 'hello') {
        if (this.hello || value.name !== this.identity?.name || value.role !== this.identity.role)
          throw new Error('inconsistent processor introduction');
        this.hello = structuredClone(value);
        return this.listener.open(value);
      }
      if (!this.hello) throw new Error('missing processor introduction');
      if (value.type === 'ready' && --this.configuring < 0) throw new Error('unexpected processor ready');
      if (value.type === 'param') this.checkParameter(this.hello, value);
      if (value.type === 'param.batch') {
        for (const change of value.changes) this.checkParameter(this.hello, change);
      }
      this.listener.signal(value);
    } catch (error) { this.session.close(message(error)); }
  }

  private checkParameter(hello: Hello, change: { id: string; value: number }) {
    this.parameters ??= new Map(hello.params.map(spec => [spec.id, spec]));
    const spec = this.parameters.get(change.id);
    if (!spec || change.value < spec.min || change.value > spec.max) throw new Error('invalid processor parameter');
  }

  private result(result: Result) {
    const pending = this.pending.get(result.id);
    this.pending.delete(result.id);
    try {
      if (pending) {
        if (typeof pending === 'string') this.listener.result(pending, decodeAudioResult(result));
        else this.listener.result(pending.id, decodeAudioResult(result, pending.bypass));
      }
      this.flush();
    } catch (error) { this.session.close(message(error)); }
  }

  /** Private continuation from the page. Only the matching guest ACK returns credit. */
  upload(chunk?: SampleChunk) {
    try {
      if (!this.sampleTicket || this.awaitingAck) throw new Error('unexpected sample delivery');
      if (!chunk) {
        this.sampleTicket = undefined;
        this.flush();
        return;
      }
      this.awaitingAck = true;
      if (!this.session.signal(chunk.meta, chunk.data)) throw new Error('sample transmission refused');
    } catch (error) { this.session.close(message(error)); }
  }

  private control(value: unknown) {
    const control = record(value);
    if (control?.type === 'sample.load') {
      if (typeof control.ticket !== 'number') throw new Error('invalid sample ticket');
      this.sampleTicket = control.ticket;
      this.listener.upload({ ticket: control.ticket, maxBytes: this.maxBytes });
      return;
    }
    if (!this.session.signal(value)) throw new Error('device signal refused');
    if (record(value)?.type === 'configure') this.configuring++;
  }

  signal(value: unknown): boolean {
    const sample = record(value)?.type === 'sample.load';
    try {
      if (sample && !this.hello?.samples) throw new Error('sample transfer refused');
      const signal = sample ? value : encodeShellSignal(value);
      if (this.blocked()) this.enqueue({ signal: structuredClone(signal) });
      else this.control(signal);
      return true;
    } catch (error) {
      if (sample) this.session.close(message(error));
      throw error;
    }
  }

  private blocked() { return this.queue.length > 0 || this.sampleTicket !== undefined; }

  private enqueue(command: Command) {
    if (this.queue.length >= WUBL_FLOW.capacity) throw new Error('device queue full');
    this.queue.push(command);
  }

  pull(value: unknown): string {
    const work = encodeAudioWork(value, this.hello);
    const id = String(++this.sequence);
    if (this.blocked() || !this.submit(id, work)) {
      this.enqueue({ id, work: { ...work, meta: structuredClone(work.meta) } });
    }
    return id;
  }

  private submit(id: string, work: Work): boolean {
    const ordinal = this.session.work(work);
    if (ordinal !== undefined) this.pending.set(ordinal, work.bypass ? { id, bypass: work.bypass } : id);
    else if (!this.pending.size) throw new Error('device pull refused');
    return ordinal !== undefined;
  }

  private flush() {
    while (this.queue.length && this.sampleTicket === undefined) {
      const command = this.queue[0]!;
      if ('signal' in command) this.control(command.signal);
      else if (!this.submit(command.id, command.work)) return;
      this.queue.shift();
    }
  }

  cancel(id: string): void {
    const index = this.queue.findIndex(command => 'id' in command && command.id === id);
    if (index >= 0) {
      this.queue.splice(index, 1);
      return;
    }
    for (const [ordinal, key] of this.pending) {
      if ((typeof key === 'string' ? key : key.id) !== id) continue;
      // A reordered result may already be buffered inside FLOW. Suppress it either way.
      this.pending.set(ordinal, '');
      this.session.cancel(ordinal);
      return;
    }
  }

  /** A failed sink may be replaced while this authenticated processor stays alive. */
  resume(): Hello {
    if (!this.hello || this.blocked() || this.configuring) throw new Error('processor cannot resume');
    return structuredClone(this.hello);
  }

  close(): void { this.session.close(); }
}
