/** A single authenticated processor per window. Only this object touches Kehto's live flow handles. */
import { createFlowService, type HostFlowHandle, type FlowResult } from '@kehto/shell';
import { WUBL_FLOW, flowPayload } from '@wubl/protocol';
import { handOff, record, renderInterval, type Interval } from './device-payload.ts';

type Binding = { capabilities: { domains: readonly string[] } };
type Stream = { windowId: string; channel: string; handle: HostFlowHandle; pending: Map<string, Pull>; callerTimed?: boolean };
type Pull = Interval & { stream: Stream; id: string; job?: number; expires: number };

/** Ordered host controls. Neither is sent to the processor. */
export type RenderControl = { t: 'callerTimed'; channel: string } | { t: 'cancelOffline'; epoch: number };

export type DeviceNotice =
  | { t: 'opened'; windowId: string; channel: string; previous?: string }
  | { t: 'refused'; windowId: string; reason: string; previous?: string }
  | { t: 'closed'; channel: string; reason: string }
  | { t: 'expired' | 'cancelled'; channel: string; t0: number }
  | { t: 'message'; channel: string; payload: unknown; t0?: number; offlineEpoch?: number };

export interface DeviceTransport {
  control(message: RenderControl): void;
  send(channel: string, payload: unknown, handOffInput?: boolean, job?: number): void;
  cancel(id: number, reason?: 'expired' | 'cancelled'): void;
  close(channel: string): void;
  reopen(channel: string): void;
}

const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export class DeviceFlows implements DeviceTransport {
  readonly service = createFlowService();
  private sequence = 0;
  private readonly streams = new Map<string, Stream>();
  private readonly jobs = new Map<number, Pull>();
  private readonly normal = new Set<Pull>();
  private readonly offline = new Set<Pull>();
  private offlineEpoch = 0;
  private timer?: ReturnType<typeof setTimeout>;
  chainResult?: (id: number, channel: string, payload: unknown) => void;
  chainFailure?: (id: number, channel: string, error: string) => void;
  chainRetire?: (channel: string) => void;

  constructor(private readonly notify: (notice: DeviceNotice) => void) {}

  readonly bound = (windowId: string, environment: Binding): void => {
    if (!environment.capabilities.domains.includes('flow')) {
      this.notify({ t: 'refused', windowId, reason: 'device flow not granted' });
      return;
    }
    this.open(windowId);
  };

  private open(windowId: string, previous?: string) {
    // Flow ids are scoped to one authenticated registration. This internal key spans every live frame.
    const channel = 'device-' + ++this.sequence;
    try {
      const handle = this.service.open(windowId, WUBL_FLOW, {
        onSignal: payload => {
          if (this.streams.has(channel) && record(payload)?.type !== 'block') this.notify({ t: 'message', channel, payload });
        },
        onResult: result => this.result(channel, result),
        onClosed: reason => this.closed(channel, reason),
      });
      if (!handle) throw new Error('device flow unavailable');
      this.streams.set(channel, { windowId, channel, handle, pending: new Map() });
    } catch (e) {
      this.notify({ t: 'refused', windowId, reason: message(e), previous });
      return;
    }
    this.notify({ t: 'opened', windowId, channel, previous });
  }

  control(command: RenderControl) {
    if (command.t === 'cancelOffline') {
      // Recovery can repeat a cancellation over the remaining device port.
      if (command.epoch <= this.offlineEpoch) return;
      this.offlineEpoch = command.epoch;
      for (const pull of this.offline) this.release(pull, 'cancelled');
      return;
    }
    const stream = this.streams.get(command.channel);
    if (stream) stream.callerTimed = true;
  }

  send(channel: string, value: unknown, handOffInput = false, job?: number): void {
    const stream = this.streams.get(channel);
    if (!stream) throw new Error('device flow closed');
    const interval = renderInterval(value);
    const payload = flowPayload(value);
    if (!interval) {
      if (job === undefined && record(payload)?.type === 'configure') this.reset(stream);
      if (job !== undefined || !stream.handle.signal(payload)) throw new Error('device signal refused');
      return;
    }
    if (job !== undefined && this.jobs.has(job)) throw new Error('chain already awaiting a block');
    const buffer = handOffInput ? handOff(payload) : undefined;
    const id = stream.handle.pull(interval.t0, interval.frames, payload, buffer ? { transfer: [buffer] } : undefined);
    if (!id) throw new Error('device pull refused');
    const pull = { t0: interval.t0, frames: interval.frames, stream, id, job, expires: 0 };
    stream.pending.set(id, pull);
    if (job !== undefined) this.jobs.set(job, pull);
    else this.schedule(pull, payload);
  }

  // The export can be held indefinitely. Quarantine owns its own timeout
  // and resets or closes the processor when the check ends.
  private schedule(pull: Pull, payload: unknown) {
    if (record(payload)?.offline === true) this.offline.add(pull);
    else if (!pull.stream.callerTimed) {
      pull.expires = Date.now() + 5000;
      this.normal.add(pull);
      this.timer ??= setTimeout(this.expire, 5000);
    }
  }

  private take(pull: Pull) {
    pull.stream.pending.delete(pull.id);
    if (pull.job !== undefined) this.jobs.delete(pull.job);
    else if (pull.expires) this.normal.delete(pull);
    else if (this.offline.delete(pull)) return this.offlineEpoch;
  }

  /** After an asynchronous handoff the caller cannot catch a refused send. Retire only that route. */
  sendFromHost(channel: string, payload: unknown) {
    try { this.send(channel, payload, true); }
    catch (e) { this.closed(channel, message(e))?.handle.close('failed'); }
  }

  private result(channel: string, result: FlowResult) {
    const pull = this.streams.get(channel)?.pending.get(result.id);
    if (!pull) return;
    const offlineEpoch = this.take(pull);
    const block = record(result.payload);
    const valid = block?.type === 'block' && block.t0 === pull.t0 && block.frames === pull.frames;
    const error = result.error ?? (!valid ? 'invalid block reply' : undefined);
    if (pull.job !== undefined) {
      if (error) this.chainFailure?.(pull.job, channel, error);
      else this.chainResult?.(pull.job, channel, result.payload);
    } else {
      const payload = error ? { type: 'fault', message: error } : result.payload;
      const notice: DeviceNotice = { t: 'message', channel, payload, t0: pull.t0 };
      if (offlineEpoch !== undefined) notice.offlineEpoch = offlineEpoch;
      this.notify(notice);
    }
  }

  private reset(stream: Stream) {
    for (const pull of stream.pending.values()) {
      if (pull.job === undefined && !pull.expires) this.release(pull, 'cancelled');
    }
  }

  private release(pull: Pull, reason: 'expired' | 'cancelled') {
    this.take(pull);
    pull.stream.handle.cancel(pull.id, reason);
    this.notify({ t: reason, channel: pull.stream.channel, t0: pull.t0 });
  }

  /** One clock serves live pulls. The chain worker owns the deadlines of all job pulls. */
  private expire = () => {
    this.timer = undefined;
    const now = Date.now();
    for (const pull of this.normal) {
      if (pull.expires > now) {
        this.timer = setTimeout(this.expire, pull.expires - now);
        break;
      }
      this.release(pull, 'expired');
    }
  };

  cancel(id: number, reason: 'expired' | 'cancelled' = 'cancelled') {
    const pull = this.jobs.get(id);
    if (!pull) return;
    this.take(pull);
    pull.stream.handle.cancel(pull.id, reason);
  }

  private closed(channel: string, reason?: string) {
    const stream = this.streams.get(channel);
    if (!stream) return;
    this.streams.delete(channel);
    for (const pull of stream.pending.values()) this.take(pull);
    if (!this.streams.size) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.chainRetire?.(channel);
    if (reason) this.notify({ t: 'closed', channel, reason });
    return stream;
  }

  close(channel: string) {
    this.closed(channel)?.handle.close();
  }

  closeAll() {
    for (const channel of this.streams.keys()) this.close(channel);
  }

  reopen(channel: string) {
    const stream = this.closed(channel);
    if (!stream) throw new Error('device flow no longer live');
    if (!stream.handle.close()) throw new Error('device flow could not be retired');
    this.open(stream.windowId, channel);
  }
}
