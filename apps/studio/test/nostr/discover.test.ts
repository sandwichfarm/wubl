import { afterEach, describe, expect, it, vi } from 'vitest';
import { browse, comment, deletion, kinds, parseEvent, type NostrClient } from '@wubl/nostr';
import { throwError } from 'rxjs';
import { decode } from 'nostr-tools/nip19';
import {
  ago, comingSoon, DiscoverFeed, groupOf, loadTarget, presetModules, presetParams, watchDetail, type Detail,
} from '../../src/nostr/discover.ts';
import { client, fakeRelays, HUB, now, OUT_A, OUT_B, OUT_C, person, until } from './discover-fakes.ts';

const me = person('me'), alice = person('alice'), bob = person('bob'), carol = person('carol'), dan = person('dan');
const open: (NostrClient | DiscoverFeed)[] = [];
afterEach(() => { for (const x of open.splice(0)) x.close(); });

function setup(store: Parameters<typeof fakeRelays>[0], owner: string | null, live = false) {
  const relays = fakeRelays(store);
  const c = client(relays.io, owner ?? undefined);
  const feed = new DiscoverFeed({ client: c, owner, live });
  open.push(feed, c);
  return { relays, c, feed };
}
const directory = () => [
  me.follows([alice, bob]), alice.follows([carol]), bob.follows([carol, dan]),
  alice.writes([OUT_A]), bob.writes([OUT_B]), carol.writes([OUT_C]),
  alice.profile(), bob.profile(),
];

describe('DISCOVER feed', () => {
  it('reports an invalid feed query before opening a subscription, then accepts a corrected range', async () => {
    const c = client(fakeRelays().io);
    const notify = vi.fn(), discover = vi.spyOn(c, 'discover');
    let high = 180;
    const feed = new DiscoverFeed({
      client: c, owner: null, notify,
      get query() { return browse({ bpm: [110, high] }); },
    });
    open.push(feed, c);
    feed.source = 'global';
    feed.start();
    expect(feed.done).toBe(true);
    expect(feed.error).toMatch(/up to 50 tempos/);
    expect(notify).toHaveBeenCalled();
    expect(discover).not.toHaveBeenCalled();
    high = 115;
    feed.start();
    await until(() => feed.done, 'restarted feed');
    expect(discover).toHaveBeenCalled();
    expect(feed.error).toBeNull();
  });

  it('reads follows from each author\'s outbox relays only, and labels them', async () => {
    const wob = alice.module('wobble', 'Wobble'), spr = bob.module('spring', 'Spring Tank', now - 50);
    const { relays, feed } = setup({ [HUB]: directory(), [OUT_A]: [wob], [OUT_B]: [spr] }, me.pk);
    feed.source = 'following';
    feed.start();
    await until(() => feed.done && feed.directory === 'done' && feed.view().rows[0]?.author === 'alice', 'feed done');
    const v = feed.view();
    expect(v.rows.map((r) => r.title)).toEqual(['Wobble', 'Spring Tank']);
    expect(v.rows.every((r) => r.trust.text === 'FOLLOWED')).toBe(true);
    expect(v.rows[0]!.author).toBe('alice');
    expect(v.counts.modules).toBe(2);
    expect(v.counts.presets).toBe(0);
    const a = relays.authorsAsked(OUT_A);
    expect([...a.authors]).toEqual([alice.pk]);
    expect(a.authorless).toBe(false);
    expect(relays.authorsAsked(OUT_B).authors.has(alice.pk)).toBe(false);
    expect(v.progress.people).toBe(2);
    expect(v.progress.relays).toBeGreaterThanOrEqual(2);
    expect(v.progress.answered).toBeGreaterThanOrEqual(2);
    expect(v.progress.slow).toBe(0);
  });

  it('shows each author\'s kind 0 name and https picture; http, javascript: and oversized names are dropped', async () => {
    const wob = alice.module('wobble', 'Wobble'), spr = bob.module('spring', 'Spring Tank', now - 50), cl = carol.module('clank', 'Clank', now - 60);
    const profiles = [
      alice.profile(now, { display_name: 'Alice A', picture: 'https://img.example/alice.png' }),
      bob.profile(now, { picture: 'http://img.example/bob.png' }),
      carol.profile(now, { display_name: 'x'.repeat(600), picture: 'javascript:alert(1)' }),
    ];
    const { feed } = setup({ [HUB]: [wob, spr, cl, ...profiles] }, null);
    feed.source = 'global';
    feed.start();
    await until(() => feed.done && feed.view().rows.find((r) => r.pubkey === alice.pk)?.author === 'Alice A', 'profiles read');
    const by = (pk: string) => feed.view().rows.find((r) => r.pubkey === pk)!;
    expect(by(alice.pk).picture).toBe('https://img.example/alice.png');
    expect(by(bob.pk).author).toBe('bob');
    expect(by(bob.pk).picture).toBeUndefined();
    expect(by(carol.pk).author).toBe('carol');
    expect(by(carol.pk).picture).toBeUndefined();
  });

  it('asks for an account on FOLLOWS when signed out, and GLOBAL works without one', async () => {
    const wob = alice.module('wobble', 'Wobble');
    const { feed } = setup({ [HUB]: [wob] }, null);
    feed.source = 'following';
    feed.start();
    expect(feed.view().needsAccount).toBe(true);
    expect(feed.view().rows).toEqual([]);
    feed.source = 'global';
    feed.start();
    await until(() => feed.done);
    const v = feed.view();
    expect(v.needsAccount).toBe(false);
    expect(v.rows.map((r) => r.title)).toEqual(['Wobble']);
    expect(v.rows[0]!.trust.kind).toBe('unknown');
    expect(v.rows[0]!.author).toMatch(/^anon · npub1/);
  });

  it('ranks by trust: follows, then how many follows vouch, then unknown; kind filter is local', async () => {
    const items = [
      dan.module('d', 'Dan Mod', now), carol.module('c', 'Carol Mod', now - 10), alice.module('a', 'Alice Mod', now - 20),
      alice.preset('warm', 'wubl:device:keys', { cutoff: 0.4 }, now - 5),
    ];
    const stranger = person('stranger');
    const { feed } = setup({ [HUB]: [...directory(), ...items, stranger.module('s', 'Stranger Mod', now + 1)], [OUT_A]: items.slice(2), [OUT_C]: [items[1]!] }, me.pk);
    feed.source = 'global';
    feed.start();
    await until(() => feed.done && feed.directory === 'done');
    const v = feed.view();
    expect(v.rows.map((r) => r.title)).toEqual(['warm', 'Alice Mod', 'Carol Mod', 'Dan Mod', 'Stranger Mod']);
    expect(v.rows.map((r) => r.trust.text)).toEqual(['FOLLOWED', 'FOLLOWED', '2 FOLLOW THEM', '1 FOLLOWS THEM', 'UNKNOWN']);
    expect(v.counts).toMatchObject({ everything: 5, modules: 4, presets: 1 });
    feed.kind = 'presets';
    expect(feed.view().rows.map((r) => r.title)).toEqual(['warm']);
  });

  it('removes a row when its author deletes it', async () => {
    const wob = alice.module('wobble', 'Wobble'), spr = bob.module('spring', 'Spring');
    const { relays, c, feed } = setup({ [HUB]: directory(), [OUT_A]: [wob], [OUT_B]: [] }, me.pk, true);
    feed.source = 'following';
    feed.start();
    await until(() => feed.view().rows.length === 1, 'wobble');
    relays.push(OUT_B, spr);
    await until(() => feed.view().rows.length === 2, 'live spring');
    c.catalog.ingest(alice.sign(deletion(alice.pk, wob)));
    await until(() => feed.view().rows.length === 1, 'removal');
    expect(feed.view().rows.map((r) => r.title)).toEqual(['Spring']);
  });

  it('settles a live feed once everyone was read; relays that did not answer count as slow', async () => {
    const { feed } = setup({ [HUB]: directory(), [OUT_A]: [alice.module('w', 'W')] }, me.pk, true);
    feed.source = 'following';
    feed.start();
    expect(feed.view().progress.done).toBe(false);
    await until(() => feed.view().progress.done, 'settled');
    const p = feed.view().progress;
    expect(p.relays).toBeGreaterThanOrEqual(2);
    expect(p.answered + p.slow).toBe(p.relays);
  });

  it('shows one row for a listing and the manifest it points at, and keeps a lone manifest', () => {
    const { feed } = setup({}, null);
    const ev = (kind: number, d: string) => ({ kind, pubkey: alice.pk, created_at: now, tags: [['d', d]], content: '', id: d + kind, sig: '' });
    const listing = { key: `${kinds.module}:${alice.pk}:w`, event: ev(kinds.module, 'w'),
      data: { family: 'item', title: 'W', implementations: [{ format: 'nip5d', ref: `${kinds.manifest}:${alice.pk}:w` }] } };
    const manifest = (d: string) => ({ key: `${kinds.manifest}:${alice.pk}:${d}`, event: ev(kinds.manifest, d), data: { family: 'manifest', title: d.toUpperCase() } });
    [listing, manifest('w'), manifest('z')].forEach((entry, slot) => feed.apply({ type: 'insert', row: { key: entry.key, slot, trust: 0, source: HUB, entry: entry as never } }));
    expect(feed.view().rows.map((r) => r.title).sort()).toEqual(['W', 'Z']);
    expect(feed.view().counts.modules).toBe(2);
  });

  it('groups item kinds for the filters', () => {
    expect(groupOf(kinds.manifest)).toBe('modules');
    expect(groupOf(kinds.song)).toBe('songs');
    expect(groupOf(kinds.follows)).toBeNull();
  });

  it('reports a failed read as an error instead of throwing', () => {
    const { feed, c } = setup({}, null);
    feed.source = 'global';
    c.close();
    feed.start();
    expect(feed.view().error).toBeTruthy();
  });
});

describe('discovery with partial relay information', () => {
  it('settles a closed client’s directory without retrying the same account', () => {
    const { feed } = setup({}, me.pk);
    const read = vi.spyOn(feed.client, 'discover');
    feed.client.close();
    feed.loadDirectory();
    expect(feed.directory).toBe('done');
    feed.loadDirectory();
    expect(read).toHaveBeenCalledOnce();
    read.mockRestore();
  });

  it('keeps the follow list when its second profile read fails', async () => {
    const { feed, c } = setup({ [HUB]: [me.follows([alice])] }, me.pk);
    const discover = c.discover.bind(c);
    const read = vi.spyOn(c, 'discover').mockImplementationOnce(discover)
      .mockReturnValueOnce(throwError(() => new Error('profile relay offline')));
    try {
      feed.loadDirectory();
      await until(() => feed.directory === 'done', 'directory settled');
      expect(read).toHaveBeenCalledTimes(2);
      expect(feed.dir.follows(feed.owner!)).toContain(alice.pk);
      expect(feed.trust().label(alice.pk).kind).toBe('followed');
    } finally { read.mockRestore(); }
  });

  it('checks a comment by event id without looking for a replaceable address', () => {
    const { c, relays } = setup({}, null);
    const entry = parseEvent(alice.sign(comment(alice.pk, bob.module('spring', 'Spring'), 'Lovely', {}, now)));
    const replies: Detail[] = [];
    const stop = watchDetail(c, { key: entry.key, pubkey: alice.pk, entry }, null, d => replies.push(d));
    try {
      expect(replies.at(-1)).toMatchObject({ checked: true, foundOn: 0 });
      expect(relays.reads.flatMap(r => r.filters).some(f => f['#d'])).toBe(false);
    } finally { stop(); }
  });
});

describe('detail', () => {
  it('counts relays that have it, presets for it and their authors', async () => {
    const wob = alice.module('wobble', 'Wobble');
    const coord = `${kinds.module}:${alice.pk}:wobble`;
    const p1 = me.preset('warm wow', coord, { depth: 2 }), p2 = carol.preset('vhs chew', coord, { depth: 0.1 });
    // Also on HUB, which is not one of alice's relays: FOUND ON counts only hers.
    const store = { [HUB]: [...directory(), alice.writes([OUT_A, OUT_B], now + 1), p1, wob], [OUT_A]: [wob], [OUT_B]: [wob], [OUT_C]: [p2] };
    const { feed, c } = setup(store, me.pk);
    feed.source = 'following';
    feed.start();
    await until(() => feed.done && feed.directory === 'done');
    const row = feed.view().rows.find((r) => r.title === 'Wobble')!;
    let d: Detail | undefined;
    const stop = watchDetail(c, row, me.pk, (x) => { d = x; });
    await until(() => !!d?.checked && d.presets.length === 2, 'detail');
    stop();
    expect(d!.foundOn).toBe(2);
    expect(d!.ofRelays).toBe(2);
    expect(d!.reports).toBe(0);
    expect(d!.presets.map((p) => p.name)).toEqual(['WARM WOW', 'VHS CHEW']);
    expect(d!.presets[0]!.by).toBe('you');
    expect(d!.presets[1]!.by).toMatch(/^anon · npub1.+ · 2 hops$/);
  });
});

describe('actions', () => {
  it('ADD resolves a listing to the naddr of its nip5d manifest, with relay hints', () => {
    const wob = alice.module('wobble', 'Wobble');
    const { feed } = setup({}, null);
    feed.apply({ type: 'insert', row: { key: `${kinds.module}:${alice.pk}:wobble`, slot: 0, trust: 0, source: OUT_A,
      entry: { key: `${kinds.module}:${alice.pk}:wobble`, event: wob, data: { family: 'item', implementations: [{ format: 'nip5d', ref: `${kinds.manifest}:${alice.pk}:wobble` }] } } as never } });
    const t = loadTarget(feed.view().rows[0]!);
    expect(t.ok).toBe(true);
    const n = decode((t as { address: string }).address);
    expect(n.type).toBe('naddr');
    expect(n.data).toMatchObject({ kind: kinds.manifest, pubkey: alice.pk, identifier: 'wobble', relays: [OUT_A] });
    // A cache hit has no relay: the author's write relays from the catalogue are the hints.
    const cached = loadTarget({ ...feed.view().rows[0]!, source: 'cache' }, [OUT_B, OUT_B + '/']);
    expect(decode((cached as { address: string }).address).data).toMatchObject({ relays: [OUT_B] });
  });

  it('a hash-only listing and other kinds say why they cannot load', () => {
    const entry = (kind: number, impls: unknown[]) => ({ entry: { key: 'k', event: { kind, pubkey: alice.pk, tags: [] }, data: { implementations: impls } } as never, source: 'cache' });
    expect(loadTarget(entry(kinds.module, [{ format: 'nip5d', ref: 'sha256:' + 'a'.repeat(64) }]))).toEqual({ ok: false, reason: expect.stringMatching(/coming soon/) });
    expect(loadTarget(entry(kinds.module, [{ format: 'wasm', ref: 'x' }]))).toMatchObject({ ok: false });
    expect(loadTarget(entry(kinds.song, []))).toEqual({ ok: false, reason: 'not a module' });
    const m = loadTarget({ entry: { key: 'k', event: { kind: kinds.manifest, pubkey: alice.pk, tags: [['d', 'w']] }, data: {} } as never, source: 'cache' });
    expect(decode((m as { address: string }).address).data).toMatchObject({ identifier: 'w', relays: [] });
    for (const g of ['songs', 'samples', 'clips', 'packs', 'modules'] as const) expect(comingSoon(g)).toBeNull();
    expect(comingSoon(null)).toMatch(/coming soon/);
  });

  it('a preset maps to its module and its params are clamped to the module\'s ranges', () => {
    const entry = { data: { preset: { module: 'wubl:device:keys', params: { cutoff: 9, res: 'x', gone: 1, q: -5 } }, external: ['wubl:device:keys'],
      links: [{ marker: 'module', target: `${kinds.module}:${alice.pk}:w` }] } } as never;
    expect(presetModules(entry)).toEqual({ builtIn: ['keys'], local: [], coordinates: [`${kinds.module}:${alice.pk}:w`] });
    expect(presetParams(entry, [{ id: 'cutoff', min: 0, max: 1 }, { id: 'res', min: 0, max: 1 }, { id: 'q', min: 0, max: 2 }])).toEqual({ cutoff: 1, q: 0 });
  });

  it('formats ages', () => {
    const t = 1_000_000_000;
    expect(ago(t - 120, t)).toBe('2m ago');
    expect(ago(t - 7200, t)).toBe('2h ago');
    expect(ago(t - 90000, t)).toBe('yesterday');
    expect(ago(t - 3 * 86400, t)).toBe('3d ago');
    expect(ago(t - 8 * 86400, t)).toBe('1w ago');
    expect(ago(t - 60 * 86400, t)).toBe('2mo ago');
    expect(ago(t - 400 * 86400, t)).toBe('1y ago');
  });
});
