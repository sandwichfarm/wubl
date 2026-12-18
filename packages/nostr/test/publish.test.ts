import { afterEach, expect, it, vi } from 'vitest';
import { EMPTY, NEVER, Subject, firstValueFrom, lastValueFrom, of, throwError, toArray, type Observable } from 'rxjs';
import {
  NostrClient, browse, deletion, kinds, parseEvent, publicationSummary, reaction, relayList, relaySet, uploadPermit, zapRequest,
  type NostrSettings, type PublishResult, type RelayIO,
} from '../src/index.ts';
import { unsigned } from '../src/wire.ts';
import { alice, bob, fakeRelay, hub, inbox, remote } from './fixtures.ts';

const clients: NostrClient[] = [];
const client = (io: RelayIO, settings: Partial<NostrSettings> = {}) => {
  const x = new NostrClient({ owner: alice.pk, io, settings: { lookupRelays: [], relays: [hub], ...settings } });
  clients.push(x);
  return x;
};
const collect = <T>(source: Observable<T>) => lastValueFrom(source.pipe(toArray()));
afterEach(() => {
  for (const c of clients.splice(0)) c.close();
  vi.useRealTimers();
});

it('publishes the same signature to own write, tagged read, and WUBL relays as they become known', async () => {
  const music = 'wss://music.example/';
  const f = fakeRelay({ [hub]: [
    alice.sign(relayList(alice.pk, { write: [remote, hub], read: ['wss://wrong-a.example/'] })),
    bob.sign(relayList(bob.pk, { write: ['wss://wrong-b.example/'], read: [inbox] })),
    alice.sign(relaySet(alice.pk, [music, remote])),
  ] });
  const c = client(f.io);
  const event = alice.sign(reaction(alice.pk, bob.sample('break')));
  const cold = c.publish(event);
  expect(f.writes).toEqual([]);
  const result = await collect(cold);
  expect(f.writes.map(w => w.url)).toEqual([hub, remote, inbox, music]);
  expect(f.writes.every(w => parseEvent(w.event).event.id === event.id)).toBe(true);
  expect(publicationSummary(result)).toEqual({ outcome: 'complete', accepted: [hub, remote, inbox, music], retry: [] });
  expect(c.catalog.query([{ kinds: [7] }])).toHaveLength(1);
});

it('emits early acceptance, separates rejection, error and timeout, and retries only selected relays', async () => {
  vi.useFakeTimers();
  const blocked = 'wss://offline.example/';
  const f = fakeRelay(), c = client(f.io, { relays: [hub, remote, inbox, blocked], timeoutMs: 2000 });
  const original = f.io.publish;
  f.io.publish = url => url === hub ? NEVER : url === remote ? of({ ok: true }) :
    url === inbox ? of({ ok: false, message: 'blocked:' }) : throwError(() => new Error('unreachable'));
  const event = alice.sample('good');
  const results: PublishResult[] = [];
  const sub = c.publish(event, { cachedOnly: true }).subscribe(r => results.push(r));
  expect(results[0]).toMatchObject({ relay: remote, status: 'accepted' });
  expect(sub.closed).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(results.map(r => r.status)).toEqual(['accepted', 'rejected', 'failed', 'timeout']);
  const summary = publicationSummary(results);
  expect(summary.outcome).toBe('partial');
  f.io.publish = original;
  const retried = await collect(c.publish(event, { relays: summary.retry }));
  expect(publicationSummary([...results, ...retried])).toMatchObject({ outcome: 'complete', retry: [] });
  expect(() => publicationSummary([...results, { ...retried[0]!, id: 'other' }])).toThrow('one published event');
  expect(f.writes.map(w => w.url)).toEqual([inbox, blocked, hub]);
  expect(f.writes.every(w => w.event.sig === event.sig)).toBe(true);
});

it('does not insert rejected events and never accepts a malformed or absent OK', async () => {
  const f = fakeRelay(), c = client(f.io, { relays: [hub, remote, inbox] });
  f.io.publish = u => u === hub ? of({ ok: false }) : u === remote ? EMPTY : of({ ok: 'true' as unknown as boolean });
  const result = await collect(c.publish(alice.sample('no'), { cachedOnly: true }));
  expect(publicationSummary(result).outcome).toBe('failed');
  expect(c.catalog.query(browse().filters)).toEqual([]);
});

it('preserves both acknowledgements when the local disk is full', async () => {
  const f = fakeRelay(), c = client(f.io);
  vi.spyOn(c.catalog, 'ingest').mockImplementation(() => { throw Error('disk full'); });
  const result = await collect(c.publish(alice.sample('recorded'), { relays: [hub, remote] }));
  expect(result).toHaveLength(2);
  expect(result.every(r => r.status === 'accepted' && r.cacheFailed)).toBe(true);
});

it('rejects tampering, foreign authors, invalid relay destinations, AUTH and zap requests before any network call', async () => {
  const f = fakeRelay(), c = client(f.io);
  const item = alice.sample('for-review');
  await expect(firstValueFrom(c.publish({ ...item, content: 'changed' }))).rejects.toThrow('signature');
  await expect(firstValueFrom(c.publish(bob.sample('not-mine')))).rejects.toThrow('another');
  await expect(firstValueFrom(c.publish(item, { relays: ['file:///tmp/x'] }))).rejects.toThrow('destinations');
  const zap = alice.sign(zapRequest(alice.pk, item, { amountMsat: 1000, relays: [hub] }));
  const auth = alice.sign(unsigned(alice.pk, kinds.auth, [['relay', hub], ['challenge', 'ok']]));
  const permit = alice.sign(uploadPermit(alice.pk, ['a'.repeat(64)], Math.floor(Date.now() / 1000) + 600));
  for (const privateEvent of [zap, auth, permit]) await expect(firstValueFrom(c.publish(privateEvent))).rejects.toThrow('not published');
  expect(f.reads.length + f.writes.length).toBe(0);
});

it('publishes drafts only to the configured private relays and never issues public discovery for them', async () => {
  const f = fakeRelay(), c = client(f.io, { privateRelays: [inbox] });
  const clearDraft = alice.sign(unsigned(alice.pk, kinds.draft, [['d', 'opaque'], ['k', String(kinds.sample)]]));
  expect(await collect(c.publish(clearDraft))).toMatchObject([{ relay: inbox }]);
  await expect(firstValueFrom(c.publish(clearDraft, { relays: [hub] }))).rejects.toThrow('private');
  expect(f.reads).toEqual([]);
  expect(f.writes.map(w => w.url)).toEqual([inbox]);
  for (const scope of ['item', 'version'] as const) {
    const request = alice.sign(deletion(alice.pk, clearDraft, scope));
    expect(await collect(c.publish(request))).toMatchObject([{ relay: inbox }]);
    await expect(firstValueFrom(c.publish(request, { relays: [hub] }))).rejects.toThrow('private');
  }
  const like = alice.sign(reaction(alice.pk, clearDraft));
  await expect(firstValueFrom(c.publish(like, { relays: [hub] }))).rejects.toThrow('private');
  expect(f.reads).toEqual([]);
  expect(f.writes.every(w => w.url === inbox)).toBe(true);
});

it('allows a newly learned outbox to follow a bootstrap send with a one-relay concurrency limit', async () => {
  const f = fakeRelay({ [hub]: [alice.sign(relayList(alice.pk, { write: [remote], read: [] }))] });
  const c = client(f.io, { maxRelays: 1 });
  const results = await collect(c.publish(alice.sample('quiet')));
  expect(results.map(r => r.relay)).toEqual([hub, remote]);
});

it('honours abort before dispatch and disconnects pending subscriptions during publication', async () => {
  const stop = new AbortController();
  const pending = new Subject<{ ok: boolean }>();
  const f = fakeRelay(), c = client(f.io);
  const event = alice.sample('cancel');
  f.io.publish = () => pending;
  const cold = c.publish(event, { signal: stop.signal });
  const promise = collect(cold);
  expect(pending.observed).toBe(true);
  stop.abort();
  expect(pending.observed).toBe(false);
  expect(await promise).toEqual([]);
  expect(await collect(cold)).toEqual([]);
});

it('keeps NIP-45 per-relay estimates separate, including unsupported, malformed and stalled answers', async () => {
  const f = fakeRelay(), c = client(f.io, { relays: [hub, remote, inbox], timeoutMs: 30 });
  expect((await collect(c.count(browse()))).every(r => r.status === 'unsupported')).toBe(true);
  f.io.count = url => url === hub ? of({ count: 8 }) : url === remote ? of({ count: -1 }) : NEVER;
  const counts = await collect(c.count(browse()));
  expect(counts).toMatchObject([{ count: 8, approximate: false }, { status: 'failed' }, { status: 'timeout' }]);
  expect(await collect(c.count(browse(), AbortSignal.abort()))).toEqual([]);
});
