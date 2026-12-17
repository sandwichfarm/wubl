import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { Catalog, type CatalogChange } from '../src/catalog.ts';
import { openNativeCatalog } from '../src/native.ts';
import { openWebCatalog } from '../src/web.ts';
import { coordinate, kinds, nowSeconds } from '../src/wire.ts';

const author = generateSecretKey(), stranger = generateSecretKey();
const pubkey = getPublicKey(author);
const sign = (kind: number, tags: string[][], created_at = 100, content = '', key = author) =>
  finalizeEvent({ kind, tags, created_at, content }, key);
const set = (d: string, time: number, relay = 'wss://music.invalid') =>
  sign(kinds.relaySet, [['d', d], ['relay', relay]], time);
const erase = (key: string, time: number) => sign(kinds.deletion, [['a', key]], time);

const stores = {
  memory: () => new Catalog(),
  native: () => openNativeCatalog(),
  wasm: () => openWebCatalog(),
};

for (const [name, open] of Object.entries(stores)) describe(name + ' catalogue', () => {
  let db: Catalog;
  const changes: CatalogChange[] = [];
  beforeEach(async () => {
    db = await open();
    changes.length = 0;
    db.changes$.subscribe(c => changes.push(c));
  });
  afterEach(() => {
    db.close();
    vi.useRealTimers();
  });

  it('only reuses a verdict for the exact wire fields and isolates all copies', () => {
    const event = set('wubl', 100);
    const first = db.ingest(event)!;
    const duplicate = db.ingest(JSON.parse(JSON.stringify(event)))!;
    expect(duplicate).toEqual(first);
    expect(changes).toEqual([{ type: 'put', entry: first }]);
    // finalizeEvent leaves a verification memo on the original. Neither it nor a warm hit can authorize a mutation.
    event.tags[0]![1] = 'forged';
    expect(() => db.ingest(event)).toThrow();
    expect(() => db.ingest({ ...first.event, sig: '0'.repeat(128) })).toThrow();
    expect(() => db.ingest({ ...first.event, content: 'forged' })).toThrow();
    expect(() => db.ingest({ ...first.event, tags: [['d', 1]] })).toThrow();
    first.event.content = 'locally modified';
    if (first.data.family === 'relaySet') first.data.relays.length = 0;
    if (changes[0]!.type === 'put') changes[0]!.entry.event.tags.length = 0;
    expect(db.query([{ '#d': ['wubl'] }])).toEqual([duplicate]);
    expect(db.query([{ '#d': ['forged'] }])).toEqual([]);
  });

  it('streams the first verified hit synchronously and never resurrects a version removed between slices', () => {
    const first = set('first', 104);
    const second = set('second', 103);
    const third = set('third', 102);
    for (const e of [first, second, third]) db.ingest(e);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let clock = 0;
    const time = vi.spyOn(performance, 'now').mockImplementation(() => clock += 5);
    try {
      const received: string[] = [];
      const complete = vi.fn();
      db.stream([{ kinds: [kinds.relaySet] }]).subscribe({ next: p => received.push(p.event.id), complete });
      expect(received).toEqual([first.id]);
      db.ingest(erase(coordinate(second), 110));
      vi.runAllTimers();
      expect(received).toEqual([first.id, third.id]);
      expect(complete).toHaveBeenCalledOnce();

      const late = vi.fn();
      const sub = db.stream([{}]).subscribe(late);
      expect(late).toHaveBeenCalledOnce();
      sub.unsubscribe();
      vi.runAllTimers();
      expect(late).toHaveBeenCalledOnce();
      db.stream([{}]).subscribe({ complete });
      db.close();
      vi.runAllTimers();
      expect(complete).toHaveBeenCalledTimes(2);
    } finally { time.mockRestore(); }
  });

  it('rejects unsolicited events and tombstones before mutating the store', () => {
    const e = set('wubl', 100);
    expect(() => db.ingest(e, [])).toThrow(/filter/);
    expect(() => db.ingest(e, [{ '#d': [] }])).toThrow(/filter/);
    expect(() => db.ingest(e, [{ until: 0 }])).toThrow(/filter/);
    expect(() => db.ingest(e, [{ kinds: [kinds.relaySet], '#d': ['outside'] }])).toThrow(/filter/);
    expect(db.query([{}])).toEqual([]);
    db.ingest(e, [{ kinds: [kinds.follows] }, { authors: [pubkey], '#d': ['wubl'] }]);
    expect(() => db.ingest(erase(coordinate(e), 101), [{ kinds: [kinds.relaySet] }])).toThrow(/filter/);
    expect(db.query([{}]).map(p => p.event.id)).toEqual([e.id]);
    expect(changes).toHaveLength(1);
  });

  it('uses the lowest id to break ties and treats d only as part of an addressable key', () => {
    const [winner, loser] = [set('a:b', 107), set('a:b', 107, 'wss://b.invalid')].sort((a, b) => a.id < b.id ? -1 : 1);
    db.ingest(loser);
    db.ingest(winner);
    expect(db.ingest(loser)).toBeUndefined();
    expect(db.ingest(set('a:b', 105))).toBeUndefined();
    const other = set('b', 100);
    db.ingest(other);
    expect(db.query([{ kinds: [kinds.relaySet] }]).map(p => p.event.id)).toEqual([winner!.id, other.id]);
    expect(db.query([{ ids: [loser!.id] }])).toEqual([]);
    const a = sign(kinds.follows, [['d', 'ignored']], 109);
    const b = sign(kinds.follows, [['d', 'also ignored']], 108);
    expect(db.ingest(a)?.key).toBe('3:' + pubkey + ':');
    expect(db.ingest(b)).toBeUndefined();
    expect(db.query([{ kinds: [kinds.follows] }]).map(p => p.event.id)).toEqual([a.id]);
    expect(changes.every(c => c.type === 'put')).toBe(true);
    expect(changes).toHaveLength(4);
  });

  it('queries single-letter indexes, honors per-filter limits and applies text locally before limiting', () => {
    const a = sign(kinds.interests, [['t', 'ambient'], ['t', 'house']], 100);
    const b = sign(kinds.interests, [['t', 'house']], 101, '', stranger);
    const c = sign(kinds.crate, [['d', 'music'], ['title', 'Piano sketches']], 102, 'Soft café music');
    const d = sign(kinds.crate, [['d', 'hits'], ['title', 'Drum samples']], 103);
    for (const e of [b, a, d, c]) db.ingest(e);
    const get = (...filters: Parameters<Catalog['query']>[0]) => db.query(filters).map(p => p.event.id);
    expect(get({ kinds: [kinds.interests], '#t': ['ambient', 'house'], since: 100, until: 101 })).toEqual([b.id, a.id]);
    expect(get({ '&t': ['ambient', 'house'] })).toEqual([a.id]);
    expect(get({ '#t': ['house'], authors: [pubkey] })).toEqual([a.id]);
    expect(get({ authors: [] })).toEqual([]);
    expect(get({ '#t': [] })).toEqual([]);
    expect(get({ search: '   ' })).toEqual([]);
    expect(get({ '#d': ["' OR 1 = 1 --"] })).toEqual([]);
    expect(get({ kinds: [kinds.crate], search: 'CAFÉ piano', limit: 1 })).toEqual([c.id]);
    expect(get({ search: 'not present' })).toEqual([]);
    expect(get({ search: 'ambient' })).toEqual([a.id]);
    expect(get({ '#t': ['ambient'], kinds: [kinds.interests] })).toEqual([a.id]);
    expect(get({ kinds: [kinds.interests], limit: 1 }, { kinds: [kinds.crate], limit: 2 }, { ids: [d.id] })).toEqual([b.id, d.id, c.id]);
    expect(get({ limit: 0 })).toEqual([]);
    expect(get()).toEqual([]);
  });

  it('checks both author and target even when deletes precede originals or arrive out of sequence', () => {
    const initial = set('wubl', 100), key = coordinate(initial);
    const forged = sign(kinds.deletion, [['a', key], ['e', initial.id]], 500, '', stranger);
    db.ingest(forged);
    expect(db.ingest(initial)?.key).toBe(key);
    db.ingest(sign(kinds.deletion, [['e', initial.id]], 501, '', stranger));
    expect(db.query([{ ids: [initial.id] }])).toHaveLength(1);
    expect(() => db.ingest({ ...erase(key, 300), sig: '0'.repeat(128) })).toThrow();
    expect(db.query([{ ids: [initial.id] }])).toHaveLength(1);
    const tombstone = erase(key, 110);
    db.ingest(tombstone);
    db.ingest(erase(key, 105));
    db.ingest(sign(kinds.deletion, [['e', tombstone.id]], 115));
    expect(db.query([{ ids: [tombstone.id] }])).toHaveLength(1);
    expect(db.ingest(set('wubl', 110))).toBeUndefined();
    expect(db.ingest(set('wubl', 108))).toBeUndefined();
    expect(db.ingest(initial)).toBeUndefined();
    const fresh = set('wubl', 111);
    expect(db.ingest(fresh)?.key).toBe(key);
    db.ingest(erase(key, 109));
    expect(db.query([{ kinds: [kinds.relaySet] }]).map(p => p.event.id)).toEqual([fresh.id]);
    expect(changes.filter(c => c.type === 'remove')).toEqual([{ type: 'remove', key, id: initial.id }]);
  });

  it('deletes a specific version by e, and a preemptive e never blocks another author', () => {
    const event = set('wubl', 100);
    const other = sign(kinds.bookmarks, [], 105, '', stranger);
    const future = set('other', 200);
    db.ingest(event);
    db.ingest(sign(kinds.deletion, [['e', event.id], ['e', other.id], ['e', future.id]], 102));
    expect(db.ingest(other)?.event.id).toBe(other.id);
    expect(db.ingest(future)).toBeUndefined();
    expect(db.ingest(event)).toBeUndefined();
    expect(db.ingest(set('wubl', 101))).toBeDefined();
    expect(db.query([{ ids: [event.id] }])).toEqual([]);
  });

  it('rejects expired, ephemeral and payment callback events and retracts newly expired entries', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_800_000_000_750));
    const now = nowSeconds();
    const expires = (seconds: number) => ['expiration', String(now + seconds)];
    expect(() => db.ingest(sign(kinds.interests, [expires(0)], now))).toThrow(/expired/i);
    const auth = sign(kinds.auth, [['relay', 'wss://music.invalid'], ['challenge', 'secret']], now);
    const zap = sign(kinds.zapRequest, [['p', pubkey], ['relays', 'wss://music.invalid']], now);
    for (const event of [auth, zap]) expect(() => db.ingest(event)).toThrow(/cached/);
    const later = sign(kinds.follows, [expires(3)], now);
    db.ingest(later);
    const event = sign(kinds.interests, [expires(1)], now);
    const old = sign(kinds.bookmarks, [expires(1)], now);
    const newer = sign(kinds.bookmarks, [], now + 1);
    for (const e of [event, old, newer]) db.ingest(e);
    vi.advanceTimersByTime(249);
    expect(db.query([{}])).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(changes.filter(c => c.type === 'remove')).toEqual([{ type: 'remove', key: coordinate(event), id: event.id }]);
    expect(db.query([{}]).map(p => p.event.id)).toEqual([newer.id, later.id]);
    vi.advanceTimersByTime(2000);
    expect(db.query([{}]).map(p => p.event.id)).toEqual([newer.id]);
    expect(() => db.ingest(event)).toThrow(/expired/i);
  });

  it('terminates notifications and guards both reads and writes after close', () => {
    const complete = vi.fn();
    db.changes$.subscribe({ complete });
    db.close();
    db.close();
    expect(complete).toHaveBeenCalledOnce();
    expect(() => db.query([{}])).toThrow(/closed/);
    expect(() => db.ingest(null)).toThrow(/closed/);
  });
});
