import {
  EMPTY, Observable, Subject, TimeoutError, catchError, defer, from, map, mergeMap, of, take, takeUntil,
  throwIfEmpty, timeout,
} from 'rxjs';
import { Catalog, newest } from './catalog.ts';
import { matchesContext, summarizeContext } from './context.ts';
import { cancelled, discover, type DiscoveryOptions, type FeedChange, type Row } from './discovery.ts';
import { applesauce, readRelay, type RelayIO } from './network.ts';
import { publish, type PublishOptions } from './publish.ts';
import { contextForMany, externalContext, validateFilters, type Query } from './queries.ts';
import { planReads, trustFor } from './routing.ts';
import type { Session } from './scan.ts';
import { RelayLiveness } from 'applesauce-relay';
import { migrationFeed, type MigrationOptions } from './migration-feed.ts';
import { Settings, validateSettings, type NostrSettings } from './settings.ts';
import { check, isHash, isUInt, verifyEnvelope, type Filter, type NostrEvent } from './wire.ts';
import { readUnlisted } from './files.ts';
import { relayPolicy } from './routing.ts';
import type { ParsedEvent } from './parse.ts';

export interface ClientOptions {
  owner?: string;
  settings?: Settings | Partial<NostrSettings>;
  catalog?: Catalog;
  io?: RelayIO;
}

export type CountResult =
  | { relay: string; status: 'count'; count: number; approximate: boolean }
  | { relay: string; status: 'unsupported' | 'timeout' | 'failed' };

export type ContextOptions = DiscoveryOptions & { hints?: string[] };
export interface ContextChange {
  key: string;
  summary: ReturnType<typeof summarizeContext>;
}

/** No sockets or signer calls at import or construction time. Each subscription captures one settings snapshot. */
export class NostrClient {
  readonly catalog: Catalog;
  readonly owner?: string;
  private readonly config: Settings | NostrSettings;
  private readonly io: RelayIO;
  private readonly liveness = new RelayLiveness();
  private readonly shutdown = new Subject<void>();
  private readonly ownsCatalog: boolean;
  private readonly ownsIO: boolean;
  private closed = false;

  constructor(options: ClientOptions = {}) {
    this.config = options.settings instanceof Settings ? options.settings : validateSettings(options.settings ?? {});
    this.owner = options.owner ?? (this.config instanceof Settings ? this.config.pubkey : undefined);
    check(!this.owner || isHash(this.owner), 'Invalid account');
    if (this.config instanceof Settings) check(this.config.pubkey === this.owner, 'Mismatched settings owner');
    this.ownsCatalog = !options.catalog;
    this.catalog = options.catalog ?? new Catalog();
    this.ownsIO = !options.io;
    this.io = options.io ?? applesauce();
  }

  get settings() { return this.config instanceof Settings ? this.config.current : this.config; }

  private run<T>(start: (session: Session) => Observable<T>): Observable<T> {
    return defer(() => {
      check(!this.closed, 'Client closed');
      return start({ io: this.io, catalog: this.catalog, owner: this.owner, settings: this.settings, liveness: this.liveness });
    }).pipe(takeUntil(this.shutdown));
  }

  /**
   * The newest version of an unlisted song, by the address in its link. It never enters the catalogue, so no feed,
   * search or profile can show it. Only the link's relays are asked; the reader's own are used when it names none.
   */
  async unlisted(at: { pubkey: string; identifier: string; relays?: string[] }, signal?: AbortSignal): Promise<NostrEvent | undefined> {
    check(!this.closed && isHash(at.pubkey) && /^[0-9a-f]{32}$/.test(at.identifier), 'Not an unlisted song');
    const usable = relayPolicy(this.settings), hinted = usable(at.relays ?? []).slice(0, 4);
    const filters = [{ kinds: [33572], authors: [at.pubkey], '#d': [at.identifier], limit: 1 }];
    const { events } = await this.readRaw(hinted.length ? hinted : usable(this.settings.relays), filters, signal,
      e => e.pubkey === at.pubkey && readUnlisted(e).d === at.identifier);
    return events.sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1))[0];
  }

  /**
   * One author's signed events of these kinds, straight from these relays (the reader's policy applies), newest first.
   * They are checked as events but never parsed as items or kept in the catalogue: for kinds wubl does not list, such
   * as notes and articles, shown as plain text. `answered` are the relays that sent all they had; `on`, by event id,
   * the relays that had it.
   */
  async authored(at: { pubkey: string; kinds: number[]; relays: string[]; limit?: number }, signal?: AbortSignal): Promise<{ events: NostrEvent[]; answered: string[]; on: Record<string, string[]> }> {
    check(!this.closed && isHash(at.pubkey) && at.kinds.length > 0 && at.kinds.every(isUInt), 'Invalid author read');
    const filters = at.kinds.map(kind => ({ kinds: [kind], authors: [at.pubkey], limit: at.limit ?? 1 }));
    const r = await this.readRaw(relayPolicy(this.settings)(at.relays), filters, signal, e => e.pubkey === at.pubkey && at.kinds.includes(e.kind));
    const seen = new Set<string>();
    const events = r.events.filter(e => !seen.has(e.id) && !!seen.add(e.id)).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1));
    return { events, answered: r.answered, on: r.on };
  }

  private async readRaw(urls: string[], filters: Filter[], signal: AbortSignal | undefined, keep: (e: NostrEvent) => boolean) {
    const events: NostrEvent[] = [], answered: string[] = [], on: Record<string, string[]> = {};
    await Promise.all(urls.map(url => new Promise<void>(done => {
      readRelay(this.io, { url, filters, signal }, Math.min(this.settings.timeoutMs, 15_000)).pipe(takeUntil(this.shutdown)).subscribe({
        next: raw => {
          if (raw === 'EOSE') return;
          try {
            const e = verifyEnvelope(raw);
            if (keep(e)) { events.push(e); (on[e.id] ??= []).push(url); }
          } catch { /* a relay may send anything: only a well-formed, signed match counts */ }
        },
        error: () => done(), complete: () => { if (!signal?.aborted) answered.push(url); done(); },
      });
    })));
    return { events, answered, on };
  }

  discover(query: Query, options: DiscoveryOptions = {}): Observable<FeedChange> {
    return this.run(session => discover(session, query, options));
  }

  migrations(options: MigrationOptions = {}) {
    return this.run(session => migrationFeed(session, options));
  }

  /** Recomputed per call so callers can capture one scoring function per batch. */
  trust() { return trustFor(this.catalog, this.owner, this.settings); }

  context(target: ParsedEvent | string, options: ContextOptions = {}) {
    return this.contexts(typeof target === 'string' ? target : [target], options).pipe(map(change => change.summary));
  }

  /** One shared metadata subscription. Only changed targets receive a new summary. */
  contexts(targets: readonly ParsedEvent[] | string, options: ContextOptions = {}) {
    return new Observable<ContextChange>(output => {
      if (options.signal?.aborted) { output.complete(); return; }
      const current = new Map<string, ParsedEvent>();
      if (typeof targets !== 'string') for (const target of targets) {
        const prior = current.get(target.key);
        if (!prior || newest(target.event, prior.event) < 0) current.set(target.key, target);
      }
      const items = Array.from(current.values());
      const query = typeof targets === 'string' ? externalContext(targets) : contextForMany(items, options.hints);
      const scores = new Map<string, number>();
      const groups = (typeof targets === 'string' ? [targets] : items).map(target => {
        const key = typeof target === 'string' ? target : target.key;
        const rows = new Map<string, Row>();
        const emit = () => output.next({ key,
          summary: summarizeContext(target, Array.from(rows.values(), r => r.entry), pk => scores.get(pk) ?? 0) });
        return { target, rows, emit };
      });
      for (const group of groups) {
        group.emit();
        if (output.closed) return;
      }
      return this.discover(query, options).subscribe({
        next(change) {
          if (change.type === 'relay') return;
          if (change.type !== 'remove') scores.set(change.row.entry.event.pubkey, change.row.trust);
          for (const { target, rows, emit } of groups) {
            if (change.type !== 'remove' && matchesContext(target, change.row.entry)) {
              rows.set(change.row.key, change.row);
              emit();
            } else if (rows.delete(change.type === 'remove' ? change.key : change.row.key)) emit();
          }
        },
        error: err => output.error(err),
        complete: () => output.complete(),
      });
    });
  }

  /** NIP-45 gives unverified per-relay estimates for the wire filters. Never add overlapping relay counts. */
  count(query: Query, signal?: AbortSignal): Observable<CountResult> {
    return this.run(({ catalog, owner, settings, io }) => {
      if (signal?.aborted) return EMPTY;
      validateFilters(query.filters);
      const { routes } = planReads(query, ['global'], settings, owner, fs => catalog.query(fs));
      return from(routes).pipe(mergeMap(([relay, filters]): Observable<CountResult> => {
        if (!io.count) return of({ relay, status: 'unsupported' });
        return defer(() => from(io.count!(relay, filters, settings.timeoutMs))).pipe(
          timeout({ first: settings.timeoutMs }), take(1), throwIfEmpty(),
          map((data): CountResult => {
            check(isUInt(data.count), 'Malformed COUNT');
            return { relay, status: 'count', count: data.count, approximate: !!data.approximate };
          }),
          catchError((e): Observable<CountResult> => of({ relay, status: e instanceof TimeoutError ? 'timeout' : 'failed' })),
        );
      }), takeUntil(cancelled(signal)));
    });
  }

  publish(signed: unknown, options: PublishOptions = {}) {
    return this.run(session => publish(session, signed, options));
  }

  /** Injected catalogues and relay adapters are caller-owned, so multiple clients can share them. */
  close() {
    if (this.closed) return;
    this.closed = true;
    this.shutdown.next();
    this.shutdown.complete();
    this.liveness.destroy();
    if (this.ownsIO) this.io.close?.();
    if (this.ownsCatalog) this.catalog.close();
  }
}
