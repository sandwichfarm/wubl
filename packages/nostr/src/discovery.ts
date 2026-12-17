import { EMPTY, Observable, fromEvent, map, merge, mergeMap, of, takeUntil } from 'rxjs';
import { matcher, type Query } from './queries.ts';
import { planReads, type Lookup, type ReadPlan, type Source } from './routing.ts';
import { Cursors, plans, relayJobs, Requests, type RelayProgress, type Session } from './scan.ts';
import { check, isUInt } from './wire.ts';
import type { ParsedEvent } from './parse.ts';

export interface DiscoveryOptions {
  sources?: Source[];
  live?: boolean;
  /** One local snapshot. Even cached relay lists, search relays and pointer hints cannot initiate network I/O. */
  offline?: boolean;
  signal?: AbortSignal;
  /** A full refresh ignores per-relay incremental cursors. */
  refresh?: boolean;
  /** A finite window keeps a live firehose from growing without bound. */
  capacity?: number;
}
export interface Row {
  key: string;
  slot: number;
  trust: number;
  entry: ParsedEvent;
  source: string;
}
export type FeedChange =
  | { type: 'insert' | 'update'; row: Row }
  | { type: 'remove'; key: string; slot: number }
  | RelayProgress;

export function cancelled(signal?: AbortSignal) {
  return signal ? fromEvent(signal, 'abort') : EMPTY;
}

/** Incremental feed. A consumer can append on insert, patch by key on update, and leave all other slots alone. */
export function discover(session: Session, query: Query, options: DiscoveryOptions = {}, cursors = new Cursors()) {
  return new Observable<FeedChange>(output => {
    if (options.signal?.aborted) { output.complete(); return; }
    const { sources = ['global'], live = false, capacity = 1000 } = options;
    check(isUInt(capacity) && capacity > 0, 'Invalid discovery capacity');
    const matches = matcher(query);
    if (!sources.length || !query.filters.length) { output.complete(); return; }
    const rows = new Map<string, Row>();
    const requests = new Requests(session.settings.maxRelays);
    const cached = new Requests(1);
    let nextSlot = 0;
    let current: ReadPlan;
    const remove = (key: string) => {
      const row = rows.get(key);
      if (row && rows.delete(key)) output.next({ type: 'remove', key, slot: row.slot });
    };
    const offer = (entry: ParsedEvent, source: string) => {
      if (output.closed) return;
      const key = entry.key;
      const prior = rows.get(key);
      if (!current.includes(entry) || !matches(entry)) { remove(key); return; }
      const trust = current.trust(entry.event.pubkey);
      if (prior?.entry.event.id === entry.event.id && prior.trust === trust) return;
      if (!prior && rows.size >= capacity) return;
      const row = { entry, key, slot: prior?.slot ?? nextSlot++, trust, source };
      // Subscribers can keep and mutate their own row without affecting a later re-plan.
      rows.set(key, structuredClone(row));
      output.next({ type: prior ? 'update' : 'insert', row });
    };
    // A replacement may stop matching the current query. Expiry and valid NIP-09 deletions remove only that row.
    output.add(session.catalog.changes$.subscribe(change => {
      if (change.type === 'remove' && rows.get(change.key)?.entry.event.id === change.id) remove(change.key);
      if (change.type === 'put' && rows.has(change.entry.key)) offer(change.entry, change.source ?? 'cache');
    }));
    const project = (lookup: Lookup) => planReads(query, sources, session.settings, session.owner, lookup);
    const directory = options.offline
      ? of(project(filters => session.catalog.query(filters)))
      : plans(session, project, report => output.next(report));
    return directory.pipe(mergeMap(plan => {
      current = plan;
      requests.retain(plan.routes.keys());
      for (const row of rows.values()) offer(row.entry, row.source);
      if (output.closed) return EMPTY;
      const local = cached.add('cache', plan.filters).flatMap(job => job.filters);
      const hits = session.catalog.stream(local).pipe(map(entry => ({ type: 'hit' as const, entry, relay: 'cache' })));
      if (options.offline) return hits;
      const jobs = Array.from(plan.routes).flatMap(([url, fs]) => requests.add(url, fs, live));
      return merge(hits, relayJobs(session, jobs, 'results', options.refresh ? undefined : cursors));
    })).subscribe({
      next(result) {
        if (result.type === 'relay') output.next(result);
        else offer(result.entry, result.relay);
      },
      error: error => output.error(error),
      complete: () => output.complete(),
    });
  }).pipe(takeUntil(cancelled(options.signal)));
}
