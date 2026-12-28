/** Every accepted device has one supervised standalone FLOW endpoint. */
import { FlowProcessor, type FlowBinding } from './flow-processor.ts';
import { RenderSlot } from './flow-queue.ts';
import { message } from './device-registration.ts';
import type { SampleChunk, SampleRequest } from './device-samples.ts';
import { WUBL_FLOW, type Block, type ReportMessage } from '@wubl/protocol';
import { record, readRenderInterval, type Interval } from './device-payload.ts';

class Pull extends RenderSlot {
  job?: number;
  pending = false;
  previous?: Pull;
  next?: Pull;
  expires = 0;
  until = 0;
  constructor(readonly stream: Stream) { super(); }

  release() {
    this.ordinal = 0;
    this.cancelled = false;
    this.bypass = this.block = this.reports = undefined;
    this.expires = 0;
    this.stream.inUse--;
    this.stream.free.push(this);
  }
}

/** Provision one common live slot. Grow only to the per-route high-water
 * mark, counting submitted cancellations until the processor retires them. */
class Stream {
  readonly slots = [new Pull(this)];
  readonly free = this.slots.slice();
  inUse = 0;
  configuration?: number;
  callerTimed?: boolean;
  constructor(readonly windowId: string, public channel: string, readonly handle: FlowProcessor) {}

  reserve(interval: Interval, job?: number) {
    if (this.inUse >= WUBL_FLOW.capacity) throw new Error('device pull refused');
    const pull = this.free.pop() ?? new Pull(this);
    if (this.inUse === this.slots.length) this.slots.push(pull);
    this.inUse++;
    pull.t0 = interval.t0;
    pull.frames = interval.frames;
    pull.job = job;
    return pull;
  }
}

/** A pull is either caller timed, export, timed live, or a chain job. Link
 * the two clock queues through their slots so live admission needs no Set. */
class PullQueue {
  first?: Pull;
  private last?: Pull;

  add(pull: Pull) {
    if (this.last) this.last.next = pull;
    else this.first = pull;
    pull.previous = this.last;
    this.last = pull;
  }

  remove(pull: Pull) {
    if (pull.previous) pull.previous.next = pull.next;
    else this.first = pull.next;
    if (pull.next) pull.next.previous = pull.previous;
    else this.last = pull.previous;
    pull.previous = pull.next = undefined;
  }
}

/** Ordered host controls. Neither is sent to the processor. */
export type RenderControl = { t: 'callerTimed'; channel: string } | { t: 'cancelOffline'; epoch: number };

export type DeviceNotice =
  | { t: 'opened'; windowId: string; channel: string; previous?: string; reports?: boolean }
  | { t: 'refused'; windowId: string; reason: string; previous?: string }
  | { t: 'closed'; channel: string; reason: string }
  | { t: 'upload'; channel: string; request: SampleRequest }
  | { t: 'expired' | 'cancelled'; channel: string; t0: number }
  | { t: 'block'; channel: string; payload: Block & { pcm: Float32Array }; t0: number;
      reports?: ReportMessage[]; receipt?: true; configuration?: number; offlineEpoch?: number }
  | { t: 'message'; channel: string; payload: unknown; configuration?: number };

export interface DeviceTransport {
  readonly remote?: boolean;
  bindFlow(binding: FlowBinding): void;
  upload(channel: string, chunk?: SampleChunk): void;
  control(message: RenderControl): void;
  send(channel: string, payload: unknown, handOffInput?: boolean, job?: number): void;
  cancel(id: number, reason?: 'expired' | 'cancelled'): void;
  close(channel: string): void;
  reopen(channel: string): void;
}

export class DeviceFlows implements DeviceTransport {
  private sequence = 0;
  private readonly streams = new Map<string, Stream>();
  private readonly jobs = new Map<number, Pull>();
  private readonly normal = new PullQueue();
  private readonly offline = new PullQueue();
  private readonly interval = { t0: 0, frames: 0 };
  private offlineEpoch = 0;
  private timer?: ReturnType<typeof setTimeout>;
  chainResult?: (id: number, channel: string, payload: unknown, validated?: true) => void;
  chainFailure?: (id: number, channel: string, error: string) => void;
  chainRetire?: (channel: string) => void;

  constructor(private readonly notify: (notice: DeviceNotice) => unknown) {}

  /** Receive only a private endpoint supplied by the admitting host, never by a processor. */
  bindFlow(binding: FlowBinding) {
    const { channel, windowId } = binding;
    let opened = false;
    let stream: Stream, startupFailure: string | undefined;
    try {
      const handle = new FlowProcessor(binding, {
        open: hello => {
          opened = true;
          this.announce(stream, hello);
        },
        result: (slot, receipt) => this.commit(stream, slot, receipt),
        signal: payload => this.notify({ t: 'message', channel: stream.channel, payload, configuration: stream.configuration }),
        upload: request => this.notify({ t: 'upload', channel: stream.channel, request }),
        closed: reason => {
          // Sending Open can fail synchronously, before there is a registered stream.
          if (!stream) { startupFailure = reason; return; }
          const removed = this.closed(stream.channel, opened ? reason : undefined);
          if (removed && !opened) this.notify({ t: 'refused', windowId, reason });
        },
      });
      if (startupFailure) throw new Error(startupFailure);
      stream = new Stream(windowId, channel, handle);
      this.streams.set(channel, stream);
    } catch (error) {
      binding.port.close();
      this.notify({ t: 'refused', windowId, reason: message(error) });
    }
  }

  private announce(stream: Stream, hello: unknown, previous?: string) {
    const { windowId, channel } = stream;
    // The remote owner can use a resolved handle before the next notice.
    this.notify({ t: 'opened', windowId, channel, previous, reports: record(hello)?.reports === true });
    if (this.streams.has(channel)) this.notify({ t: 'message', channel, payload: hello });
  }

  upload(channel: string, chunk?: SampleChunk) {
    const stream = this.streams.get(channel);
    stream?.handle.upload(chunk);
  }

  control(command: RenderControl) {
    if (command.t === 'cancelOffline') {
      // Recovery can repeat a cancellation over the remaining device port.
      if (command.epoch <= this.offlineEpoch) return;
      this.offlineEpoch = command.epoch;
      while (this.offline.first) this.release(this.offline.first, 'cancelled');
      return;
    }
    const stream = this.streams.get(command.channel);
    if (stream) stream.callerTimed = true;
  }

  send(channel: string, value: unknown, handOffInput = false, job?: number): void {
    const stream = this.streams.get(channel);
    if (!stream) throw new Error('device flow closed');
    if (!readRenderInterval(value, this.interval)) {
      if (job !== undefined || !this.signal(stream, value)) throw new Error('device signal refused');
      return;
    }
    if (job !== undefined && this.jobs.has(job)) throw new Error('chain already awaiting a block');
    const pull = stream.reserve(this.interval, job);
    try { stream.handle.pull(pull, value, handOffInput); }
    catch (error) {
      pull.release();
      throw error;
    }
    pull.pending = true;
    if (job !== undefined) this.jobs.set(job, pull);
    else this.schedule(pull);
  }

  private signal(stream: Stream, value: unknown): boolean {
    if (record(value)?.type !== 'configure') return stream.handle.signal(value);
    stream.handle.signal(value, () => this.reset(stream));
    stream.configuration = (stream.configuration ?? 0) + 1;
    return true;
  }

  // The export can be held indefinitely. Quarantine owns its own timeout
  // and resets or closes the processor when the check ends.
  private schedule(pull: Pull) {
    if (pull.offline) this.offline.add(pull);
    else if (!pull.stream.callerTimed) {
      pull.expires = Date.now() + 5000;
      pull.until = performance.now() + 5000;
      this.normal.add(pull);
      this.timer ??= setTimeout(this.expire, 5000);
    }
  }

  private take(pull: Pull) {
    pull.pending = false;
    if (pull.job !== undefined) this.jobs.delete(pull.job);
    else if (pull.expires) this.normal.remove(pull);
    else if (pull.offline) {
      this.offline.remove(pull);
      return this.offlineEpoch;
    }
  }

  /** After an asynchronous handoff the caller cannot catch a refused send. Retire only that route. */
  sendFromHost(channel: string, payload: unknown) {
    try { this.send(channel, payload, true); }
    catch (e) { this.closed(channel, message(e))?.handle.close(); }
  }

  private commit(stream: Stream, slot: RenderSlot, receipt?: true) {
    if (!(slot instanceof Pull) || slot.stream !== stream || !slot.pending) throw new Error('invalid processor slot');
    const { channel, configuration } = stream;
    const { job, t0, block, reports, expires, until } = slot;
    const offlineEpoch = this.take(slot);
    slot.release();
    if (expires && (Date.now() >= expires || performance.now() >= until)) {
      this.notify({ t: 'expired', channel, t0 });
      return false;
    }
    if (job !== undefined) this.chainResult?.(job, channel, block, true);
    else if (this.notify({ t: 'block', channel, t0, payload: block!, reports, receipt, configuration, offlineEpoch }) !== true) return false;
    return stream.channel === channel && configuration === stream.configuration
      && (offlineEpoch === undefined || offlineEpoch === this.offlineEpoch);
  }

  private reset(stream: Stream) {
    for (const pull of stream.slots) {
      if (!pull.pending) continue;
      if (pull.job === undefined) this.release(pull, 'cancelled');
      else {
        const { job } = pull;
        this.cancelPull(pull);
        this.chainFailure?.(job, stream.channel, 'processor reconfigured');
      }
    }
  }

  private release(pull: Pull, reason: 'expired' | 'cancelled') {
    const { t0, stream } = pull;
    this.cancelPull(pull);
    this.notify({ t: reason, channel: stream.channel, t0 });
  }

  private cancelPull(pull: Pull) {
    this.take(pull);
    pull.stream.handle.cancel(pull);
  }

  /** One clock serves live pulls. The chain worker owns the deadlines of all job pulls. */
  private expire = () => {
    this.timer = undefined;
    const now = Date.now();
    const tick = performance.now();
    while (this.normal.first) {
      const pull = this.normal.first;
      const remaining = Math.min(pull.expires - now, pull.until - tick);
      if (remaining > 0) {
        this.timer = setTimeout(this.expire, remaining);
        break;
      }
      this.release(pull, 'expired');
    }
  };

  cancel(id: number) {
    const pull = this.jobs.get(id);
    if (!pull) return;
    this.cancelPull(pull);
  }

  private closed(channel: string, reason?: string) {
    const stream = this.streams.get(channel);
    if (!stream) return;
    this.streams.delete(channel);
    for (const pull of stream.slots) {
      if (pull.pending) this.take(pull);
      else if (!pull.cancelled) continue;
      pull.release();
    }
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
    const stream = this.streams.get(channel);
    if (!stream) throw new Error('device flow no longer live');
    for (const pull of stream.slots) if (pull.pending) this.cancelPull(pull);
    const hello = stream.handle.resume();
    this.streams.delete(channel);
    this.chainRetire?.(channel);
    stream.channel = 'device-' + ++this.sequence;
    this.streams.set(stream.channel, stream);
    this.announce(stream, hello, channel);
  }
}
