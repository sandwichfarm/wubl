import { EMPTY, Observable, TimeoutError, catchError, defer, distinct, from, map, mergeMap, of, take, takeUntil, throwIfEmpty, timeout } from 'rxjs';
import { cancelled } from './discovery.ts';
import { parseEvent, validateUnsigned } from './parse.ts';
import { privatePublication, publicationRelays, relayPolicy } from './routing.ts';
import { plans, type Session } from './scan.ts';
import { isUnlisted } from './files.ts';
import { check, kinds, nowSeconds, verifyEnvelope, type NostrEvent } from './wire.ts';

export interface PublishOptions {
  /** Retry a specific subset instead of re-routing and re-signing. */
  relays?: string[];
  signal?: AbortSignal;
  /** Send only via cached routes, without refreshing relay lists. */
  cachedOnly?: boolean;
}
export interface PublishResult {
  relay: string;
  id: string;
  status: 'accepted' | 'rejected' | 'failed' | 'timeout';
  message?: string;
  /** The relay accepted the event even though this local write failed. */
  cacheFailed?: true;
}

export function publicationSummary(results: readonly PublishResult[]) {
  const destinations = new Map<string, boolean>();
  for (const result of results) {
    check(result.id === results[0]!.id, 'Expected one published event');
    destinations.set(result.relay, !!destinations.get(result.relay) || result.status === 'accepted');
  }
  const accepted: string[] = [], retry: string[] = [];
  for (const [relay, ok] of destinations) (ok ? accepted : retry).push(relay);
  return { accepted, retry, outcome: !accepted.length ? 'failed' : retry.length ? 'partial' : 'complete' } as const;
}

function deliver(session: Session, relay: string, event: NostrEvent): Observable<PublishResult> {
  const { timeoutMs } = session.settings;
  const id = event.id;
  return defer(() => from(session.io.publish(relay, structuredClone(event), timeoutMs))).pipe(
    timeout({ first: timeoutMs }), take(1), throwIfEmpty(),
    map((result): PublishResult => {
      check(typeof result.ok === 'boolean', 'Invalid acknowledgement');
      return { id, relay, status: result.ok ? 'accepted' : 'rejected',
        message: typeof result.message === 'string' ? result.message.slice(0, 512) : undefined };
    }),
    catchError((err): Observable<PublishResult> => of({ id, relay, status: err instanceof TimeoutError ? 'timeout' : 'failed' })),
  );
}

/** Cold and explicit. Only the exact signed bytes are retried. NIP-42 and NIP-57 requests have distinct transports. */
export function publish(session: Session, raw: unknown, options: PublishOptions = {}): Observable<PublishResult> {
  return defer(() => {
    if (options.signal?.aborted) return EMPTY;
    const unlisted = isUnlisted(raw as NostrEvent);
    const event = unlisted ? verifyEnvelope(raw) : parseEvent(raw).event;
    check(event.pubkey === session.owner, 'Cannot publish for another account');
    check(event.kind !== kinds.zapRequest && event.kind !== kinds.auth && event.kind !== kinds.upload, 'This kind is not published to relays');
    validateUnsigned(event, nowSeconds());
    const { settings, catalog } = session;
    const policy = relayPolicy(settings);
    const targets = (urls: string[]) => {
      const permitted = policy(urls);
      if (privatePublication(event)) {
        const privateRelays = policy(settings.privateRelays);
        check(permitted.every(url => privateRelays.includes(url)), 'Not a private relay');
      }
      check(permitted.length > 0, 'No publishing destinations');
      return permitted;
    };
    const routes = options.relays ? of(targets(options.relays))
      : options.cachedOnly ? of(targets(publicationRelays(event, settings, fs => catalog.query(fs))))
      : plans(session, lookup => targets(publicationRelays(event, settings, lookup)));
    let stored = false;
    return routes.pipe(
      // One initial set and at most one set of additional learned routes. Bootstrap sends
      // must not exhaust the entire budget before a verified write relay is discovered.
      mergeMap(urls => from(urls)), distinct(), take(2 * settings.maxRelays),
      mergeMap(url => deliver(session, url, event), settings.maxRelays),
      map((result): PublishResult => {
        if (!unlisted && !stored && result.status === 'accepted') {
          try { catalog.ingest(event); }
          catch { return { ...result, cacheFailed: true }; }
          stored = true;
        }
        return result;
      }),
    );
  }).pipe(takeUntil(cancelled(options.signal)));
}
