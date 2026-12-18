import { matchFilter, type ProfilePointer } from 'applesauce-core/helpers';
import { Observable, Subscription, TimeoutError, from, mergeMap, takeWhile } from 'rxjs';
import type { RelayLiveness } from 'applesauce-relay';
import type { Catalog } from './catalog.ts';
import { readRelay, type RelayIO, type RelayJob } from './network.ts';
import type { ParsedEvent } from './parse.ts';
import { batches } from './queries.ts';
import { planMigration, type PendingMigration } from './migration.ts';
import { listRelays, lookupFilters, maxListed, relayPolicy, type Lookup } from './routing.ts';
import type { NostrSettings } from './settings.ts';
import { kinds, type Filter } from './wire.ts';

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
  /** Shared by every read of one client, so a relay found dead is not given a slot by the next one. */
  liveness?: RelayLiveness;
  legacy?: (plan: PendingMigration) => void;
}

/** An EOSE, authentication error, or connection loss on one relay never terminates another. */
export function scan(session: Session, job: RelayJob, phase: RelayProgress['phase']) {
  return new Observable<Hit | RelayProgress>(output => {
    const { url, filters: request, live } = job;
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
    let settled = false;
    const status = (outcome: RelayProgress['outcome']) => {
      if (!settled) { settled = true; job.settled?.(outcome === 'eose' || outcome === 'limited' ? 'answered' : outcome === 'timeout' ? 'timeout' : 'failed'); }
      if (outcome === 'failed' || outcome === 'timeout') session.liveness?.recordFailure(url);
      else session.liveness?.recordSuccess(url);
      output.next({ type: 'relay', phase, relay: url, outcome, received, rejected });
    };
    return readRelay(session.io, job, session.settings.timeoutMs).pipe(takeWhile(withinBudget)).subscribe({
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

  /** A relay that went away may be asked the same again. */
  forget(url: string) { this.urls.delete(url); }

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

export function relayJobs(session: Session, jobs: RelayJob[], phase: RelayProgress['phase']) {
  // Two catch-up requests per relay. After EOSE a live subscription keeps forwarding new events
  // without holding a slot. One slow host cannot starve the rest of the pool.
  const queues = new Map<string, RelayJob[]>();
  for (const job of jobs) {
    if (!queues.has(job.url)) queues.set(job.url, []);
    queues.get(job.url)!.push(job);
  }
  return from(queues.values()).pipe(mergeMap(queue => new Observable<Hit | RelayProgress>(output => {
    let remaining = queue.length, pending = 0, index = 0, pumping = false, heard = false;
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
        output.add(scan(session, job, phase).subscribe({
          next(message) {
            output.next(message);
            if (message.type === 'hit') heard = true;
            else {
              if (message.outcome !== 'failed' && message.outcome !== 'timeout') heard = true;
              // Never a word from this relay: don't wait out the same silence for every remaining batch.
              else if (!heard) {
                for (const skipped of queue.splice(index)) { remaining--; skipped.settled?.(message.outcome); }
              }
              release();
            }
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
    const allowed = relayPolicy(settings), listed = relayPolicy(settings, maxListed);
    // A configured bootstrap set must not consume the slots for learned contact-list outboxes.
    const healthy = (urls: string[]) => session.liveness?.filter(urls) ?? urls;
    const lookups = allowed(settings.lookupRelays);
    const maxDirectory = allowed(settings.relays).length + lookups.length + settings.maxRelays;
    const requests = new Requests(maxDirectory);
    const tasks = new Subscription();
    const seen = new Map<string, string>();
    let active = 0;
    let scheduled = false;
    let cost = 0;
    const refresh = () => {
      if (scheduled || output.closed) return;
      scheduled = true;
      const timer = setTimeout(() => {
        scheduled = false;
        const started = performance.now();
        try { plan(); } catch (e) { output.error(e); }
        cost = performance.now() - started;
        // A large graph takes longer to plan. Spend at most a fifth of the time on it while lists pour in.
      }, Math.max(8, Math.min(1000, cost * 4)));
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
        if (!group.length) return;
        for (const url of listed(urls)) {
          if (!routes.has(url) && routes.size >= maxDirectory) continue;
          if (!routes.has(url)) routes.set(url, []);
          routes.get(url)!.push(...group);
        }
      };
      add(settings.relays, filters);
      add(lookups, lookupFilters(filters));
      // A contact list or curator's crate may exist only on its author's write relays.
      const authors = new Set(filters.flatMap(f => f.authors ?? []));
      if (filters.length && owner) authors.add(owner);
      if (authors.size) {
        const relayFilters = batches([...authors].slice(0, settings.maxAuthors)).map(group =>
          ({ authors: group, kinds: [kinds.relays] }));
        const requested = new Set(filters.flatMap(f => f.kinds?.includes(kinds.relays) ? f.authors ?? [] : []));
        const missing = relayFilters.flatMap(f => f.authors).filter(pk => !requested.has(pk));
        if (missing.length) add([...settings.relays, ...lookups], batches(missing).map(authors => ({ authors, kinds: [kinds.relays] })));
        const pointers: ProfilePointer[] = catalog.query(relayFilters).flatMap(({ data, event }) =>
          data.family === 'relays' ? [{ pubkey: event.pubkey, relays: healthy(listed(data.write)) }] : []);
        const wanted = new Map<string, Filter[]>();
        for (const f of filters) if (!f.kinds?.includes(kinds.relays)) for (const pk of f.authors ?? []) {
          if (!wanted.has(pk)) wanted.set(pk, []);
          wanted.get(pk)!.push({ ...f, authors: [pk] });
        }
        for (const p of listRelays(pointers.filter(p => wanted.has(p.pubkey)), owner, settings.maxRelays))
          add(p.relays ?? [], wanted.get(p.pubkey)!);
      }
      const jobs = Array.from(routes).flatMap(([url, fs]) => requests.add(url, fs))
        .map(job => ({ ...job, answerMs: Math.min(settings.timeoutMs, 10_000) }));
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
