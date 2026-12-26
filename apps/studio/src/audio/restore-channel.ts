import type { DeviceHandle } from '@wubl/host';
import type { Hello } from '@wubl/protocol';
import { SinkEvents } from './sink-events.ts';
import type { Session } from './sessions.ts';

const TIMEOUT = 500;
const QUEUE_LIMIT = 32;

/**
 * A replacement host endpoint may open a fresh authorized channel to the
 * same bundled processor. Its ordinary hello does not reset that processor.
 * Wait for hello before replaying messages. Channel open alone can succeed
 * just before a peer refuses a connection or is revoked.
 */
export class ChannelResume {
  resumed = 0;
  readonly events = new SinkEvents();
  private timer?: ReturnType<typeof setTimeout>;
  private open = false;
  private preparation?: true | string;
  private pending?: unknown[];
  private readonly original: DeviceHandle;

  constructor(private readonly session: Session, private readonly active: () => boolean,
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
    const type = (message as { type?: string } | null)?.type;
    // Sample buffers can be much larger than the render queue. A reset
    // needs normal reconfiguration, including the offline ready barrier.
    if (this.pending.length >= QUEUE_LIMIT || type === 'sample.load' || type === 'configure') {
      this.fail('processor changed or queue filled during sink recovery');
      return;
    }
    try { this.pending.push(structuredClone(message)); }
    catch { this.fail('invalid queued device message'); }
  }

  /** Returns true only for the replacement channel's initial hello. */
  consume(hello: Hello): boolean {
    const queue = this.pending;
    if (!queue) return false;
    if (!this.open || !this.active() || JSON.stringify(hello) !== JSON.stringify(this.session.info.hello)) {
      this.fail('unexpected processor on replacement channel');
      return true;
    }
    this.cancel();
    try {
      for (const payload of queue) this.original.send(payload);
      this.resumed++;
    }
    catch { this.fail('replacement sink rejected queued work'); }
    return true;
  }

  private fail(reason: string) {
    this.cancel();
    this.original.close();
    this.failed(reason);
  }

  cancel() {
    clearTimeout(this.timer);
    this.pending = undefined;
    this.session.handle = this.original;
  }
}
