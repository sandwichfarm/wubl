import { afterEach, describe, expect, it, vi } from 'vitest';
import { NEVER, Observable, concat, delay, finalize, from, lastValueFrom, of, throwError, toArray } from 'rxjs';
import { matchFilters } from 'nostr-tools/filter';
import { browse, follows, kinds, NostrClient, relayList, type Coverage, type FeedChange, type Filter, type NostrEvent, type RelayIO } from '../src/index.ts';
import { alice, bob, carol, dan, fakeRelay, hub, now, person, remote } from './fixtures.ts';

const open: NostrClient[] = [];
const client = (io: RelayIO, options: ConstructorParameters<typeof NostrClient>[0] = {}) => {
  const c = new NostrClient({ settings: { lookupRelays: [], relays: [hub] }, ...options, io });
  open.push(c);
  return c;
};
const collect = <T>(s: Observable<T>) => lastValueFrom(s.pipe(toArray()));
const ids = (t: FeedChange[]) => t.flatMap(c => c.type === 'insert' ? [c.row.entry.event.id] : []);
afterEach(() => { vi.useRealTimers(); for (const c of open.splice(0)) c.close(); });

/** Newest first, with each filter's own limit, as NIP-01 relays answer. */
function limited(store: Record<string, NostrEvent[]>) {
  const f = fakeRelay(store);
  f.io.read = (url, filters, live) => {
    f.reads.push({ url, filters, live });
    const hit = new Set(filters.flatMap((q: Filter) => (store[url] ?? []).filter(e => matchFilters([q], e))
      .sort((a, b) => b.created_at - a.created_at).slice(0, q.limit ?? 500)));
    return live ? concat(from([...hit, 'EOSE']), NEVER) : from([...hit, 'EOSE']);
  };
  return f;
}

describe('synthetic discovery world', () => {
  it('asks the bootstrap relays about a followed author with no relay list when outboxes fill every slot', async () => {
    const item = carol.sample('no-list');
    const f = limited({ [hub]: [alice.sign(follows(alice.pk, [bob.pk, carol.pk])), item,
      bob.sign(relayList(bob.pk, { read: [], write: [remote, 'wss://two.example'] }))] });
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxRelays: 2 } });
    expect(ids(await collect(c.discover(browse(), { sources: ['following'] })))).toEqual([item.id]);
  });
  it('reaches every author when their outboxes need more relays than one selection holds', async () => {
    const people = Array.from({ length: 9 }, person);
    const items = people.map((p, i) => p.sample('s' + i));
    const store: Record<string, NostrEvent[]> = { [hub]: [alice.sign(follows(alice.pk, people.map(p => p.pk))),
      ...people.map((p, i) => p.sign(relayList(p.pk, { read: [], write: [`wss://r${i}.example/`] })))] };
    people.forEach((_, i) => { store[`wss://r${i}.example/`] = [items[i]!]; });
    const c = client(limited(store).io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxRelays: 3 } });
    expect(ids(await collect(c.discover(browse(), { sources: ['following'] }))).length).toBe(9);
  });
  it('finds an event that reaches the relay late, after an empty read', async () => {
    const store: Record<string, NostrEvent[]> = { [hub]: [] };
    const c = client(limited(store).io);
    await collect(c.discover(browse()));
    const late = bob.sample('late', now - 300);
    store[hub]!.push(late);
    expect(ids(await collect(c.discover(browse())))).toEqual([late.id]);
  });
  it('GLOBAL finds the owner’s own publish from their write relay with an empty catalogue', async () => {
    const mine = alice.sample('mine');
    const f = limited({ [hub]: [alice.sign(relayList(alice.pk, { read: [], write: [remote] }))], [remote]: [mine] });
    const c = client(f.io, { owner: alice.pk });
    expect(ids(await collect(c.discover(browse())))).toEqual([mine.id]);
  });
  it('GLOBAL finds a wubl item behind a flood of other apps’ manifests', async () => {
    const item = bob.sample('old', now - 5000);
    const flood = Array.from({ length: 120 }, (_, i) => carol.sign({ pubkey: carol.pk, kind: kinds.manifest, created_at: now - i,
      content: '', tags: [['d', 'other-' + i], ['title', 'Other'], ['t', 'game']] }));
    const c = client(limited({ [hub]: [...flood, item] }).io);
    expect(ids(await collect(c.discover(browse({ kinds: [kinds.sample, kinds.manifest] }))))).toContain(item.id);
  });
  it('replaces a dead outbox with the author’s other write relay', async () => {
    const item = bob.sample('second-home'), dead = 'wss://dead.example/';
    const f = limited({ [hub]: [alice.sign(follows(alice.pk, [bob.pk])), bob.sign(relayList(bob.pk, { read: [], write: [dead, remote] }))], [remote]: [item] });
    const read = f.io.read;
    f.io.read = (...a) => a[0] === dead ? throwError(() => new Error('refused')) : read(...a);
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxRelays: 1 } });
    expect(ids(await collect(c.discover(browse(), { sources: ['following'] })))).toEqual([item.id]);
  });

  it('reads people without a relay list on the bootstrap relays even when cached outboxes would fill every slot', async () => {
    const item = carol.sample('warm');
    const f = limited({ [hub]: [item] });
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxRelays: 2 } });
    for (const e of [alice.sign(follows(alice.pk, [bob.pk, carol.pk])), bob.sign(relayList(bob.pk, { read: [], write: [remote, 'wss://two.example'] }))]) c.catalog.ingest(e);
    expect(ids(await collect(c.discover(browse(), { sources: ['following'] })))).toEqual([item.id]);
  });

  it('shows a publish from the cache first, then from the relay it went to in a new session', async () => {
    const list = alice.sign(relayList(alice.pk, { read: [], write: [remote] })), mine = alice.sample('published');
    const f = limited({ [hub]: [list], [remote]: [] });
    f.io.publish = (url, event) => { f.writes.push({ url, event }); (f.store[url] ??= []).push(event); return of({ ok: true }); };
    const first = client(f.io, { owner: alice.pk });
    await collect(first.publish(mine, { relays: [remote] }));
    const source = async (c: NostrClient) => (await collect(c.discover(browse()))).flatMap(x => x.type === 'insert' ? [x.row.source] : []);
    expect(await source(first)).toEqual(['cache']);
    for (let i = 0; i < 3; i++) expect(await source(client(f.io, { owner: alice.pk }))).toEqual([remote]);
  });

  it('finds relay lists and follows that only a lookup relay has, and asks it for nothing else', async () => {
    const lookup = 'wss://lookup.example/', item = bob.sample('indexed');
    const f = limited({ [lookup]: [alice.sign(follows(alice.pk, [bob.pk])), bob.sign(relayList(bob.pk, { read: [], write: [remote] }))], [remote]: [item] });
    const c = client(f.io, { owner: alice.pk, settings: { relays: [hub], lookupRelays: [lookup] } });
    expect(ids(await collect(c.discover(browse(), { sources: ['following'] })))).toEqual([item.id]);
    const kindsAsked = new Set(f.reads.filter(r => r.url === lookup).flatMap(r => r.filters.flatMap(q => q.kinds)));
    expect([...kindsAsked].every(k => [0, 3, 10002].includes(k!))).toBe(true);
  });

  /** n people with one write relay each, no two the same. */
  const spread = (n: number) => {
    const people = Array.from({ length: n }, person), store: Record<string, NostrEvent[]> = {};
    store[hub] = [alice.sign(follows(alice.pk, people.map(p => p.pk))),
      ...people.map((p, i) => p.sign(relayList(p.pk, { read: [], write: [`wss://r${i}.example/`] })))];
    people.forEach((p, i) => { store[`wss://r${i}.example/`] = [p.sample('s' + i)]; });
    return { people, store };
  };
  /** Counts requests open at once, per relay. */
  const metered = (io: RelayIO) => {
    const open = new Map<string, number>(), m = { peak: 0 };
    const read = io.read;
    io.read = (url, filters, live, t) => new Observable(o => {
      const items = filters.some(q => q.kinds?.includes(kinds.sample));
      if (items) { open.set(url, (open.get(url) ?? 0) + 1); m.peak = Math.max(m.peak, open.size); }
      return read(url, filters, live, t).pipe(finalize(() => { if (!items) return; const n = open.get(url)! - 1; if (n) open.set(url, n); else open.delete(url); })).subscribe(o);
    });
    return m;
  };

  it('a live feed cycles through every group within its connection limit, and goes round again', async () => {
    vi.useFakeTimers();
    const { people, store } = spread(12), f = limited(store), m = metered(f.io);
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxRelays: 4 } });
    const seen: FeedChange[] = [], states: Coverage[] = [];
    const sub = c.discover(browse(), { sources: ['following'], live: true, cycleMs: 5000, coverage: s => states.push(s) }).subscribe(x => seen.push(x));
    await vi.advanceTimersByTimeAsync(2000);
    expect(new Set(ids(seen)).size).toBe(12);
    expect(states.at(-1)).toMatchObject({ people: 12, reached: 12, done: true });
    expect(states.some(s => !s.done && s.reached < 12)).toBe(true);
    expect(m.peak).toBeLessThanOrEqual(4);
    const late = people.map((p, i) => ({ url: `wss://r${i}.example/`, event: p.sample('late' + i) }));
    for (const { url, event } of late) store[url]!.push(event);
    await vi.advanceTimersByTimeAsync(6000);
    // Everyone away from the held relays was visited again. The fake does not push to held ones.
    expect(late.filter(l => ids(seen).includes(l.event.id)).length).toBeGreaterThanOrEqual(12 - 4);
    expect(m.peak).toBeLessThanOrEqual(4);
    sub.unsubscribe();
  });

  it('gives a silent relay’s slot away after ten seconds and uses the author’s other relay', async () => {
    vi.useFakeTimers();
    const item = bob.sample('patient'), silent = 'wss://silent.example/';
    const f = limited({ [hub]: [alice.sign(follows(alice.pk, [bob.pk])), bob.sign(relayList(bob.pk, { read: [], write: [silent, remote] }))], [remote]: [item] });
    const read = f.io.read;
    f.io.read = (...a) => a[0] === silent ? NEVER : read(...a);
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxRelays: 1 } });
    const seen: FeedChange[] = [];
    const sub = c.discover(browse(), { sources: ['following'], live: true }).subscribe(x => seen.push(x));
    await vi.advanceTimersByTimeAsync(9000);
    expect(ids(seen)).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ids(seen)).toEqual([item.id]);
    sub.unsubscribe();
  });

  it('asks a live bootstrap relay again after the connection is lost', async () => {
    vi.useFakeTimers();
    const item = bob.sample('back'), f = limited({ [hub]: [item] });
    const read = f.io.read;
    let down = true;
    f.io.read = (...a) => down ? throwError(() => new Error('lost')) : read(...a);
    const c = client(f.io), seen: FeedChange[] = [];
    const sub = c.discover(browse(), { live: true }).subscribe(x => seen.push(x));
    await vi.advanceTimersByTimeAsync(1000);
    expect(ids(seen)).toEqual([]);
    down = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ids(seen)).toEqual([item.id]);
    sub.unsubscribe();
  });

  it('keeps the second-hop people most of your follows vouch for when the graph is capped', async () => {
    const [a, b, c1, popular] = Array.from({ length: 4 }, person) as ReturnType<typeof person>[];
    const strangers = Array.from({ length: 8 }, person), item = popular!.sample('vouched');
    const f = limited({ [hub]: [alice.sign(follows(alice.pk, [a!.pk, b!.pk, c1!.pk])), item,
      a!.sign(follows(a!.pk, [...strangers.slice(0, 4).map(p => p.pk), popular!.pk])),
      b!.sign(follows(b!.pk, [...strangers.slice(4).map(p => p.pk), popular!.pk])), c1!.sign(follows(c1!.pk, [popular!.pk]))] });
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxAuthors: 4 } });
    expect(ids(await collect(c.discover(browse(), { sources: ['network'] })))).toContain(item.id);
  });

  it('reads a 900-person graph over 300 relays in full, 20 connections at a time', async () => {
    const follow = Array.from({ length: 100 }, person), second = Array.from({ length: 800 }, person);
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const relay = () => `wss://w${Math.floor(300 * rand() ** 3)}.example/`;
    const store: Record<string, NostrEvent[]> = { [hub]: [alice.sign(follows(alice.pk, follow.map(p => p.pk)))] };
    const want = new Set<string>();
    [...follow, ...second].forEach((p, i) => {
      const write = [...new Set(Array.from({ length: 1 + Math.floor(rand() * 4) }, relay))], item = p.sample('g' + i);
      store[hub]!.push(p.sign(relayList(p.pk, { read: [], write })));
      if (i < 100) store[hub]!.push(p.sign(follows(p.pk, second.slice(i * 8, i * 8 + 8).map(x => x.pk))));
      for (const url of write) (store[url] ??= []).push(item);
      want.add(item.id);
    });
    const f = limited(store), read = f.io.read;
    f.io.read = (...a) => read(...a).pipe(delay(3));
    const m = metered(f.io), c = client(f.io, { owner: alice.pk });
    const started = performance.now();
    const got = new Set(ids(await collect(c.discover(browse(), { sources: ['network'] }))));
    console.log(`graph of 900 read in ${Math.round(performance.now() - started)} ms, peak ${m.peak} relays`);
    expect(got.size).toBe(want.size);
    expect(m.peak).toBeGreaterThan(10);
    expect(m.peak).toBeLessThanOrEqual(20);
  }, 60_000);

  it('does not count an empty bootstrap answer as having read someone who publishes elsewhere', async () => {
    const dead = 'wss://dead.example/', b2 = 'wss://hub-two.example/', item = bob.sample('elsewhere'), states: Coverage[] = [];
    const f = limited({ [hub]: [alice.sign(follows(alice.pk, [bob.pk, carol.pk]))], [remote]: [item] });
    const read = f.io.read;
    const lists = [bob.sign(relayList(bob.pk, { read: [], write: [dead, remote] })), carol.sign(relayList(carol.pk, { read: [], write: [dead] }))];
    // The relay lists arrive late: by then both bootstrap relays have already said they have nothing.
    f.io.read = (...a) => a[0] === dead ? throwError(() => new Error('refused'))
      : a[1].some(q => q.kinds?.includes(10002)) && a[0] === b2 ? from([...lists, 'EOSE']).pipe(delay(40)) : read(...a);
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub, b2] } });
    expect(ids(await collect(c.discover(browse(), { sources: ['following'], coverage: s => states.push(s) })))).toEqual([item.id]);
    expect(states.at(-1)).toMatchObject({ people: 2, reached: 1, done: true });
  });

  it('waits out a silent relay once, however many batches it was going to be asked', async () => {
    vi.useFakeTimers();
    const silent = 'wss://silent.example/', people = Array.from({ length: 30 }, person), f = limited({});
    f.io.read = url => url === silent ? NEVER : from(['EOSE']);
    const c = client(f.io, { settings: { lookupRelays: [], relays: [hub] } });
    for (const p of people) c.catalog.ingest(p.sign(relayList(p.pk, { read: [], write: [silent] })));
    let done = false;
    c.discover({ filters: people.flatMap(p => ['a', 'b'].map(d => ({ kinds: [kinds.sample], authors: [p.pk], '#d': [d] }))) }, { live: true, coverage: s => { done = s.done; } }).subscribe();
    await vi.advanceTimersByTimeAsync(11_000);
    expect(done).toBe(true);
  });

  it('reads someone on a relay that is already held open for others once their first relay fails', async () => {
    vi.useFakeTimers();
    const dead = 'wss://dead.example/', item = bob.sample('shared'), other = carol.sample('neighbour');
    const f = limited({ [remote]: [item, other] }), read = f.io.read;
    f.io.read = (...a) => a[0] === dead ? throwError(() => new Error('refused')).pipe(delay(0)) : read(...a);
    const c = client(f.io, { owner: alice.pk, settings: { lookupRelays: [], relays: [hub], maxRelays: 3 } });
    for (const e of [alice.sign(follows(alice.pk, [bob.pk, carol.pk, dan.pk])), carol.sign(relayList(carol.pk, { read: [], write: [remote] })),
      dan.sign(relayList(dan.pk, { read: [], write: [dead] })), bob.sign(relayList(bob.pk, { read: [], write: [dead, remote] }))]) c.catalog.ingest(e);
    const seen: FeedChange[] = [];
    const sub = c.discover(browse(), { sources: ['following'], live: true }).subscribe(x => seen.push(x));
    await vi.advanceTimersByTimeAsync(2000);
    expect(ids(seen).sort()).toEqual([item.id, other.id].sort());
    sub.unsubscribe();
  });

  it('still asks someone’s only relay after it dropped a connection while lists were being read', async () => {
    const item = bob.sample('only-home'), f = limited({ [hub]: [alice.sign(follows(alice.pk, [bob.pk])),
      bob.sign(relayList(bob.pk, { read: [], write: [remote] }))], [remote]: [item] });
    const read = f.io.read;
    let drops = 1;
    f.io.read = (...a) => a[0] === remote && drops-- > 0 ? throwError(() => new Error('dropped')) : read(...a);
    const c = client(f.io, { owner: alice.pk });
    // The first read of that relay is for bob's own follow list, so it is in its backoff when his items are wanted.
    expect(ids(await collect(c.discover(browse(), { sources: ['network'] })))).toEqual([item.id]);
  });
});
