/** A single Wubl processor over its negotiated standalone transport. */
import { connect } from '@sandwichfarm/flow/session';
import type { Description, FlowSession, Ready, Result, Work } from '@sandwichfarm/flow/types';
import {
  AUDIO_PROFILE, decodeAudioReport, decodeAudioResult, decodeDeviceSignal, encodeAudioWork, encodeShellControl, SurfaceStateReceiver,
  decodeNativeAudioResult, encodeNativeAudioWork, WUBL_FLOW, type Hello, type ParamSpec,
} from '@wubl/protocol';
import { record } from './device-payload.ts';
import { message } from './device-registration.ts';
import { ProcessorQueue, RenderSlot } from './flow-queue.ts';
import type { SampleChunk, SampleRequest } from './device-samples.ts';

export interface FlowBinding {
  windowId: string;
  channel: string;
  generation: number;
  rate: number;
  description?: Description;
  port: MessagePort;
  native?: boolean;
  scalarTempo?: boolean;
  display?: boolean;
  legacy?: boolean;
}

interface Listener {
  open(hello: Hello): void;
  signal(value: unknown): void;
  upload(request: SampleRequest): void;
  result(slot: RenderSlot, receipt?: true): boolean;
  closed(reason: string): void;
}

const MAX_CHUNK = 4 * 1024 * 1024;
const SAVE_TIMEOUT_MS = 1500;

/** One ordered queue covers a sample upload and temporary transport backpressure.
 * Render metadata and borrowed input are snapshotted before returning to the scheduler.
 * The sample store separately lends immutable PCM until the last acknowledged chunk.
 */
export class FlowProcessor {
  private readonly session: FlowSession;
  private readonly queue = new ProcessorQueue();
  private readonly saves = new SurfaceStateReceiver();
  private saveTimer?: ReturnType<typeof setTimeout>;
  private saveDeadline = 0;
  private active = 0;
  private disposed = false;
  private sampleTicket?: number;
  private awaitingAck = false;
  private maxBytes = 0;
  private identity?: Record<string, unknown>;
  private hello?: Hello;
  private parameters?: Map<string, ParamSpec>;
  private epoch = 0;
  private submitted = 0;
  private configured = 0;
  private deadline = 0;
  private setup?: ReturnType<typeof setTimeout>;

  constructor(private readonly binding: FlowBinding, private readonly listener: Listener) {
    const { port, generation, rate, description } = binding;
    this.session = connect(port, {
      generation, timeoutMs: 15000,
      offer: { profile: AUDIO_PROFILE, minor: 0, rate, capacity: WUBL_FLOW.capacity, maxBytes: MAX_CHUNK,
        ...(binding.native && { carrier: 'native' }) },
      onReady: ready => this.ready(ready, description),
      onSignal: (meta, data) => this.receive(meta, data),
      validateResult: result => this.validate(result),
      onResult: result => this.result(result),
      onRetired: (_, context) => {
        this.active--;
        (context as RenderSlot).release();
        this.flush();
      },
      onClosed: reason => {
        this.disposed = true;
        this.sampleTicket = undefined;
        this.queue.clear();
        this.saves.clear();
        clearTimeout(this.saveTimer);
        clearTimeout(this.setup);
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

  private acknowledge(meta: unknown, data?: Uint8Array) {
    if (!this.sampleTicket || !this.awaitingAck || data?.length) throw new Error('invalid sample acknowledgement');
    this.awaitingAck = false;
    this.listener.upload({ ticket: this.sampleTicket, ack: meta });
  }

  private readSignal(meta: unknown, data?: Uint8Array) {
    const header = record(meta);
    if (this.hello && header?.type === 'state.begin') {
      const ack = this.saves.begin(header, data);
      if (!this.session.signal(ack)) throw new Error('surface receipt refused');
      this.saveDeadline = performance.now() + SAVE_TIMEOUT_MS;
      this.saveTimer = setTimeout(() => this.session.close('surface save timed out'), SAVE_TIMEOUT_MS);
      return;
    }
    if (header?.type === 'state.end') {
      if (this.saves.pending && performance.now() >= this.saveDeadline) throw new Error('surface save timed out');
      clearTimeout(this.saveTimer);
      return this.saves.finish(header, data);
    }
    if (this.saves.pending && header?.type === 'state' && header.id === 'surface')
      throw new Error('overlapping surface save');
    return decodeDeviceSignal(meta, data);
  }

  private open(value: Hello, meta: unknown) {
    if (this.hello || value.name !== this.identity?.name || value.role !== this.identity.role)
      throw new Error('inconsistent processor introduction');
    const hello = this.binding.legacy && record(meta)?.legacy === true
      ? { ...value, transport: 'legacy' as const } : value;
    this.hello = structuredClone(hello);
    return this.listener.open(hello);
  }

  private receive(meta: unknown, data?: Uint8Array) {
    try {
      if (record(meta)?.type === 'sample.ack') return this.acknowledge(meta, data);
      const value = this.readSignal(meta, data);
      if (!value) return;
      if (value.type === 'hello') return this.open(value, meta);
      if (!this.hello) throw new Error('missing processor introduction');
      if (value.type === 'report' && this.binding.native) throw new Error('unpaired processor report');
      if (value.type === 'ready' && !this.acknowledgeConfiguration()) return;
      if (value.type === 'param') this.checkParameter(this.hello, value);
      if (value.type === 'param.batch') {
        for (const change of value.changes) this.checkParameter(this.hello, change);
      }
      this.listener.signal(value);
    } catch (error) { this.session.close(message(error)); }
  }

  // Only an actually submitted configure can be acknowledged. A newer
  // request waiting for sample credit still supersedes the older ready.
  private acknowledgeConfiguration() {
    if (this.configured === this.submitted) throw new Error('unexpected processor ready');
    if (performance.now() >= this.deadline) throw new Error('missing processor ready');
    if (++this.configured === this.submitted) clearTimeout(this.setup);
    return this.configured === this.epoch;
  }

  private checkParameter(hello: Hello, change: { id: string; value: number }) {
    this.parameters ??= new Map(hello.params.map(spec => [spec.id, spec]));
    const spec = this.parameters.get(change.id);
    if (!spec || change.value < spec.min || change.value > spec.max) throw new Error('invalid processor parameter');
  }

  /** Check even cancelled completions. Their private evidence cannot be
   * released until the ordered session retires the corresponding ordinal. */
  private validate(result: Result): boolean {
    try {
      const slot = result.context;
      if (!(slot instanceof RenderSlot) || slot.ordinal !== result.id
        || slot.t0 !== result.start || slot.frames !== result.count) throw new Error('invalid processor reservation');
      if (this.binding.native && result.elapsedMs === undefined)
        throw new Error('missing supervised duration');
      if (result.receipt && !this.binding.display) throw new Error('unexpected display request');
      slot.block = this.binding.native ? decodeNativeAudioResult(result, slot.bypass) : decodeAudioResult(result, slot.bypass);
      if (result.signals) {
        slot.reports = result.signals.map(({ meta, data }) => decodeAudioReport(meta, data, this.hello, result));
      }
      return true;
    } catch (error) {
      this.session.close(message(error));
      return false;
    }
  }

  private result(result: Result) {
    const slot = result.context as RenderSlot;
    this.active--;
    let accepted = false;
    if (slot.cancelled) slot.release();
    else accepted = this.listener.result(slot, result.receipt);
    this.flush();
    return accepted;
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

  private control = (value: unknown, data?: Uint8Array) => {
    const control = record(value);
    if (control?.type === 'sample.load') {
      if (typeof control.ticket !== 'number') throw new Error('invalid sample ticket');
      this.sampleTicket = control.ticket;
      this.listener.upload({ ticket: control.ticket, maxBytes: this.maxBytes });
      return;
    }
    if (!this.session.signal(value, data)) throw new Error('device signal refused');
    if (control?.type === 'configure' && this.submitted++ === this.configured) {
      this.deadline = performance.now() + 8000;
      this.setup = setTimeout(() => this.session.close('missing processor ready'), 8000);
    }
  };

  /** Return an epoch only after accepting a replacement configuration. */
  signal(value: unknown, retire?: () => boolean): number | undefined {
    let retired = false;
    const sample = record(value)?.type === 'sample.load';
    try {
      if (sample && !this.hello?.samples) throw new Error('sample transfer refused');
      const { meta: signal, data } = sample ? { meta: value, data: undefined } : encodeShellControl(value);
      const control = record(signal);
      if (control?.type === 'configure') {
        if (control.sampleRate !== this.binding.rate) throw new Error('device sample rate mismatch');
        // Cancel before Configure. If posting then fails, the old epoch
        // cannot continue as though its outstanding work were still live.
        retired = retire?.() === true;
      }
      if (this.blocked()) this.queue.add(signal, undefined, data);
      else this.control(signal, data);
      if (control?.type === 'configure' || control?.type === 'state.set') this.saves.supersede();
      if (control?.type === 'configure') return ++this.epoch;
    } catch (error) {
      if (sample || retired) this.session.close(message(error));
      throw error;
    }
  }

  private canFlush = () => !this.disposed && this.sampleTicket === undefined;
  private blocked() { return this.queue.first !== undefined || !this.canFlush(); }

  pull(slot: RenderSlot, value: unknown, move: boolean) {
    const work = this.binding.native
      ? encodeNativeAudioWork(value, this.hello!, move, this.binding.scalarTempo)
      : encodeAudioWork(value, this.hello);
    // Profile validation may read user-defined event accessors. Recheck
    // readiness before ownership changes, including on the queued path.
    if (!this.epoch || this.epoch !== this.configured) throw new Error('processor not ready');
    if (this.disposed || work.start !== slot.t0 || work.count !== slot.frames
      || (work.input?.byteLength ?? 0) + (work.auxiliary?.byteLength ?? 0) > this.maxBytes
      || work.outputBytes > this.maxBytes) throw new Error('device pull refused');
    slot.bypass = work.bypass;
    slot.offline = record(work.meta)?.offline === true;
    if (slot.bypass) work.retainedBytes = slot.bypass.buffer.byteLength;
    work.context = slot;
    if (this.blocked() || !this.submit(slot, work)) this.queue.add(work.meta, { slot, work });
  }

  private submit = (slot: RenderSlot, work: Work): boolean => {
    const ordinal = this.session.work(work);
    if (ordinal === undefined) {
      if (!this.active || this.disposed) throw new Error('device pull refused');
      return false;
    }
    slot.ordinal = ordinal;
    this.active++;
    return true;
  };

  private flush() {
    if (this.queue.first) this.queue.flush(this.canFlush, this.control, this.submit);
  }

  cancel(slot: RenderSlot): void {
    if (!slot.ordinal) {
      this.queue.remove(slot);
      slot.release();
      return;
    }
    // A reordered result may already be buffered inside FLOW.
    slot.cancelled = true;
    this.session.cancel(slot.ordinal);
  }

  /** A failed sink may be replaced while this authenticated processor stays alive. */
  resume(): Hello {
    if (!this.hello || this.blocked() || this.configured !== this.epoch || this.saves.pending) throw new Error('processor cannot resume');
    return structuredClone(this.hello);
  }

  close(): void { this.session.close(); }
}
