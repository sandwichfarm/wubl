import type { DeferredCallbacks, DeferredGuest } from '@sandwichfarm/flow/deferred';
import {
  AUDIO_PROFILE, checkHello, decodeDeviceSignal, encodeDeviceSignal, flowPayload, negotiateEncoding,
  ShellSignalReceiver, SurfaceStateSender, WUBL_FLOW, type Encoding, type FlowValue,
} from '@wubl/protocol';
import { legacyDeviceApi, type FlowApi, type FlowHandle, type FlowPull } from '@wubl/sdk';
import { LegacyRender } from './legacy-render.ts';

const schedule = globalThis.queueMicrotask.bind(globalThis);
const clone = globalThis.structuredClone.bind(globalThis);
const freeze = Object.freeze;

function listeners<T>() {
  const handlers = new Set<(value: T) => void>();
  return {
    add(handler: (value: T) => void) {
      handlers.add(handler);
      return () => { handlers.delete(handler); };
    },
    emit(value: T) { for (const handler of handlers) handler(value); },
    clear(final?: T) {
      if (final !== undefined) for (const handler of handlers) {
        try { handler(final); }
        catch { /* No callback may reverse final revocation or prevent the others from hearing it. */ }
      }
      handlers.clear();
    },
  };
}

/** A local authoring facade for a single historical document. No authored
 * code sees the private endpoint, its MessagePort or a FLOW output buffer. */
export class LegacyBinding {
  #endpoint: DeferredGuest;
  #incoming: ShellSignalReceiver;
  #saves: SurfaceStateSender;
  #signals = listeners<FlowValue>();
  #pulls = listeners<FlowPull>();
  #cancels = listeners<{ pullId: string; reason: 'expired' | 'cancelled' }>();
  #closed = listeners<'closed' | 'failed'>();
  #claimed = false;
  #ended = false;
  #rate = 0;
  #encoding?: Encoding;
  #serial = 0;
  #pending?: LegacyRender;
  #answering = false;

  constructor(endpoint: DeferredGuest) {
    this.#endpoint = endpoint;
    this.#incoming = new ShellSignalReceiver(endpoint.signal);
    this.#saves = new SurfaceStateSender(endpoint.signal);
  }

  facade() {
    const alias = legacyDeviceApi(this.#api(true));
    freeze(alias.channel);
    const view = { flow: this.#api(false), inc: freeze(alias) };
    return freeze(Object.defineProperty(view, 'inc', { enumerable: false }));
  }

  #api(inc: boolean): FlowApi {
    const onOpened: FlowApi['onOpened'] = listener => {
      let active = true;
      schedule(() => {
        if (!active || this.#claimed || this.#ended) return;
        this.#claimed = true;
        listener(this.#handle(inc));
      });
      return () => { active = false; };
    };
    return freeze({ onOpened });
  }

  #handle(inc: boolean): FlowHandle {
    return freeze<FlowHandle>({
      ...WUBL_FLOW, flowId: 'wubl.device',
      onSignal: this.#signals.add,
      onPull: this.#pulls.add,
      onClosed: this.#closed.add,
      // FLOW retires canceled work after the existing computation answers.
      // No replacement can run against the same clock in the meantime.
      onCancel: this.#cancels.add,
      signal: (value, options) => !this.#ended && !options?.transfer?.length && this.#send(value, inc),
      reply: this.#reply,
      fail: (id, message) => {
        if (!this.#pending || id !== this.#pending.pull.id) return false;
        this.#send({ type: 'fault', message }, inc);
        return this.stop();
      },
      close: () => this.stop(),
    });
  }

  #reply: FlowHandle['reply'] = (id, value, options) => {
    const job = this.#pending;
    if (!job || job.pull.id !== id || this.#answering) return false;
    // Accessors can throw, close or call reply again. Consume a credit once.
    this.#answering = true;
    try {
      if (!job.accept(value, options) || this.#pending !== job) return false;
      this.#pending = undefined;
      job.release();
      return true;
    } finally { this.#answering = false; }
  };

  #define(value: FlowValue, inc: boolean) {
    if (this.#encoding) return false;
    const hello = checkHello(clone(value));
    if (typeof hello === 'string') throw new TypeError(hello);
    this.#encoding = negotiateEncoding(hello.encodings)!;
    const information = flowPayload({ ...hello, transport: 'flow', encodings: ['f32'], legacy: inc });
    this.#endpoint.define({ profile: AUDIO_PROFILE, name: hello.name, role: hello.role }, {
      open: offer => {
        this.#rate = offer.rate;
        if (!this.#endpoint.signal(information)) throw new Error('Historical introduction refused');
      },
      signal: (meta, data) => {
        if (this.#saves.accept(meta, data)) return;
        const message = this.#incoming.receive(meta, data);
        if (!message) return;
        if (message.type === 'configure') {
          if (message.sampleRate !== this.#rate) throw new Error('Historical sample rate mismatch');
          this.#signals.emit(flowPayload({ ...message, encoding: this.#encoding }));
        } else this.#signals.emit(flowPayload(message));
      },
      process: this.#process,
    });
    return true;
  }

  #send(value: FlowValue, inc: boolean) {
    if (value && typeof value === 'object' && 'type' in value && value.type === 'hello') return this.#define(value, inc);
    const signal = decodeDeviceSignal(value);
    if (signal.type === 'state' && signal.id === 'surface' && typeof signal.state === 'string') {
      this.#saves.save(signal.state);
      return true;
    }
    const { meta, data } = encodeDeviceSignal(signal);
    if (signal.type !== 'report') return this.#endpoint.signal(meta, data);
    const job = this.#pending;
    return !!job && job.pull.start === signal.t0 && job.pull.length === signal.frames && job.report(meta, data);
  }

  // The endpoint grants one physical credit regardless of the old API's
  // nominal capacity. A delayed or canceled INC reply cannot advance it twice.
  #process: DeferredCallbacks['process'] = (block, report) => {
    const job = this.#pending = new LegacyRender(String(++this.#serial), block, this.#encoding!, report);
    this.#pulls.emit(job.pull);
    return job.done;
  };

  stop() {
    if (this.#ended) return false;
    this.#endpoint.close();
    this.finish('closed');
    return true;
  }

  finish(reason: string) {
    if (this.#ended) return;
    this.#ended = true;
    const job = this.#pending;
    this.#pending = undefined;
    job?.release();
    this.#saves.clear();
    this.#signals.clear();
    this.#pulls.clear();
    this.#cancels.clear(job && { pullId: job.pull.id, reason: reason === 'timeout' ? 'expired' : 'cancelled' });
    this.#closed.clear(reason === 'closed' ? 'closed' : 'failed');
  }
}
