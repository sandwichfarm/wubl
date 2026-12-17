import { LRU, matchFilter } from 'applesauce-core/helpers';
import { Observable, Subscription, TimeoutError, from, mergeMap, takeWhile } from 'rxjs';
import type { Catalog } from './catalog.ts';
import { readRelay, type RelayIO, type RelayJob } from './network.ts';
import type { ParsedEvent } from './parse.ts';
import { batches } from './queries.ts';
import { planMigration, type PendingMigration } from './migration.ts';
import { relayPolicy, type Lookup } from './routing.ts';
import type { NostrSettings } from './settings.ts';
import { kinds, nowSeconds, type Filter } from './wire.ts';

export interface RelayProgress {
  type: 'relay';
  phase: 'directory' | 'results';
  relay: string;
  outcome: 'eose' | 'closed' | 'timeout' | 'failed' | 'limited';
  received: number;
  rejected: number;
}
export interface Hit {
  type: 'hit';
  entry: ParsedEvent;
  relay: string;
}

export interface Session {
  io: RelayIO;
  catalog: Catalog;
  settings: NostrSettings;
  owner?: string;
  legacy?: (plan: PendingMigration) => void;
}

/** Cursors belong to a relay and an exact query. Never advance on partial answers or from an event's untrusted clock. */
export class Cursors {
  private readonly reads = new LRU<number>(1024);
  resume(url: string, filters: Filter[]) {
    const key = JSON.stringify([url, filters]);
    const since = this.reads.get(key);
    const started = nowSeconds();
    return {
      filters: since ? filters.map(f => f.until !== undefined ? f : { ...f, since: Math.max(f.since ?? 0, since) }) : filters,
      commit: () => this.reads.set(key, started - 60),
    };
  }
}

/** An EOSE, authentication error, or connection loss on one relay never terminates another. */
export function scan(session: Session, job: RelayJob, phase: RelayProgress['phase'], cursors?: Cursors) {
  return new Observable<Hit | RelayProgress>(output => {
    const { url, filters, live } = job;
    const cursor = cursors?.resume(url, filters);
    const request = cursor?.filters ?? filters;
    let received = 0, rejected = 0;
    let remaining = session.settings.maxEventsPerRequest;
    let limited = false, windowStart: number | undefined;
    // History and each minute of live traffic have independent budgets. Repeated EOSE frames
    // must not let a relay reset the counter. Charge invalid and duplicate events too.
    const withinBudget = (raw: unknown) => {
      if (raw === 'EOSE') {
        if (windowStart === undefined) {
          windowStart = performance.now();
          remaining = session.settings.maxEventsPerRequest;
        }
        return true;
      }
      if (windowStart !== undefined && performance.now() - windowStart >= 60_000) {
        windowStart = performance.now();
        remaining = session.settings.maxEventsPerRequest;
      }
      limited = remaining-- <= 0;
      return !limited;
    };
    const status = (outcome: RelayProgress['outcome']) => {
      if (outcome === 'eose' && !rejected && filters.every(f => !f.limit || received < f.limit)) cursor?.commit();
      output.next({ type: 'relay', phase, relay: url, outcome, received, rejected });
    };
    return readRelay(session.io, { ...job, filters: request }, session.settings.timeoutMs).pipe(takeWhile(withinBudget)).subscribe({
      next(raw) {
        if (raw === 'EOSE') { status('eose'); return; }
        received++;
        try {
          const entry = session.catalog.ingest(raw, request, url);
          if (entry) output.next({ type: 'hit', entry, relay: url });
        } catch {
          rejected++;
          if (phase === 'results' && session.legacy && session.owner) {
            // Only a dedicated, owner-scoped migration search attempts legacy decoding.
            let plan;
            try { plan = planMigration(raw, session.owner); } catch { return; }
            // Applesauce caches tag indices on its input. The reviewed source itself is frozen.
            const event = { ...plan.original };
            if (plan.status !== 'current' && request.some(f => matchFilter(f, event) &&
              (f.until === undefined || event.created_at <= f.until))) {
              try { session.legacy(plan); } catch (error) { output.error(error); }
            }
          }
        }
      },
      error(err) { status(err instanceof TimeoutError ? 'timeout' : 'failed'); output.complete(); },
      complete() { status(limited ? 'limited' : live || job.signal?.aborted ? 'closed' : 'eose'); output.complete(); },
    });
  });
}

/** Deduplicate routes as the trust graph grows. Preserve each filter's independent limit. */
export class Requests {
  private readonly urls = new Map<string, { sent: Map<string, Set<string>>; controller: AbortController }>();
  private readonly max: number;
  constructor(max: number) { this.max = max; }

  /** Release bootstrap slots when a verified outbox takes their place, including stalled live requests. */
  retain(urls: Iterable<string>) {
    const keep = new Set(urls);
    for (const [url, state] of this.urls) if (!keep.has(url)) {
      this.urls.delete(url);
      state.controller.abort();
    }
  }

  add(url: string, filters: Filter[], live = false): RelayJob[] {
    if (!filters.length) return [];
    if (!this.urls.has(url) && this.urls.size >= this.max) return [];
    const state = this.urls.get(url) ?? { sent: new Map<string, Set<string>>(), controller: new AbortController() };
    this.urls.set(url, state);
    const delta: Filter[] = [];
    for (const { authors, ...rest } of filters) {
      const key = JSON.stringify([rest, !!authors]);
      const prior = state.sent.get(key);
      if (prior && !authors) continue;
      const sent = prior ?? new Set<string>();
      state.sent.set(key, sent);
      if (authors) {
        const fresh = authors.filter(pk => !sent.has(pk));
        for (const pk of fresh) sent.add(pk);
        if (fresh.length) delta.push({ ...rest, authors: fresh });
      } else delta.push(rest);
    }
    return batches(delta, 10).map(filters => ({ url, filters, live, signal: state.controller.signal }));
  }
}

export function relayJobs(session: Session, jobs: RelayJob[], phase: RelayProgress['phase'], cursors?: Cursors) {
  // Two catch-up requests per relay. After EOSE a live subscription keeps forwarding new events
  // without holding a slot. One slow host cannot starve the rest of the pool.
  const queues = new Map<string, RelayJob[]>();
  for (const job of jobs) {
    if (!queues.has(job.url)) queues.set(job.url, []);
    queues.get(job.url)!.push(job);
  }
  return from(queues.values()).pipe(mergeMap(queue => new Observable<Hit | RelayProgress>(output => {
    let remaining = queue.length, pending = 0, index = 0, pumping = false;
    function pump() {
      if (pumping) return;
      pumping = true;
      while (!output.closed && index < queue.length && pending < 2) {
        const job = queue[index++]!;
        pending++;
        let catchingUp = true;
        const release = () => {
          if (!catchingUp) return;
          catchingUp = false;
          pending--;
          pump();
        };
        output.add(scan(session, job, phase, cursors).subscribe({
          next(message) {
            output.next(message);
            if (message.type === 'relay') release();
          },
          error: err => output.error(err),
          complete() {
            release();
            if (!--remaining) output.complete();
          },
        }));
      }
      pumping = false;
    }
    pump();
  })));
}

/**
 * Emit the cached plan immediately. Re-plan on a small batch of directory changes, never on a relay barrier.
 * Directory fetches are finite even for a live result feed. New feeds pick up new settings and contacts.
 */
export function plans<T>(session: Session, project: (lookup: Lookup) => T, progress?: (p: RelayProgress) => void) {
  return new Observable<T>(output => {
    const { catalog, settings, owner } = session;
    const allowed = relayPolicy(settings);
    // A configured bootstrap set must not consume the slots for learned contact-list outboxes.
    const maxDirectory = allowed(settings.relays).length + settings.maxRelays;
    const requests = new Requests(maxDirectory);
    const tasks = new Subscription();
    const seen = new Map<string, string>();
    let active = 0;
    let scheduled = false;
    const refresh = () => {
      if (scheduled || output.closed) return;
      scheduled = true;
      const timer = setTimeout(() => {
        scheduled = false;
        try { plan(); } catch (e) { output.error(e); }
      }, 8);
      tasks.add(() => clearTimeout(timer));
    };
    const plan = () => {
      const filters: Filter[] = [];
      const lookup: Lookup = wanted => {
        if (!wanted.length) return [];
        filters.push(...wanted);
        const entries = catalog.query(wanted);
        for (const p of entries) seen.set(p.key, p.event.id);
        return entries;
      };
      output.next(project(lookup));
      if (output.closed) return;
      const routes = new Map<string, Filter[]>();
      const add = (urls: string[], group: Filter[]) => {
        for (const url of allowed(urls)) {
          if (!routes.has(url) && routes.size >= maxDirectory) continue;
          if (!routes.has(url)) routes.set(url, []);
          routes.get(url)!.push(...group);
        }
      };
      add(settings.relays, filters);
      // A contact list or curator's crate may exist only on its author's write relays.
      const authors = new Set(filters.flatMap(f => f.authors ?? []));
      if (filters.length && owner) authors.add(owner);
      if (authors.size) {
        const relayFilters = batches([...authors].slice(0, settings.maxAuthors)).map(group =>
          ({ authors: group, kinds: [kinds.relays] }));
        const requested = new Set(filters.flatMap(f => f.kinds?.includes(kinds.relays) ? f.authors ?? [] : []));
        const missing = relayFilters.flatMap(f => f.authors).filter(pk => !requested.has(pk));
        if (missing.length) add(settings.relays, batches(missing).map(authors => ({ authors, kinds: [kinds.relays] })));
        const lists = catalog.query(relayFilters);
        for (const { data, event } of lists) {
          if (data.family !== 'relays') continue;
          const own = filters.filter(f => f.authors?.includes(event.pubkey) && !f.kinds?.includes(kinds.relays))
            .map(f => ({ ...f, authors: [event.pubkey] }));
          if (own.length) add(data.write, own);
        }
      }
      const jobs = Array.from(routes).flatMap(([url, fs]) => requests.add(url, fs));
      if (!jobs.length) {
        if (!active && !scheduled) output.complete();
        return;
      }
      active++;
      tasks.add(relayJobs(session, jobs, 'directory').subscribe({
        next(hit) {
          if (hit.type === 'relay') { progress?.(hit); return; }
          const { key, event } = hit.entry;
          if (seen.get(key) === event.id) return;
          seen.set(key, event.id);
          refresh();
        },
        error: err => output.error(err),
        complete() { if (!--active && !scheduled) output.complete(); },
      }));
    };
    output.add(tasks);
    plan();
  });
}
