import './no-network.ts';
import { follows, item, kinds, NostrClient, relayList, type Filter, type NostrEvent, type RelayIO, type UnsignedEvent } from '@wubl/nostr';
import { matchFilters } from 'nostr-tools/filter';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { Observable, of } from 'rxjs';

export const HUB = 'wss://hub.test/', OUT_A = 'wss://out-a.test/', OUT_B = 'wss://out-b.test/', OUT_C = 'wss://out-c.test/';
export const now = Math.floor(Date.now() / 1000) - 100;

export function person(name: string) {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const sign = (e: UnsignedEvent): NostrEvent => finalizeEvent(structuredClone(e), sk);
  return {
    name, pk, sign,
    profile: (createdAt = now, extra: Record<string, unknown> = {}) => sign({ pubkey: pk, kind: kinds.profile, created_at: createdAt, tags: [], content: JSON.stringify({ name, ...extra }) }),
    follows: (others: { pk: string }[], createdAt = now) => sign(follows(pk, others.map((o) => o.pk), createdAt)),
    writes: (relays: string[], createdAt = now) => sign(relayList(pk, { read: [], write: relays }, createdAt)),
    /** A module listing (33570) pointing at its NIP-5D manifest by address. */
    module: (d: string, title: string, createdAt = now, role: 'effect' | 'instrument' = 'effect') => sign(item(pk, {
      type: 'module', d, title, role, description: `${title} by ${name}`,
      implementations: [{ format: 'nip5d', ref: `${kinds.manifest}:${pk}:${d}` }],
    }, createdAt)),
    preset: (d: string, module: string, params: Record<string, number>, createdAt = now) => sign(item(pk, {
      type: 'preset', d: d.replace(/\s+/g, '-'), title: d, role: 'effect', params: 'c'.repeat(64),
      preset: { format: 'wubl.preset/1', module, params },
    }, createdAt)),
  };
}
export type Person = ReturnType<typeof person>;

/**
 * In-memory relays for discovery: a store per URL, every read recorded, live reads stay open and get later
 * `push`es. Never a socket.
 */
export function fakeRelays(store: Record<string, NostrEvent[]> = {}) {
  const reads: { url: string; filters: Filter[]; live: boolean }[] = [];
  const listeners = new Map<string, Set<(e: NostrEvent) => void>>();
  const io: RelayIO = {
    read(url, filters, live) {
      reads.push({ url, filters, live });
      return new Observable<unknown>((sub) => {
        for (const e of (store[url] ?? []).filter((e) => matchFilters(filters, e))) sub.next(e);
        sub.next('EOSE');
        if (!live) { sub.complete(); return; }
        const fn = (e: NostrEvent) => { if (matchFilters(filters, e)) sub.next(e); };
        const set = listeners.get(url) ?? new Set();
        set.add(fn);
        listeners.set(url, set);
        return () => set.delete(fn);
      });
    },
    publish: () => of({ ok: false, message: 'read-only fake' }),
  };
  const push = (url: string, e: NostrEvent) => {
    (store[url] ??= []).push(e);
    for (const fn of listeners.get(url) ?? []) fn(e);
  };
  /** Pubkeys named in `authors` of reads sent to `url`, and whether any read there had no authors filter. */
  const authorsAsked = (url: string) => {
    const rs = reads.filter((r) => r.url === url);
    return { authors: new Set(rs.flatMap((r) => r.filters.flatMap((f) => f.authors ?? []))), authorless: rs.some((r) => r.filters.some((f) => !f.authors)) };
  };
  return { io, reads, store, push, authorsAsked };
}

export function client(io: RelayIO, owner?: string) {
  return new NostrClient({ ...(owner ? { owner } : {}), settings: { lookupRelays: [], relays: [HUB] }, io });
}

/** Run until the predicate holds (real macrotasks). */
export async function until(ok: () => boolean, what = 'condition', tries = 500) {
  for (let i = 0; i < tries; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 1)); }
  throw new Error('Timed out waiting for ' + what);
}
