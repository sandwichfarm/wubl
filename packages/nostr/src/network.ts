import { RelayPool, type RelayAuthOptions, type RelayPoolOptions } from 'applesauce-relay';
import { Observable, TimeoutError, defer, finalize, from, takeWhile, type ObservableInput } from 'rxjs';
import { check, kinds, one, relayUrl, verifyEnvelope, type Filter, type NostrEvent } from './wire.ts';

/** Small transport seam, also useful for captive networks and deterministic offline tests. */
export interface RelayIO {
  read(url: string, filters: Filter[], live: boolean, timeoutMs: number): Observable<unknown>;
  publish(url: string, event: NostrEvent, timeoutMs: number): ObservableInput<{ ok: boolean; message?: string }>;
  count?(url: string, filters: Filter[], timeoutMs: number): ObservableInput<{ count: number; approximate?: boolean }>;
  close?(): void;
}
export type Authenticate = (url: string, challenge: string, signal: AbortSignal) => Promise<NostrEvent>;

/** Use individual high-level v7 operations on a shared pool. Never deduplicate unverified events in a relay group. */
export function applesauce(options: { pool?: RelayPoolOptions; authenticate?: Authenticate } = {}): RelayIO {
  // A rotating reader visits many relays, so an idle socket closes soon after its last request.
  const pool = new RelayPool({ eventTimeout: 60_000, keepAlive: 1000, ...options.pool });
  const auth = (timeout: number, stop?: AbortSignal): RelayAuthOptions => options.authenticate ? {
    waitForAuth: true, authTimeout: timeout,
    onAuthRequired: async ({ relay, url, signal: operation }) => {
      const signal = stop ? AbortSignal.any([operation, stop]) : operation;
      signal.throwIfAborted();
      const result = await relay.authenticate({
        signEvent: async template => {
          check(relayUrl(one(template, 'relay')) === relayUrl(url), 'Unexpected AUTH relay');
          const challenge = one(template, 'challenge');
          const signed = verifyEnvelope(await options.authenticate!(url, challenge, signal));
          check(signed.kind === kinds.auth && signed.tags.length === 2 && !signed.content && one(signed, 'challenge') === challenge &&
            relayUrl(one(signed, 'relay')) === relayUrl(url), 'Unexpected signed challenge');
          return signed;
        },
      }, { signal, timeout });
      check(result.ok, 'Relay refused authentication');
    },
  } : { waitForAuth: false };
  return {
    read: (url, filters, live, timeout) => defer(() => {
      const relay = pool.relay(url);
      return live ? relay.subscription(filters, { ...auth(timeout), reconnect: 2 })
        : relay.request(filters, { ...auth(timeout), timeout, reconnect: 1 });
    }),
    publish: (url, event, timeout) => defer(() => {
      // v7 publish returns a Promise. Unsubscribing must also cancel any pending AUTH review.
      const stop = new AbortController();
      const send = pool.relay(url).publish(event, { ...auth(timeout, stop.signal), timeout, retries: 0, reconnect: false });
      return from(send).pipe(finalize(() => stop.abort()));
    }),
    count: (url, filters, timeout) => defer(() => pool.relay(url).count(filters, undefined, { ...auth(timeout), timeout, retries: 0 })),
    close: () => pool.close(),
  };
}

export interface RelayJob {
  url: string;
  filters: Filter[];
  live?: boolean;
  signal?: AbortSignal;
  /** Give up on a relay that has sent nothing at all for this long. */
  answerMs?: number;
  /** The stored events are in, or this relay could not give them. Called once. */
  settled?: (outcome: 'answered' | 'failed' | 'timeout') => void;
}

/** Whole catch-up deadline. A trickle of events can't hold it open. Live feeds survive EOSE until unsubscribe. */
export function readRelay(io: RelayIO, job: RelayJob, timeoutMs: number) {
  return new Observable<unknown>(subscriber => {
    if (job.signal?.aborted) { subscriber.complete(); return; }
    const stop = () => subscriber.complete();
    job.signal?.addEventListener('abort', stop, { once: true });
    subscriber.add(() => job.signal?.removeEventListener('abort', stop));
    const timer = setTimeout(() => subscriber.error(new TimeoutError()), timeoutMs);
    subscriber.add(() => clearTimeout(timer));
    const silent = job.answerMs === undefined ? undefined : setTimeout(() => subscriber.error(new TimeoutError()), job.answerMs);
    subscriber.add(() => clearTimeout(silent));
    return defer(() => io.read(job.url, job.filters, !!job.live, timeoutMs)).pipe(
      takeWhile(() => !subscriber.closed),
    ).subscribe({
      next(raw) {
        clearTimeout(silent);
        if (raw === 'EOSE') {
          clearTimeout(timer);
          if (!job.live) { subscriber.complete(); return; }
        }
        subscriber.next(raw);
      },
      error: err => subscriber.error(err),
      complete: () => subscriber.complete(),
    });
  });
}
