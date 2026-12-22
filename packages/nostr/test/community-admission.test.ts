import { afterEach, describe, expect, it, vi } from 'vitest';
import { firstValueFrom, of } from 'rxjs';
import { Catalog, newest, type CatalogIndex } from '../src/catalog.ts';
import { NostrClient, treeTag, type UnsignedEvent } from '../src/index.ts';
import { checkTime, coordinate, copyUnsigned, kinds, limit, nowSeconds, unsigned, utf8, values } from '../src/wire.ts';
import { alice, bob, fakeRelay, hub, now, remote } from './fixtures.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function bytes(e: UnsignedEvent) {
  return utf8(JSON.stringify({ ...e, id: 'a'.repeat(64), sig: 'b'.repeat(128) })).length;
}

describe('shared envelope admission', () => {
  it('counts exact signed JSON bytes at 64 KiB for ASCII, escapes and multibyte content', () => {
    const empty = unsigned(alice.pk, 65535, [], '', Number.MAX_SAFE_INTEGER);
    expect(bytes(empty)).toBe(352);
    for (const part of ['x', '\0', '"', '\\', '\n', 'é', '曲', '🎵']) {
      const event = { ...empty, tags: [['t', part]] };
      const remaining = limit.event - 1 - bytes(event);
      const width = utf8(JSON.stringify(part)).length - 2;
      event.content = part.repeat(Math.floor(remaining / width)) + 'a'.repeat(remaining % width);
      expect(bytes(event)).toBe(65_535);
      expect(copyUnsigned(event)).toEqual(event);
      expect(() => copyUnsigned({ ...event, content: event.content + 'a' })).toThrow('Event exceeds 64 KiB');
    }
  });

  it('bounds untrusted JS values before converting to integers and rejects unpaired surrogates', () => {
    const original = unsigned(alice.pk, 0, [], '', 0);
    for (const kind of [-1, 0.1, 65_536, 2 ** 32, Number.NaN, '0', 0n]) {
      expect(() => copyUnsigned({ ...original, kind })).toThrow('Malformed event');
    }
    for (const created_at of [Number.MAX_SAFE_INTEGER + 1, -1, 0.5, '2', Infinity]) {
      expect(() => copyUnsigned({ ...original, created_at })).toThrow('Malformed event');
    }
    expect(() => copyUnsigned({ ...original, content: '\uD800' })).toThrow('Malformed event');
    expect(() => copyUnsigned({ ...original, tags: [['\uDC00']] })).toThrow('oversized tag');
    expect(() => copyUnsigned({ ...original, tags: Array(16_385) })).toThrow('Too many tags');
    const oversized = new Proxy([], { get: (target, key) => key === 'length' ? 2 ** 32 : Reflect.get(target, key) });
    expect(() => copyUnsigned({ ...original, tags: oversized })).toThrow('Too many tags');
    expect(values({ tags: [['q'], ['q', ''], ['q', 'one']] }, 'q')).toEqual(['one']);
    expect(coordinate({ ...original, kind: kinds.crate })).toBe('30004:' + alice.pk + ':');
  });

  it('preserves timestamp boundaries, expiration syntax and rejection priority', () => {
    const auth = unsigned(alice.pk, kinds.auth, [], '', 400);
    expect(() => checkTime(auth, 1000)).not.toThrow();
    expect(() => checkTime({ ...auth, created_at: 399 }, 1000)).toThrow('Stale authentication');
    const check = (...tags: string[][]) => checkTime({ ...auth, tags }, 1000);
    expect(() => check(['expiration', '001001'])).not.toThrow();
    expect(() => check(['expiration', '1000'])).toThrow('Expired event');
    for (const value of ['+2000', '2000 ', '2e3', '9007199254740992']) {
      expect(() => check(['expiration', value])).toThrow('Invalid expiration');
    }
    expect(() => check(['expiration'])).toThrow('Expected one expiration');
    expect(() => check(['expiration', '  '])).toThrow('Expected one expiration');
    expect(() => check(['expiration', '1001'], ['expiration', '1001'])).toThrow('Expected one expiration');
    const future = { ...auth, created_at: 1601, tags: [['expiration', 'bad']] };
    expect(() => checkTime(future, 1000)).toThrow('Event is too far in the future');
  });
});

describe('catalogue and direct reads', () => {
  it('a delayed expiry cannot remove a newer version stored at the same coordinate', () => {
    vi.useFakeTimers();
    const t = nowSeconds();
    const catalog = new Catalog();
    const old = alice.sign(unsigned(alice.pk, kinds.follows, [['expiration', String(t + 1)]], '', t));
    const fresh = alice.sign(unsigned(alice.pk, kinds.follows, [], '', t + 2));
    catalog.ingest(old);
    vi.setSystemTime((t + 2) * 1000);
    catalog.ingest(fresh);
    vi.advanceTimersByTime(1100);
    expect(catalog.query([{ since: t + 2, until: t + 2 }]).map(p => p.event.id)).toEqual([fresh.id]);
    expect(() => catalog.ingest(old, [{ since: t }])).toThrow('Expired event');
    catalog.close();
  });

  it('skips damaged cold rows and stops streaming at unsubscribe on both sides of the yield deadline', async () => {
    const damaged = alice.sample('damaged');
    Reflect.set(damaged, 'tags', null);
    const good = bob.sample('good');
    const rows = [damaged, good];
    const index: CatalogIndex = {
      transaction: change => change(), candidates: () => rows, current: () => undefined,
      tombstones: () => [], put: vi.fn(), remove: vi.fn(), close: vi.fn(),
    };
    const catalog = new Catalog(index);
    expect(catalog.query([{ search: 'good', limit: 1 }]).map(p => p.event.id)).toEqual([good.id]);
    rows.shift();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    for (const elapsed of [0, 5]) {
      clock.mockReturnValueOnce(0).mockReturnValue(elapsed);
      const entry = await firstValueFrom(catalog.stream([{ search: 'good' }]));
      expect(entry.event.id).toBe(good.id);
      expect(vi.getTimerCount()).toBe(0);
    }
    catalog.close();
  });

  it('only reads unlisted versions through the link and never adds them to discovery, even after publishing', async () => {
    const identifier = 'a'.repeat(32);
    const version = (digit: string, created = now) => alice.sign(unsigned(alice.pk, kinds.song, [
      ['d', identifier], treeTag({ root: digit.repeat(64), encrypted: true }), ['alt', 'Encrypted song'],
    ], '', created));
    const old = version('1', now - 1), a = version('2'), b = version('3');
    const winner = a.id < b.id ? a : b;
    expect(newest(a, a)).toBe(0);
    expect(newest(a, b)).toBe(-newest(b, a));
    const relay = fakeRelay({ [hub]: [old], [remote]: [a, old, b, a] });
    const client = new NostrClient({ owner: alice.pk, io: relay.io, settings: { relays: [hub] } });
    const at = { pubkey: alice.pk, identifier };
    expect((await client.unlisted({ ...at, relays: [remote, 'ws://127.1'] }))?.id).toBe(winner.id);
    expect((await client.unlisted(at))?.id).toBe(old.id);
    expect(relay.reads.map(r => r.url)).toEqual([remote, hub]);
    relay.io.read = () => of(bob.sign(a), { ...a, content: 'changed' });
    expect(await client.unlisted(at)).toBeUndefined();
    await expect(client.unlisted({ ...at, identifier: 'bad' })).rejects.toThrow('Not an unlisted song');
    expect((await firstValueFrom(client.publish(winner, { relays: [remote] }))).status).toBe('accepted');
    expect(relay.writes).toMatchObject([{ url: remote, event: { id: winner.id } }]);
    expect(client.catalog.query([{}])).toEqual([]);
    client.close();
  });
});
