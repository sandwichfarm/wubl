import { EMPTY, Observable, fromEvent, of, takeUntil } from 'rxjs';
import { batches, matcher, type Query } from './queries.ts';
import { planReads, type Lookup, type ReadPlan, type Source } from './routing.ts';
import { plans, relayJobs, Requests, type RelayProgress, type Session } from './scan.ts';
import { Rotation } from './outbox.ts';
import type { RelayJob } from './network.ts';
import { check, isUInt } from './wire.ts';
import type { ParsedEvent } from './parse.ts';

export interface DiscoveryOptions {
  sources?: Source[];
  live?: boolean;
  /** One local snapshot. Even cached relay lists, search relays and pointer hints cannot initiate network I/O. */
  offline?: boolean;
  signal?: AbortSignal;
  /** Who has been reached so far, as groups of relays are read in turn. */
  coverage?: (state: Coverage) => void;
  /** How often a live feed goes round again for people whose relays it has no slot to stay on. */
  cycleMs?: number;
  /** A finite window keeps a live firehose from growing without bound. */
  capacity?: number;
}
export interface Coverage {
  people: number;
  /** People at least one of whose relays answered. */
  reached: number;
  /** Relays asked so far, and how many of them answered. */
  relays: number;
  answered: number;
  /** Every reachable person has been read, or there is nobody left to ask. */
  done: boolean;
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
export function discover(session: Session, query: Query, options: DiscoveryOptions = {}) {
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
    const { settings, liveness } = session;
    const healthy = (urls: string[]) => liveness?.filter(urls) ?? urls;
    /** Relays with a request running, by number of requests. A relay keeps its slot until the last one ends. */
    const running = new Map<string, number>();
    const asked = new Set<string>(), answered = new Set<string>();
    const rotation = new Rotation();
    let planning = true, caching = 0, catchingUp = 0;
    const busy = () => new Set(running.keys());
    const project = (lookup: Lookup) =>
      planReads(query, sources, settings, session.owner, lookup, options.offline ? undefined : healthy, busy());
    const cancels = new Set<ReturnType<typeof setTimeout>>();
    const later = (ms: number, run: () => void) => {
      const timer = setTimeout(() => {
        cancels.delete(timer);
        try { run(); } catch (error) { output.error(error); }
      }, ms);
      cancels.add(timer);
    };
    output.add(() => { for (const timer of cancels) clearTimeout(timer); });
    let round = false;
    const report = () => {
      if (output.closed) return;
      const done = !planning && !catchingUp && !waiting.size;
      const people = current?.people ?? [];
      options.coverage?.({ people: people.length, reached: people.filter(p => rotation.reached(p)).length,
        relays: asked.size, answered: answered.size, done });
      if (!done) return;
      if (!live) { if (!running.size && !caching) output.complete(); return; }
      // Everyone has been read once. Go round again for the people none of whose own relays is held open.
      const away = people.filter(p => p.relays?.length && !p.relays.some(url => running.has(url) && current.routes.has(url))).map(p => p.pubkey);
      if (round || !away.length) return;
      round = true;
      later(options.cycleMs ?? 60_000, () => { round = false; rotation.forget(away); shift(); });
    };
    const start = (jobs: RelayJob[], stay: boolean) => {
      const byRelay = new Map<string, RelayJob[]>();
      for (const job of jobs) byRelay.set(job.url, [...byRelay.get(job.url) ?? [], job]);
      for (const [url, group] of byRelay) {
        const base = current.base.includes(url);
        asked.add(url);
        catchingUp += group.length;
        running.set(url, (running.get(url) ?? 0) + 1);
        // A filter without authors reads everyone who publishes there.
        const readers = (job: RelayJob) => job.filters.flatMap(f => f.authors
          ?? current.people.filter(p => p.relays?.includes(url)).map(p => p.pubkey));
        for (const job of group) rotation.ask(url, readers(job));
        let open = group.length;
        const settle = (n: number) => { open -= n; catchingUp -= n; };
        const reads = group.map(job => ({ ...job, // A finite read of a configured relay gets its whole deadline. A feed moves on and asks again later.
          answerMs: base && !live ? undefined : Math.min(settings.timeoutMs, 10_000),
          settled: (outcome: 'answered' | 'failed' | 'timeout') => {
            if (outcome === 'failed') rotation.release(url, readers(job));
            if (outcome === 'answered') { rotation.answer(url, readers(job)); answered.add(url); }
            settle(1);
          } }));
        output.add(relayJobs(session, reads, 'results').subscribe({
          next(result) {
            if (result.type === 'relay') { output.next(result); shift(); }
            else offer(result.entry, result.relay);
          },
          error: error => output.error(error),
          complete() {
            settle(open);
            const left = running.get(url)! - 1;
            if (left) running.set(url, left); else running.delete(url);
            // A live relay that went away is asked again once its backoff ends. Others take its people meanwhile.
            if (live && stay && !left && current.routes.has(url)) {
              requests.forget(url);
              later(Math.max(5000, liveness?.getBackoffRemaining(url) ?? 0), () => apply(project(fs => session.catalog.query(fs))));
            }
            shift();
          },
        }));
      }
    };
    /** Newly planned relays wait here while a rotating group holds the slots: `maxRelays` is never exceeded. */
    const waiting = new Map<string, RelayJob[]>();
    const seat = () => {
      for (const [url, jobs] of [...waiting]) {
        if (!running.has(url) && running.size >= settings.maxRelays) continue;
        if (waiting.delete(url)) start(jobs, true);
      }
    };
    /** Give every free slot to the best group for the people not reached yet. */
    let shifting = false, again = false;
    const shift = () => {
      if (output.closed || !current) return;
      if (shifting) { again = true; return; }
      shifting = true;
      // A relay can finish while its group is still being started, which frees its slot at once.
      do {
        again = false;
        seat();
        const slots = Math.max(0, settings.maxRelays - running.size);
        const group = rotation.next(current.people, current.scoped, slots, current.base, healthy, busy());
        start([...group].flatMap(([url, filters]) => batches(filters, 10).map(fs => ({ url, filters: fs }))), false);
      } while (again && !output.closed);
      shifting = false;
      report();
    };
    const apply = (plan: ReadPlan) => {
      current = plan;
      requests.retain(plan.routes.keys());
      for (const row of rows.values()) offer(row.entry, row.source);
      if (output.closed) return;
      const local = cached.add('cache', plan.filters).flatMap(job => job.filters);
      caching++;
      output.add(session.catalog.stream(local).subscribe({
        next: entry => offer(entry, 'cache'),
        error: error => output.error(error),
        complete() { caching--; if (options.offline) output.complete(); else report(); },
      }));
      if (options.offline || output.closed) return;
      for (const url of waiting.keys()) if (!plan.routes.has(url)) waiting.delete(url);
      for (const [url, fs] of plan.routes) {
        const jobs = requests.add(url, fs, live);
        if (jobs.length) waiting.set(url, [...waiting.get(url) ?? [], ...jobs]);
      }
      shift();
    };
    const directory = options.offline
      ? of(project(filters => session.catalog.query(filters)))
      : plans(session, project, progress => output.next(progress));
    output.add(directory.subscribe({
      next(plan) { try { apply(plan); } catch (error) { output.error(error); } },
      error: error => output.error(error),
      complete() { planning = false; if (!options.offline) shift(); },
    }));
  }).pipe(takeUntil(cancelled(options.signal)));
}
