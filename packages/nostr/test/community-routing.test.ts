import { selectOptimalRelays, type ProfilePointer } from 'applesauce-core/helpers';
import { describe, expect, it } from 'vitest';
import { browse, crate, follows, kinds, parseEvent, relayHints, validateSettings, type Filter } from '../src/index.ts';
import { Rotation, selectRelays } from '../src/outbox.ts';
import { listRelays, lookupFilters, planReads, privatePublication, publicationRelays, relayPolicy } from '../src/routing.ts';
import { unsigned } from '../src/wire.ts';
import { alice, bob, carol, hub, inbox, remote } from './fixtures.ts';

/** Repeated keys and URLs deliberately stress score updates as authors leave the pool. */
function pointers(seed: number, people: number): ProfilePointer[] {
  let state = seed + 1;
  const pick = (n: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
  return Array.from({ length: people }, () => {
    const pubkey = pick(people).toString(16).padStart(64, '0');
    if (pick(12) === 0) return { pubkey };
    const relays = Array.from({ length: pick(10) }, () => 'wss://r' + pick(people + 3) + '.example/');
    return { pubkey, relays };
  });
}

describe('shared outbox selection', () => {
  it('retains the Applesauce v7 ordering, per-author limits and open relay tie-breaks', () => {
    const open = new Set(['wss://r0.example/', 'wss://r2.example/', 'wss://r4.example/']);
    for (let seed = 0; seed < 180; seed++) {
      const users = pointers(seed, seed === 179 ? 1000 : seed % 41);
      const connections = seed % 23, perUser = seed % 5;
      const expected = selectOptimalRelays(users, {
        maxConnections: connections, maxRelaysPerUser: perUser,
        score: (relay, coverage) => coverage + (open.has(relay) ? 1e-6 : 0),
      });
      expect(selectRelays(users, connections, perUser, open), 'graph ' + seed).toEqual(expected);
    }
  });

  it('preserves owners without lists and scopes fallbacks only to their requested authors', () => {
    const owner = { pubkey: alice.pk };
    const others = [{ pubkey: bob.pk, relays: [hub, remote] }];
    expect(listRelays([...others, owner], alice.pk, 1)).toEqual([owner, { pubkey: bob.pk, relays: [hub] }]);
    const filters = [{ kinds: [kinds.sample], authors: [alice.pk, bob.pk] }];
    const rotation = new Rotation();
    const routes = rotation.next([owner], filters, 1, [inbox], urls => urls, new Set());
    expect([...routes]).toEqual([[inbox, [{ kinds: [kinds.sample], authors: [alice.pk] }]]]);
  });

  it('keeps curator priority, ignores unrelated directory rows and groups only public crate addresses', () => {
    const listed = (id: string) => [kinds.sample, bob.pk, id].join(':');
    const draft = [kinds.draft, bob.pk, 'secret'].join(':');
    const entries = [
      parseEvent(alice.sign(follows(alice.pk, [alice.pk, bob.pk]))),
      parseEvent(alice.sign(crate(alice.pk, 'taste', 'Music', [draft, listed('a'), listed('b'), listed('c')]))),
    ];
    const settings = validateSettings({ curators: [alice.pk, bob.pk], maxAuthors: 3, relays: [hub], lookupRelays: [] });
    const query = browse({ kinds: [kinds.sample] });
    const plan = planReads(query, ['network', 'curated'], settings, alice.pk, () => entries);
    expect(plan.trust(alice.pk)).toBe(1);
    expect(plan.trust(bob.pk)).toBe(0.9);
    expect(plan.trust(carol.pk)).toBe(0);
    expect(plan.filters).toContainEqual({ kinds: [kinds.sample], authors: [bob.pk], '#d': ['a', 'b'] });
    expect(JSON.stringify([...plan.routes])).not.toContain('secret');
    expect(lookupFilters([{ authors: [alice.pk] }])).toEqual([]);
    expect(relayHints(entries[0]!)).toEqual([]);
    expect(browse({ kinds: [kinds.manifest] }).filters).toEqual([{ kinds: [kinds.manifest], '#t': ['wubl'], limit: 100 }]);
  });
});

describe('relay confinement', () => {
  const draft = [kinds.draft, alice.pk, 'sensitive'].join(':');
  const settings = validateSettings({ relays: [hub], privateRelays: [inbox], searchRelays: [remote] });

  it('only forwards exact public directory kinds across the Wasm number boundary', () => {
    const authors = [alice.pk];
    const publicLists = [kinds.profile, kinds.follows, kinds.relays];
    const malformed = [Number.NaN, Infinity, 0.5, 3.5, 2 ** 32 + kinds.relays, kinds.follows - 2 ** 32];
    const input = [{ authors, kinds: malformed }, { authors, kinds: [...publicLists, ...malformed, kinds.draft] }];
    expect(lookupFilters(input)).toEqual([{ authors, kinds: publicLists }]);
  });

  it('keeps private coordinates in a, A and q tags on the owner’s relays, before search or discovery', () => {
    const lookup = () => { throw Error('A private read must not discover public routes'); };
    for (const tag of ['a', 'A', 'q']) {
      const publication = alice.sign(unsigned(alice.pk, kinds.quote, [[tag, draft]]));
      expect(publicationRelays(publication, settings, lookup)).toEqual([inbox]);
      const filter: Filter = { authors: [alice.pk], search: 'private' };
      filter[`#${tag}`] = [draft];
      const filters = [filter];
      const plan = planReads({ filters, hints: [hub] }, ['global'], settings, alice.pk, lookup);
      expect([...plan.routes]).toEqual([[inbox, filters]]);
      expect([plan.trust(alice.pk), plan.trust(bob.pk)]).toEqual([1, 0]);
      expect(plan.includes(parseEvent(alice.sample('private')))).toBe(true);
      expect(() => planReads({ filters }, ['global'], settings, bob.pk, lookup)).toThrow('select the owner');
    }
    const erase = (k: string) => alice.sign(unsigned(alice.pk, kinds.deletion, [['k', k]]));
    expect(privatePublication(erase(String(kinds.preferences)))).toBe(true);
    expect(privatePublication(erase('31234.5'))).toBe(false);
    expect(privatePublication(erase(String(2 ** 32 + kinds.draft)))).toBe(false);
  });

  it('normalizes local addresses before checking hints and always honors explicit blocks', () => {
    const local = 'ws://127.0.0.1/';
    const hosts = ['ws://0177.1', 'wss://host.internal.', 'wss://[2001::1]', hub, remote, inbox];
    const restrict = { ...settings, blockedRelays: [remote, hub] };
    expect(relayPolicy(restrict)(hosts)).toEqual([inbox]);
    expect(relayPolicy({ ...restrict, relays: [local] })(hosts)).toEqual([local, inbox]);
    expect(relayPolicy({ ...restrict, allowPrivateHints: true, blockedRelays: [local, remote, hub] })(hosts))
      .toEqual(['wss://host.internal./', 'wss://[2001::1]/', inbox]);
  });
});
