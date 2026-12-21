import { afterEach, describe, expect, it, vi } from 'vitest';
import { NEVER, Subject, concat, firstValueFrom, lastValueFrom, of, throwError, toArray, type Observable } from 'rxjs';
import {
  authorInfo, browse, Catalog, coordinate, crate, deletion, follows, kinds, NostrClient, parseEvent, reaction,
  relayList, relaySet, Settings, type ClientOptions, type FeedChange, type RelayIO,
} from '../src/index.ts';
import { planReads } from '../src/routing.ts';
import { alice, bob, carol, dan, fakeRelay, hub, inbox, now, remote } from './fixtures.ts';

const cleanups: (() => void)[] = [];
const client = (io: RelayIO, options: Omit<ClientOptions, 'io'> = {}) => {
  const x = new NostrClient({ settings: { lookupRelays: [], relays: [hub] }, ...options, io });
  cleanups.push(() => x.close());
  return x;
};
const collect = <T>(source: Observable<T>) => lastValueFrom(source.pipe(toArray()));
const arrivals = (events: FeedChange[]) => events.flatMap(c => c.type === 'insert' ? [c.row] : []);
const ids = (events: FeedChange[]) => arrivals(events).map(r => r.entry.event.id);

afterEach(() => {
  for (const close of cleanups.splice(0)) close();
  vi.useRealTimers();
});

describe('incremental discovery', () => {
  it('limits a flooding relay independently, and asks in full again next time', async () => {
    const late = bob.sample('late');
    const f = fakeRelay({ [hub]: [alice.sample('early'), late, late], [remote]: [bob.sample('elsewhere')] });
    const c = client(f.io, { settings: { relays: [hub, remote], maxEventsPerRequest: 1 } });
    const trace = await collect(c.discover(browse()));
    expect(arrivals(trace)).toHaveLength(2);
    expect(trace).toContainEqual(expect.objectContaining({ relay: hub, outcome: 'limited', received: 1 }));
    await collect(c.discover(browse()));
    expect(f.reads[2]?.filters[0]?.since).toBeUndefined();
    expect(f.reads[3]?.filters[0]?.since).toBeUndefined();
    expect(c.catalog.query([{ ids: [late.id] }])).toEqual([]);
  });

  it('renews the budget after history and over time without letting repeated EOSE bypass it', async () => {
    vi.useFakeTimers();
    const stream = new Subject<unknown>();
    const io = fakeRelay().io;
    io.read = () => stream;
    const c = client(io, { settings: { lookupRelays: [], relays: [hub], maxEventsPerRequest: 1 } });
    const trace: FeedChange[] = [];
    c.discover(browse(), { live: true }).subscribe(change => trace.push(change));
    stream.next(alice.sample('history'));
    stream.next('EOSE');
    stream.next(alice.sample('live'));
    await vi.advanceTimersByTimeAsync(60_000);
    stream.next(bob.sample('later'));
    stream.next('EOSE');
    stream.next(null);
    expect(arrivals(trace)).toHaveLength(3);
    expect(trace.at(-1)).toMatchObject({ outcome: 'limited' });
    expect(stream.observed).toBe(false);
  });

  it('keeps arrival order, updates in place, de-duplicates and contains invalid relay input', () => {
    const slow = new Subject<unknown>(), fast = new Subject<unknown>();
    const a = alice.sample('one'), a2 = alice.sample('one', now + 1), b = bob.sample('two', now + 9);
    const io = fakeRelay().io;
    io.read = url => url === hub ? slow : fast;
    const c = client(io, { settings: { relays: [hub, remote, remote] } });
    const trace: FeedChange[] = [];
    const subscription = c.discover(browse({ kinds: [33575] })).subscribe(change => trace.push(change));
    expect(fast.observed && slow.observed).toBe(true);
    fast.next(null);
    fast.next({ ...a, sig: '0'.repeat(128) });
    fast.next({ ...a, content: 'impersonation' });
    fast.next(alice.sign(follows(alice.pk, [bob.pk])));
    fast.next(a);
    expect(trace).toHaveLength(1);
    expect(c.catalog.query([{ kinds: [3] }])).toEqual([]);
    slow.next(b);
    slow.next(a);
    slow.next(a2);
    fast.next(a);
    fast.next({ ...a2, tags: [] });
    expect(trace.map(change => change.type)).toEqual(['insert', 'insert', 'update']);
    expect(ids(trace)).toEqual([a.id, b.id]);
    expect(trace[2]).toMatchObject({ row: { slot: 0, source: hub, entry: { event: { id: a2.id } } } });
    fast.next('EOSE');
    expect(trace.at(-1)).toMatchObject({ type: 'relay', rejected: 5, outcome: 'eose' });
    expect(subscription.closed).toBe(false);
    slow.complete();
    expect(subscription.closed).toBe(true);
  });

  it('enforces a total deadline even after traffic, and is complete when all relays are unavailable', async () => {
    vi.useFakeTimers();
    const io = fakeRelay().io;
    const stalled = new Subject<unknown>();
    io.read = url => url === hub ? stalled : throwError(() => new Error('offline'));
    const c = client(io, { settings: { relays: [hub, remote], timeoutMs: 60000 } });
    const pending = collect(c.discover(browse()));
    await vi.advanceTimersByTimeAsync(59000);
    stalled.next('bad');
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toMatchObject([{ outcome: 'failed' }, { outcome: 'timeout', rejected: 1 }]);
    expect(stalled.observed).toBe(false);
    io.read = () => { throw new Error('WebSocket unavailable'); };
    expect(await collect(c.discover(browse()))).toMatchObject([{ outcome: 'failed' }, { outcome: 'failed' }]);
  });

  it('continues a live feed past EOSE, removes deleted rows, disconnects on cancellation', async () => {
    vi.useFakeTimers();
    const other = new Subject<unknown>();
    const io = fakeRelay().io;
    io.read = () => other;
    const c = client(io);
    const abort = new AbortController();
    const trace: FeedChange[] = [];
    const sub = c.discover(browse(), { live: true, signal: abort.signal }).subscribe(v => trace.push(v));
    const a = alice.sample('gone');
    other.next('EOSE');
    await vi.advanceTimersByTimeAsync(90000);
    other.next(a);
    c.catalog.ingest(alice.sign(deletion(alice.pk, a)));
    other.next(a);
    expect(trace.map(v => v.type)).toEqual(['relay', 'insert', 'remove']);
    abort.abort();
    expect(other.observed || !sub.closed).toBe(false);
    expect(await collect(c.discover(browse(), { signal: abort.signal }))).toEqual([]);
  });

  it('reports cached results synchronously, bounds growth, and removes replacements outside the query', async () => {
    const events = new Subject<unknown>(), io = fakeRelay().io;
    io.read = () => events;
    const c = client(io);
    const a = alice.sample('kick', now, ['cat:kick']);
    c.catalog.ingest(a);
    const trace: FeedChange[] = [];
    const sub = c.discover(browse({ facets: ['cat:kick'] }), { capacity: 1 }).subscribe(v => trace.push(v));
    expect(trace).toMatchObject([{ type: 'insert', row: { source: 'cache' } }]);
    events.next(bob.sample('also-kick', now, ['cat:kick']));
    expect(trace).toHaveLength(1);
    c.catalog.ingest(alice.sample('kick', now + 1, ['cat:snare']));
    expect(trace.at(-1)).toMatchObject({ type: 'remove', slot: 0 });
    c.close();
    expect(sub.closed && !events.observed).toBe(true);
    await expect(firstValueFrom(c.discover(browse()))).rejects.toThrow('closed');
  });

  it('always asks for the whole page: an earlier answer says nothing about what a relay has received since', async () => {
    const f = fakeRelay(), c = client(f.io, { settings: { lookupRelays: [], relays: [hub, remote] } });
    const read = f.io.read;
    f.io.read = (...args) => args[0] === remote ? throwError(() => Error('lost')) : read(...args);
    await collect(c.discover(browse()));
    f.io.read = read;
    await collect(c.discover(browse()));
    expect(f.reads.filter(r => r.url === hub)).toHaveLength(2);
    expect(f.reads.some(r => r.url === remote)).toBe(true);
    expect(f.reads.every(r => r.filters.every(q => q.since === undefined))).toBe(true);
  });

  it('can read an offline snapshot without unconditionally following cached outboxes or explicit hints', async () => {
    const f = fakeRelay(), c = client(f.io, { owner: alice.pk });
    const sample = bob.sample('kick');
    c.catalog.ingest(sample);
    c.catalog.ingest(alice.sign(follows(alice.pk, [bob.pk])));
    c.catalog.ingest(bob.sign(relayList(bob.pk, { read: [], write: [remote] })));
    const query = { ...browse({ authors: [bob.pk, carol.pk] }), hints: [inbox] };
    const changes = await collect(c.discover(query, { offline: true, sources: ['following'] }));
    expect(changes).toMatchObject([{ type: 'insert', row: { trust: 0.8, source: 'cache' } }]);
    expect(f.reads).toEqual([]);
  });

  it('handles a cold cache, explicit offline mode and lifecycle without closing injected resources', async () => {
    const catalog = new Catalog();
    const a = alice.sample('first');
    catalog.ingest(a);
    const { io, reads } = fakeRelay();
    const c = client(io, { settings: { lookupRelays: [], relays: [] }, catalog });
    expect(ids(await collect(c.discover(browse())))).toEqual([a.id]);
    expect(reads).toEqual([]);
    c.close();
    expect(catalog.query([{ ids: [a.id] }])).toHaveLength(1);
    catalog.close();
  });
});

describe('outbox and curation', () => {
  it('finds contacts held only on the owner’s outbox with a single bootstrap slot', async () => {
    const sample = bob.sample('solo');
    const f = fakeRelay({ [hub]: [alice.sign(relayList(alice.pk, { read: [], write: [remote] })), sample],
      [remote]: [alice.sign(follows(alice.pk, [bob.pk]))] });
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxRelays: 1 } });
    expect(ids(await collect(c.discover(browse(), { sources: ['following'] })))).toEqual([sample.id]);
  });

  it('reads an account\u2019s Blossom list (10063) held only on its write relay, and reports which relays answered', async () => {
    const servers = alice.sign({ kind: kinds.servers, pubkey: alice.pk, created_at: now, content: '', tags: [['server', 'https://blossom.example']] });
    const f = fakeRelay({ [hub]: [alice.sign(relayList(alice.pk, { read: [], write: [remote] }))], [remote]: [servers] });
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub] } });
    const trace = await collect(c.discover(authorInfo([alice.pk])));
    expect(ids(trace)).toContain(servers.id);
    const answered = trace.flatMap(x => x.type === 'relay' && x.phase === 'results' && x.outcome === 'eose' ? [x.relay] : []);
    expect(answered).toEqual(expect.arrayContaining([hub, remote]));
  });

  it('lets a verified outbox replace bootstrap when limited to one relay', async () => {
    const item = bob.sample('sparse');
    const f = fakeRelay({ [hub]: [bob.sign(relayList(bob.pk, { read: [], write: [remote] }))], [remote]: [item] });
    const c = client(f.io, { settings: { lookupRelays: [], relays: [hub], maxRelays: 1 } });
    expect(ids(await collect(c.discover(browse({ authors: [bob.pk] }))))).toEqual([item.id]);
  });

  it('releases live catch-up slots at EOSE even when subscriptions never complete', () => {
    let started = 0;
    const io = fakeRelay().io;
    io.read = (_, filters) => { started += filters.length; return concat(of('EOSE'), NEVER); };
    const c = client(io, { settings: { lookupRelays: [], relays: [hub], maxRelays: 1 } });
    const filters = Array.from({ length: 41 }, (_, i) => ({ kinds: [33575], '#d': [String(i)] }));
    const sub = c.discover({ filters }, { live: true }).subscribe();
    expect(started).toBe(41);
    sub.unsubscribe();
  });

  it('applies local text search to individually curated members', async () => {
    const kick = bob.sample('kick');
    const list = alice.sign(crate(alice.pk, 'chosen', 'Chosen', [coordinate(kick)]));
    const c = client(fakeRelay().io, { settings: { lookupRelays: [], relays: [], crates: [coordinate(list)] } });
    c.catalog.ingest(kick);
    c.catalog.ingest(list);
    expect(ids(await collect(c.discover(browse({ text: 'snare' }), { sources: ['curated'] })))).toEqual([]);
    expect(ids(await collect(c.discover(browse({ text: 'kick' }), { sources: ['curated'] })))).toEqual([kick.id]);
  });

  it('discovers a second-hop author via NIP-02 and only uses the correct write relays', async () => {
    const direct = bob.sample('kick'), second = carol.sample('clap'), stranger = dan.sample('not-followed');
    const f = fakeRelay({
      [hub]: [
        alice.sign(follows(alice.pk, [bob.pk, bob.pk])), bob.sign(follows(bob.pk, [carol.pk, alice.pk])),
        carol.sign(follows(carol.pk, [dan.pk])), carol.sign(relayList(carol.pk, { read: [inbox], write: [remote] })),
        direct, stranger,
      ],
      [remote]: [second, stranger],
    });
    const c = client(f.io, { owner: alice.pk });
    const oneHop = await collect(c.discover(browse(), { sources: ['following'] }));
    expect(ids(oneHop)).toEqual([direct.id]);
    const network = await collect(c.discover(browse(), { sources: ['network'] }));
    expect(ids(network)).toEqual([direct.id, second.id]);
    expect(arrivals(network).map(r => r.trust)).toEqual([0.8, 0.2]);
    expect(f.reads.some(q => q.url === inbox)).toBe(false);
    expect(f.reads.find(q => q.url === remote)?.filters[0]?.authors).toEqual([carol.pk]);
    expect(c.trust()(carol.pk)).toEqual(0.2);
  });

  describe('GLOBAL combined with the follow graph', () => {
    const outbox = 'wss://b.example/';
    const graph = () => {
      const second = carol.sample('outbox-only'), open = dan.sample('on-hub');
      const directory = [
        alice.sign(follows(alice.pk, [bob.pk])), bob.sign(follows(bob.pk, [carol.pk])),
        carol.sign(relayList(carol.pk, { read: [], write: [outbox] })),
        // A followed author whose outbox is a bootstrap relay adds no narrower duplicate there.
        bob.sign(relayList(bob.pk, { read: [], write: [hub] })),
      ];
      return { second, open, directory };
    };

    it('routes second-hop authors to their own write relays as well as the bootstrap relays', () => {
      const { directory } = graph();
      const c = client(fakeRelay().io, { owner: alice.pk });
      for (const e of directory) c.catalog.ingest(e);
      const plan = planReads(browse(), ['global', 'network'], c.settings, alice.pk, fs => c.catalog.query(fs));
      expect(plan.routes.get(hub)).toEqual(browse().filters);
      const scoped = plan.routes.get(outbox) ?? [];
      expect(scoped.length).toBeGreaterThan(0);
      expect(scoped.every(f => f.authors?.length === 1 && f.authors[0] === carol.pk)).toBe(true);
      expect(plan.filters).toEqual(browse().filters);
      // GLOBAL alone keeps reading only the bootstrap relays.
      expect([...planReads(browse(), ['global'], c.settings, alice.pk, fs => c.catalog.query(fs)).routes.keys()]).toEqual([hub]);
    });

    it('shows a second-hop item served only by that author’s outbox', async () => {
      const { second, open, directory } = graph();
      const f = fakeRelay({ [hub]: [...directory, open], [outbox]: [second] });
      const c = client(f.io, { owner: alice.pk });
      const rows = arrivals(await collect(c.discover(browse(), { sources: ['global', 'network'] })));
      expect(rows.map(r => r.entry.event.id).sort()).toEqual([second.id, open.id].sort());
      expect(rows.find(r => r.entry.event.id === second.id)?.source).toBe(outbox);
      expect(f.reads.filter(q => q.url === outbox).flatMap(q => q.filters).every(fl => fl.authors?.includes(carol.pk))).toBe(true);
    });
  });

  it('finds remote-only contacts and media without waiting for a stalled bootstrap', async () => {
    const item = bob.sample('outbox');
    const f = fakeRelay({
      [hub]: [alice.sign(relayList(alice.pk, { read: [], write: [inbox] })),
        bob.sign(relayList(bob.pk, { read: [], write: [remote] }))],
      [inbox]: [alice.sign(follows(alice.pk, [bob.pk]))],
      [remote]: [item],
    });
    const c = client(f.io, { owner: alice.pk });
    const events = await collect(c.discover(browse(), { sources: ['following'] }));
    expect(ids(events)).toEqual([item.id]);
  });

  it('combines explicit authors, curated crates and selected crate memberships without broadening to strangers', async () => {
    const manual = bob.sample('manual'), member = carol.sample('c'), version = dan.sample('d'), hidden = dan.sample('hidden');
    const picked = alice.sign(crate(alice.pk, 'chosen', 'Chosen', [coordinate(member)]));
    const other = alice.sign(crate(alice.pk, 'unrelated', 'Unrelated', [coordinate(hidden)]));
    const featured = bob.sign(crate(bob.pk, 'week', 'Week', [version.id]));
    const f = fakeRelay({ [hub]: [picked, other, featured, hidden, member, version, manual] });
    const c = client(f.io, { settings: { lookupRelays: [], relays: [hub], crates: [coordinate(picked)], authors: [bob.pk], curators: [bob.pk] } });
    const results = await collect(c.discover(browse(), { sources: ['curated'] }));
    expect(new Set(ids(results))).toEqual(new Set([member.id, version.id, manual.id]));
    expect(c.trust()(bob.pk)).toBe(0.9);
    expect(ids(await collect(c.discover(browse({ facets: ['cat:perc'] }), { sources: ['curated'] })))).toEqual([]);
  });

  it('picks up a revised contact list in the same scan, retracting a revoked source', async () => {
    const visible = bob.sample('old'), replacement = carol.sample('new');
    const f = fakeRelay({ [hub]: [visible, replacement, alice.sign(follows(alice.pk, [carol.pk], now + 1))] });
    const c = client(f.io, { owner: alice.pk });
    c.catalog.ingest(alice.sign(follows(alice.pk, [bob.pk], now)));
    const data = (await collect(c.discover(browse(), { sources: ['following'] }))).filter(v => v.type !== 'relay');
    expect(data.map(v => v.type)).toEqual(['insert', 'remove', 'insert']);
    expect(ids(data)).toEqual([visible.id, replacement.id]);
  });

  it('keeps arbitrary LAN hints opt-in, respects block lists, normalizes duplicates and accepts explicit ws', async () => {
    const local = 'ws://127.0.0.1:7777/', blocked = 'wss://bad.example/', bad = 'javascript:foo';
    const settings = new Settings(alice.pk);
    settings.update({ lookupRelays: [], relays: [hub, local, hub.slice(0, -1)], blockedRelays: [blocked] });
    const f = fakeRelay(), c = client(f.io, { settings });
    const q = { ...browse(), hints: ['ws://10.0.0.2', local, blocked, bad, 'wss://user:pass@bad.example'] };
    await collect(c.discover(q));
    expect(new Set(f.reads.map(r => r.url))).toEqual(new Set([hub, local]));
    settings.update({ allowPrivateHints: true });
    await collect(c.discover(q));
    expect(f.reads.some(r => r.url === 'ws://10.0.0.2/')).toBe(true);
    expect(() => new NostrClient({ settings, owner: bob.pk })).toThrow();
  });

  it('learns search relays and the WUBL relay set without leaking search text to bootstrap relays', async () => {
    const a = bob.sample('felt'), b = carol.sample('keys');
    const f = fakeRelay({ [hub]: [alice.sign(relaySet(alice.pk, [remote], 'search')), alice.sign(relaySet(alice.pk, [inbox]))],
      [remote]: [a], [inbox]: [b] });
    const c = client(f.io, { owner: alice.pk });
    expect(ids(await collect(c.discover(browse({ text: 'felt' }))))).toEqual([a.id]);
    expect(f.reads.filter(r => r.url !== remote).every(r => r.filters.every(f => !f.search))).toBe(true);
    expect(new Set(ids(await collect(c.discover(browse()))))).toEqual(new Set([a.id, b.id]));
  });

  it('routes interactions to read relays and supplies an aggregate without waiting for other relays', async () => {
    const a = bob.sample('groove');
    const f = fakeRelay({
      [hub]: [bob.sign(relayList(bob.pk, { read: [inbox], write: [remote] }))],
      [inbox]: [carol.sign(reaction(carol.pk, a))],
    });
    const c = client(f.io);
    const summary = await lastValueFrom(c.context(parseEvent(a)));
    expect(summary.reactionCounts.get('+')).toEqual(1);
    expect(f.reads.some(r => r.url === remote && r.filters.some(q => q['#a']))).toBe(false);
    expect((await lastValueFrom(c.context('wubl:device:poly'))).comments).toEqual([]);
  });

  it('batches a page of social metadata and only patches the affected item, including replaced curation', async () => {
    const a = parseEvent(alice.sample('first')), b = parseEvent(bob.sample('second'));
    const f = fakeRelay({ [hub]: [
      carol.sign(reaction(carol.pk, b.event)),
      carol.sign(crate(carol.pk, 'top', 'Top', [a.key], now)),
      carol.sign(crate(carol.pk, 'top', 'Top', [b.key], now + 1)),
    ] });
    const c = client(f.io);
    const stale = parseEvent(alice.sample('first', now - 1));
    const patches = await collect(c.contexts([a, b, stale]));
    expect(patches.map(p => [p.key, p.summary.reactions.length, p.summary.curation.length])).toEqual([
      [a.key, 0, 0], [b.key, 0, 0], [b.key, 1, 0], [a.key, 0, 1], [a.key, 0, 0], [b.key, 1, 1],
    ]);
    const reads = f.reads.filter(r => r.filters.some(filter => filter['#e']));
    expect(reads).toHaveLength(1);
    expect(reads[0]?.filters[0]?.['#e']).toEqual([a.event.id, b.event.id]);
    expect(await collect(c.contexts([], { signal: AbortSignal.abort() }))).toEqual([]);
    await firstValueFrom(c.context(a));
    expect(f.reads.filter(r => r.filters.some(filter => filter['#e']))).toHaveLength(1);
  });

  it('removes expired or deleted social details from an active summary', () => {
    const item = parseEvent(bob.sample('pulse'));
    const like = alice.sign(reaction(alice.pk, item.event));
    const f = fakeRelay(), c = client(f.io);
    const stream = new Subject<unknown>();
    f.io.read = (_, filters) => filters.some(f => f['#e']) ? stream : of('EOSE');
    const counts: number[] = [];
    const sub = c.context(item, { live: true }).subscribe(summary => counts.push(summary.reactions.length));
    stream.next(like);
    c.catalog.ingest(alice.sign(deletion(alice.pk, like)));
    expect(counts).toEqual([0, 1, 0]);
    sub.unsubscribe();
  });

  it('never sends private reads outside the owner’s private relays or expands an empty source into public browsing', async () => {
    const f = fakeRelay();
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], privateRelays: [inbox] } });
    await collect(c.discover({ filters: [{ kinds: [kinds.preferences], authors: [alice.pk] }], hints: [remote] }));
    expect(f.reads.map(r => r.url)).toEqual([inbox]);
    const draft = alice.sign({ kind: kinds.draft, pubkey: alice.pk, content: '', tags: [['d', 'draft'], ['k', '33575']], created_at: now });
    c.catalog.ingest(draft);
    expect(ids(await collect(c.discover({ filters: [{ ids: [draft.id] }] })))).toEqual([]);
    await expect(collect(c.discover({ filters: [{ '#a': [coordinate(draft)] }] }))).rejects.toThrow('owner');
    await expect(collect(c.discover({ filters: [{ kinds: [kinds.draft], authors: [bob.pk] }] }))).rejects.toThrow();
    expect(ids(await collect(c.discover(browse(), { sources: [] })))).toEqual([]);
    expect(f.reads.some(r => r.filters.some(f => f.kinds?.includes(kinds.sample)))).toBe(false);
  });
});

describe('your own relays in GLOBAL', () => {
  it('keeps reading your own write relays when your follow graph fills maxAuthors', () => {
    const mine = 'wss://mine.example/';
    const c = client(fakeRelay().io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxAuthors: 1 } });
    for (const e of [alice.sign(follows(alice.pk, [bob.pk, carol.pk])), alice.sign(relayList(alice.pk, { read: [], write: [mine] }))])
      c.catalog.ingest(e);
    const plan = planReads(browse(), ['global', 'network'], c.settings, alice.pk, fs => c.catalog.query(fs));
    expect(plan.people.length).toBe(1);
    expect(plan.routes.get(mine)).toEqual(browse().filters);
  });
});
