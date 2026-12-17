import { Observable } from 'rxjs';
import { newest } from './catalog.ts';
import { discover } from './discovery.ts';
import type { PendingMigration } from './migration.ts';
import { browse } from './queries.ts';
import type { RelayProgress, Session } from './scan.ts';
import { check, isUInt, itemKinds, kinds, type NostrEvent } from './wire.ts';

export interface MigrationOptions {
  since?: number;
  until?: number;
  limit?: number;
  signal?: AbortSignal;
}

export type MigrationChangeEvent =
  | { type: 'review'; plan: PendingMigration; currentId: (coordinate: string) => string | undefined }
  | { type: 'remove'; coordinate: string }
  | RelayProgress;

/** Opt-in scan of the owner's items. Never put a legacy event in the current catalogue or invoke the signer. */
export function migrationFeed(session: Session, options: MigrationOptions) {
  return new Observable<MigrationChangeEvent>(output => {
    const { owner, catalog } = session;
    const { since, until, limit = 200, signal } = options;
    check(owner, 'Migration scan requires an owner');
    check(isUInt(limit) && limit > 0 && limit <= 5000, 'Invalid migration limit');
    const query = browse({ kinds: itemKinds.filter(k => k !== kinds.manifest), authors: [owner],
      topics: ['wubl'], since, until, limit });
    const pending = new Map<string, NostrEvent>();
    const currentId = (coordinate: string) => {
      const event = pending.get(coordinate);
      return event && !catalog.superseded(event) ? event.id : undefined;
    };
    const invalidate = (coordinate: string) => {
      if (pending.has(coordinate) && !currentId(coordinate)) {
        pending.delete(coordinate);
        output.next({ type: 'remove', coordinate });
      }
    };
    const legacy = (plan: PendingMigration) => {
      const { coordinate, original } = plan;
      const prior = pending.get(coordinate);
      if (prior ? newest(prior, original) <= 0 : pending.size >= limit) return;
      if (catalog.superseded(original)) return;
      pending.set(coordinate, original);
      output.next({ type: 'review', plan, currentId });
    };
    output.add(catalog.changes$.subscribe(change => {
      if (change.type !== 'put' || change.entry.event.pubkey !== owner) return;
      if (change.entry.event.kind === kinds.deletion) {
        for (const key of pending.keys()) invalidate(key);
      } else invalidate(change.entry.key);
    }));
    return discover({ ...session, legacy }, query, { signal, capacity: limit, refresh: true }).subscribe({
      next(change) { if (change.type === 'relay') output.next(change); },
      error: error => output.error(error),
      complete: () => output.complete(),
    });
  });
}
