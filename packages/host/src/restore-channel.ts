import type { DeviceHandle } from './device-handle.ts';
import { recoveryCommand, recoverySnapshot } from '@wubl/protocol/host';
import type { Hello } from '@wubl/protocol';
import { SinkEvents } from './sink-events.ts';

/** Recovery needs the attached handle and the last confirmed device state.
 * The application owns the graph, transport, slot lifetime and failure policy. */
interface RecoverableDevice {
  handle: DeviceHandle;
  readonly ready: boolean;
  readonly info: { readonly kind: string; readonly hello: Hello | null };
  readonly quality?: { readonly sentTier: number };
}

const TIMEOUT = 500;
const QUEUE_LIMIT = 32;
// Per recovering session, including control fields, event bytes and borrowed planes.
const QUEUE_BYTES = 4 * 1024 * 1024;

/**
 * A replacement host endpoint may open a fresh authorized channel to the
 * same bundled processor. Its ordinary hello does not reset that processor.
 * Wait for hello before replaying messages. Channel open alone can succeed
 * just before a peer refuses a connection or is revoked.
 */
export class ChannelResume {
  resumed = 0;
  readonly events: SinkEvents = new SinkEvents(() => this.fail('invalid state while restoring pending sink events'));
  private timer?: ReturnType<typeof setTimeout>;
  private open = false;
  private preparation?: true | string;
  private pending?: unknown[];
  private queuedBytes = 0;
  private cancelled = false;
  private staging = false;
  private readonly original: DeviceHandle;

  constructor(private readonly session: RecoverableDevice, private readonly active: () => boolean,
    private readonly abandoned: (times: readonly number[]) => void, private readonly failed: (reason: string) => void) {
    this.original = session.handle;
    this.original.onReconnecting?.((_reason, times) => {
      const prepared = this.preparation ?? this.prepare();
      this.preparation = undefined;
      this.abandoned(times);
      if (prepared !== true) this.fail(prepared);
    }, () => { this.preparation = this.prepare(); });
    this.original.onReconnected?.(() => { this.open = true; });
  }

  /** Report failure in the later callback. Closing now could release a
   * dependent chain before its channel has a replacement queue. */
  private prepare(): true | string {
    if (!this.active() || !this.session.ready || !this.session.info.hello || this.pending) {
      return 'processor unavailable during sink recovery';
    }
    if (!this.events.disconnect(this.session.info.kind, this.session.quality?.sentTier)) {
      return 'unconfirmed processor state or too many events to resume safely';
    }
    this.pending = [];
    this.open = false;
    this.timer = setTimeout(() => this.fail('replacement sink did not receive a hello'), TIMEOUT);
    // Only the exceptional path needs a queue. Copy borrowed PCM at the same
    // point at which the live port would have synchronously cloned it.
    this.session.handle = {
      ...this.original,
      send: message => this.enqueue(message),
      close: () => { this.cancel(); this.original.close(); },
    };
    return true;
  }

  private enqueue(message: unknown) {
    if (!this.pending) return;
    if (this.staging) return this.fail('reentrant queued device message');
    this.staging = true;
    try { this.snapshot(message, this.pending); }
    catch { if (this.pending) this.fail('invalid queued device message'); }
    finally { this.staging = false; }
  }

  private snapshot(message: unknown, queue: unknown[]) {
    const type = recoveryCommand(message);
    if (this.pending !== queue) return;
    // Sample buffers can be much larger than the render queue. A reset
    // needs normal reconfiguration, including the offline ready barrier.
    if (queue.length >= QUEUE_LIMIT || !type) {
      this.fail('processor changed or queue filled during sink recovery');
      return;
    }
    const { payload, bytes } = recoverySnapshot(message, QUEUE_BYTES - this.queuedBytes);
    if (this.pending !== queue) return;
    // Check the final private command, including both exclusions, before admission.
    if (recoveryCommand(payload) !== type) return this.fail('changed queued device message');
    this.queuedBytes += bytes;
    queue.push(payload);
  }

  /** Returns true only for the replacement channel's initial hello. */
  consume(hello: Hello): boolean {
    const queue = this.pending;
    if (!queue) return false;
    if (this.staging || !this.open || !this.active() || JSON.stringify(hello) !== JSON.stringify(this.session.info.hello)) {
      this.fail('unexpected processor on replacement channel');
      return true;
    }
    // A successful hello must preserve uncertain note/parameter transitions
    // until the first new render, even when there was no queued render.
    this.releaseQueue();
    try {
      for (const payload of queue) {
        this.original.send(payload);
        if (this.cancelled || !this.active()) {
          this.cancel();
          return true;
        }
      }
      this.resumed++;
    } catch { this.fail('replacement sink rejected queued work'); }
    finally { queue.length = 0; }
    return true;
  }

  private fail(reason: string) {
    this.cancel();
    this.original.close();
    this.failed(reason);
  }

  private releaseQueue() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    this.queuedBytes = 0;
    this.session.handle = this.original;
  }

  cancel(): void {
    this.cancelled = true;
    if (this.pending) this.pending.length = 0;
    this.releaseQueue();
    this.events.dispose();
  }
}
