import { EventMemory } from 'applesauce-core';
import { getEventHash, getExpirationTimestamp, isEphemeralKind, isReplaceable, LRU, matchFilter } from 'applesauce-core/helpers';
import { structuralFilter } from './queries.ts';
import { Observable, Subject } from 'rxjs';
import { parseEvent, type ParsedEvent } from './parse.ts';
import {
  check, checkTime, coordinate, copyUnsigned, distinct, isHash, isRecord, kinds, nowSeconds, values, warmupVerification,
  type Filter, type NostrEvent,
} from './wire.ts';

/** Storage returns candidates, never a trusted verdict. SQLite and memory share all acceptance rules. */
export interface CatalogIndex {
  transaction<T>(change: () => T): T;
  current(key: string): NostrEvent | undefined;
  candidates(filter: Filter, idsOnly: boolean): (NostrEvent | string | undefined)[];
  tombstones(target: Pick<ParsedEvent, 'event' | 'key'>): (NostrEvent | undefined)[];
  put(entry: ParsedEvent): void;
  remove(key: string, id: string): void;
  close(): void;
}

class MemoryIndex implements CatalogIndex {
  private readonly memory = new EventMemory();
  private readonly byKey = new Map<string, NostrEvent>();

  transaction<T>(change: () => T) { return change(); }
  current(key: string) { return isHash(key) ? this.memory.getEvent(key) : this.byKey.get(key); }
  candidates(filter: Filter, idsOnly: boolean) {
    const rows = this.memory.getByFilters(filter).sort(newest);
    return idsOnly ? rows.map(e => e.id) : rows;
  }
  tombstones(target: Pick<ParsedEvent, 'event' | 'key'>) {
    // Don't build a new lazy #e index for every event in a feed.
    return this.memory.getByFilters({ kinds: [kinds.deletion], authors: [target.event.pubkey] })
      .filter(request => deletes(request, target));
  }
  put({ event, key }: ParsedEvent) {
    const old = this.byKey.get(key);
    if (old) this.memory.remove(old.id);
    this.byKey.set(key, event);
    this.memory.add(event);
  }
  remove(key: string, id: string) {
    if (this.byKey.get(key)?.id === id) this.byKey.delete(key);
    this.memory.remove(id);
  }
  close() {
    this.byKey.clear();
    this.memory.reset();
  }
}

export type CatalogChange =
  | { type: 'put'; entry: ParsedEvent; source?: string }
  | { type: 'remove'; key: string; id: string };

export function newest(a: NostrEvent, b: NostrEvent) {
  return b.created_at - a.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Deletions belong to their signer. An a tag only covers versions up through the request. */
function deletes(request: NostrEvent, target: Pick<ParsedEvent, 'event' | 'key'>) {
  const { event, key } = target;
  return request.kind === kinds.deletion && event.kind !== kinds.deletion && request.pubkey === event.pubkey &&
    (values(request, 'e').includes(event.id) ||
      (isReplaceable(event.kind) && request.created_at >= event.created_at && values(request, 'a').includes(key)));
}

function mayStore(event: NostrEvent) {
  return !isEphemeralKind(event.kind) && event.kind !== kinds.zapRequest;
}

// Empty lists cannot widen an authors/tag restriction into a public feed.
const emptyList = (filter: Filter) => Object.values(filter).some(value => Array.isArray(value) && !value.length);

function searchable(event: NostrEvent, terms: string[]) {
  if (!terms.length) return true;
  // A negative prefilter on cold rows avoids signature work for unrelated text. Hits still need verification.
  if (!Array.isArray(event.tags) || typeof event.content !== 'string') return false;
  const fields = [event.content];
  for (const t of event.tags) {
    if (Array.isArray(t) && ['title', 'artist', 't'].includes(t[0]!) && typeof t[1] === 'string') fields.push(t[1]);
  }
  const text = fields.join(' ').toLowerCase();
  return terms.every(term => text.includes(term));
}

/**
 * A verified local catalogue. Only the winning signed event is kept per coordinate.
 * The parsed cache stays private so a consumer cannot change a future verdict.
 */
export class Catalog {
  private readonly index: CatalogIndex;
  private readonly verified = new LRU<ParsedEvent>(1024);
  private readonly expiring = new Map<string, { key: string; at: number }>();
  private timer?: ReturnType<typeof setTimeout>;
  private nextExpiry = Infinity;
  private readonly changes = new Subject<CatalogChange>();
  readonly changes$ = this.changes.asObservable();
  private closed = false;

  constructor(index: CatalogIndex = new MemoryIndex()) {
    this.index = index;
  }

  private verify(raw: unknown) {
    const id = isRecord(raw) ? raw.id : undefined;
    const cached = isHash(id) ? this.verified.get(id) : undefined;
    if (cached && isRecord(raw) && cached.event.sig === raw.sig) {
      // Only a byte-equivalent event can use a prior Schnorr check. Never trust a relay-supplied id alone.
      if (raw !== cached.event) check(getEventHash(copyUnsigned(raw)) === cached.event.id, 'Invalid cached event id');
      checkTime(cached.event, nowSeconds());
      return cached;
    }
    const entry = parseEvent(raw);
    check(mayStore(entry.event), 'This event must not be cached');
    this.verified.set(entry.event.id, entry);
    return entry;
  }

  private read(candidate?: NostrEvent) {
    if (!candidate) return;
    try { return this.verify(candidate); }
    catch { return; } // A single expired or corrupt local record cannot poison the remaining results.
  }

  private track({ event, key }: ParsedEvent) {
    const at = getExpirationTimestamp(event);
    if (at === undefined || this.expiring.has(event.id)) return;
    this.expiring.set(event.id, { key, at });
    this.schedule(at);
  }

  // One timer for the next exact NIP-40 second. Rounding unix time can lose an event in its last 500 ms.
  private schedule(at: number) {
    if (at >= this.nextExpiry || this.closed) return;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.nextExpiry = at;
    this.timer = setTimeout(() => {
      this.nextExpiry = Infinity;
      const now = nowSeconds();
      let next = Infinity;
      for (const [id, entry] of this.expiring) {
        if (entry.at > now) next = Math.min(next, entry.at);
        else {
          try { this.index.remove(entry.key, id); }
          catch { /* Expiration is enforced on every read even when the cache cannot be pruned. */ }
          this.forget(id);
          this.changes.next({ type: 'remove', key: entry.key, id });
        }
      }
      this.schedule(next);
    }, Math.min(2147483647, at * 1000 - Date.now()));
  }

  private forget(id: string) {
    this.expiring.delete(id);
    this.verified.delete(id);
  }

  private deleted(entry: Pick<ParsedEvent, 'event' | 'key'>) {
    return this.index.tombstones(entry).some(candidate => {
      const request = this.read(candidate);
      return request && deletes(request.event, entry);
    });
  }

  /** Check a migration's signed source against newer versions and deletions without storing a legacy shape. */
  superseded(event: NostrEvent) {
    check(!this.closed, 'Catalogue closed');
    const key = coordinate(event);
    const current = this.read(this.index.current(key));
    return (current?.key === key && newest(current.event, event) < 0) || this.deleted({ event, key });
  }

  /** Verify before touching the index, even for duplicates and deletion requests. */
  ingest(raw: unknown, filters?: Filter[], source?: string): ParsedEvent | undefined {
    check(!this.closed, 'Catalogue closed');
    const entry = this.verify(raw);
    const { event, key } = entry;
    // NIP-50 matching is relay-specific. Check all structural constraints on the verified event.
    if (filters) check(filters.some(f => !emptyList(f) && (f.until === undefined || event.created_at <= f.until)
      && matchFilter(f, event)), 'Event outside the requested filters');
    const removed: ParsedEvent[] = [];
    let replaced: string | undefined;
    const result = this.index.transaction(() => {
      const current = this.read(this.index.current(key));
      if (current?.key === key) {
        if (current.event.id === event.id) return 'duplicate';
        if (newest(current.event, event) < 0) return 'stale';
        replaced = current.event.id;
      }
      if (event.kind === kinds.deletion) {
        const targets = distinct([...values(event, 'e').filter(isHash), ...values(event, 'a')]);
        for (const target of targets) {
          const prior = this.read(this.index.current(target));
          if (prior && deletes(event, prior)) {
            this.index.remove(prior.key, prior.event.id);
            removed.push(prior);
          }
        }
      } else if (this.deleted(entry)) return 'stale';
      this.index.put(entry);
      return 'new';
    });
    if (result === 'stale') return;
    this.track(entry);
    if (result === 'new') {
      if (replaced) this.forget(replaced);
      for (const prior of removed) {
        this.forget(prior.event.id);
        this.changes.next({ type: 'remove', key: prior.key, id: prior.event.id });
      }
      if (this.changes.observed) this.changes.next({ type: 'put', entry: structuredClone(entry), source });
    }
    return structuredClone(entry);
  }

  /** NIP-01 limits apply per filter (default 500, at most 5,000 candidates). Search matches all words locally. */
  query(filters: Filter[]): ParsedEvent[] {
    const result: ParsedEvent[] = [];
    for (const entry of this.select(filters, false)) if (entry) result.push(entry);
    return result;
  }

  /** Deliver warm hits immediately and yield between short batches of cold signature checks. */
  stream(filters: Filter[]): Observable<ParsedEvent> {
    return new Observable(output => {
      // Start verifying immediately. Switch to WASM between batches when it becomes available.
      void warmupVerification();
      const cursor = this.select(filters, true);
      let timer: ReturnType<typeof setTimeout>;
      const step = () => {
        const deadline = performance.now() + 4;
        try {
          do {
            if (output.closed) return;
            if (this.closed) { output.complete(); return; }
            const result = cursor.next();
            if (result.done) { output.complete(); return; }
            if (result.value) output.next(result.value);
          } while (performance.now() < deadline);
          if (!output.closed) timer = setTimeout(step, 0);
        } catch (error) { output.error(error); }
      };
      output.add(() => { clearTimeout(timer); cursor.return(); });
      step();
    });
  }

  private *select(filters: Filter[], streaming: boolean): Generator<ParsedEvent | undefined, void> {
    check(!this.closed, 'Catalogue closed');
    const emitted = new Set<string>();
    for (const { search, limit = 500, ...filter } of filters) {
      if (limit <= 0 || !Number.isSafeInteger(limit) || emptyList(filter)) continue;
      const terms = search?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      if (search !== undefined && terms.length === 0) continue;
      const match = structuralFilter(filter);
      const examined = new Set<string>();
      let accepted = 0;
      // The local scan is bounded even when every candidate is corrupt or fails a search predicate.
      const max = 5000;
      let count = Math.min(max, terms.length ? Math.max(limit, 100) : limit);
      for (;;) {
        // Hold only ids across yields to exclude stale versions. Also avoid materializing thousands of
        // potentially 64 KiB events at once when expanding a broad local search.
        const rows = this.index.candidates({ ...filter, limit: count }, streaming || count > 500);
        for (const row of rows) {
          const id = typeof row === 'string' ? row : row?.id;
          if (!isHash(id) || examined.has(id)) continue;
          examined.add(id);
          const candidate = typeof row === 'string' ? this.index.current(id) : row;
          const parsed = candidate && searchable(candidate, terms) ? this.read(candidate) : undefined;
          if (!parsed || !match(parsed.event)) { yield; continue; }
          if (!emitted.has(id)) {
            emitted.add(id);
            this.track(parsed);
            yield structuredClone(parsed);
          }
          if (++accepted >= limit) break;
        }
        if (accepted >= limit || rows.length < count || count >= max) break;
        count = Math.min(max, count * 2);
      }
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.expiring.clear();
    this.verified.clear();
    this.changes.complete();
    this.index.close();
  }
}
