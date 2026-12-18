import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { matchFilters } from 'nostr-tools/filter';
import { from, of } from 'rxjs';
import { file, item, type Filter, type NostrEvent, type RelayIO, type UnsignedEvent } from '../src/index.ts';

export const now = Math.floor(Date.now() / 1000) - 100;
export function person() {
  const key = generateSecretKey();
  const pk = getPublicKey(key);
  const sign = (e: UnsignedEvent): NostrEvent => finalizeEvent(structuredClone(e), key);
  const sample = (d: string, createdAt = now, facets: string[] = []) => sign(item(pk, {
    type: 'sample', subtype: 'one-shot', title: 'Sample ' + d, d, facets,
    files: [file(d, { m: 'audio/wav', role: 'sample', path: d + '.wav' })],
  }, createdAt));
  return { pk, sign, sample };
}
export const alice = person(), bob = person(), carol = person(), dan = person();
export const hub = 'wss://hub.example/', remote = 'wss://remote.example/', inbox = 'wss://inbox.example/';

export function fakeRelay(store: Record<string, NostrEvent[]> = {}) {
  const reads: { url: string; filters: Filter[]; live: boolean }[] = [];
  const writes: { url: string; event: NostrEvent }[] = [];
  const io: RelayIO = {
    read(url, filters, live) {
      reads.push({ url, filters, live });
      return from((store[url] ?? []).filter(e => matchFilters(filters, e)));
    },
    publish(url, event) {
      writes.push({ url, event });
      return of({ ok: true });
    },
  };
  return { io, reads, writes, store };
}
