import { realClock, type Clock } from './store.ts';

export type TargetType = 'relay' | 'server';

export interface PacerOptions {
  relayLimit?: number;
  serverLimit?: number;
  /** Retries after a rate limit, waiting 2, 4, 8 s. */
  maxRetries?: number;
  /** Successes in a row before concurrency grows back by one. */
  restoreAfter?: number;
  clock?: Clock;
}

interface Lane { limit: number; max: number; active: number; peak: number; streak: number; waiting: (() => void)[] }

export const isRateLimited = (message: string | undefined) => !!message && message.startsWith('rate-limited:');

/**
 * Per-target concurrency: 4 events in flight per relay and 2 uploads per Blossom server by default.
 * A "rate-limited:" answer halves that target's concurrency (min 1) and retries with backoff.
 */
export class Pacer {
  private readonly lanes = new Map<string, Lane>();
  private readonly opts: Required<Omit<PacerOptions, 'clock'>>;
  private readonly clock: Clock;

  constructor(options: PacerOptions = {}) {
    this.opts = { relayLimit: 4, serverLimit: 2, maxRetries: 3, restoreAfter: 4, ...options };
    this.clock = options.clock ?? realClock;
  }

  private lane(target: string, type: TargetType) {
    let lane = this.lanes.get(target);
    if (!lane) {
      const max = type === 'relay' ? this.opts.relayLimit : this.opts.serverLimit;
      lane = { limit: max, max, active: 0, peak: 0, streak: 0, waiting: [] };
      this.lanes.set(target, lane);
    }
    return lane;
  }

  /** Current concurrency, in-flight count and highest in-flight count seen for a target. */
  stats(target: string) {
    const lane = this.lanes.get(target);
    return { limit: lane?.limit ?? 0, active: lane?.active ?? 0, peak: lane?.peak ?? 0 };
  }

  private async acquire(lane: Lane, signal?: AbortSignal) {
    while (lane.active >= lane.limit) {
      signal?.throwIfAborted();
      await new Promise<void>(resolve => lane.waiting.push(resolve));
    }
    signal?.throwIfAborted();
    lane.active++;
    lane.peak = Math.max(lane.peak, lane.active);
  }

  private release(lane: Lane) {
    lane.active--;
    for (const wake of lane.waiting.splice(0)) wake();
  }

  /**
   * Run `task` within the target's limit. `limited(result)` says whether the target answered with a
   * rate limit; such results are retried up to `maxRetries` times, then returned as they are.
   */
  async run<T>(target: string, type: TargetType, task: () => Promise<T>, limited: (result: T) => boolean,
    signal?: AbortSignal): Promise<T> {
    const lane = this.lane(target, type);
    for (let attempt = 0; ; attempt++) {
      await this.acquire(lane, signal);
      let result: T;
      try { result = await task(); }
      finally { this.release(lane); }
      if (!limited(result)) {
        if (++lane.streak >= this.opts.restoreAfter && lane.limit < lane.max) {
          lane.limit++;
          lane.streak = 0;
          for (const wake of lane.waiting.splice(0)) wake();
        }
        return result;
      }
      lane.streak = 0;
      lane.limit = Math.max(1, Math.floor(lane.limit / 2));
      if (attempt >= this.opts.maxRetries) return result;
      await this.clock.sleep(2000 * 2 ** attempt, signal);
    }
  }
}
