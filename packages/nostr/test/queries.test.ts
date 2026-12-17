import { naddrEncode, neventEncode, noteEncode } from 'nostr-tools/nip19';
import { expect, it } from 'vitest';
import {
  authorInfo, availabilityFor, batches, browse, byCoordinate, byHash, byPointer, byReleaseId, Catalog, contextFor,
  externalContext, forkFamily, handler, handlersFor, hash, item, kinds, matcher, modules, parseEvent, presetsFor, reaction,
  recommendation, related, relayHints, relayList, relaySet, releaseId, repositoryContext, tagManifest, validateFilters, validateUnsigned, type Filter,
} from '../src/index.ts';
import { unsigned } from '../src/wire.ts';
import { alice, bob, hub, now, remote } from './fixtures.ts';

const manifest = '35129:' + alice.pk + ':synth';
const repo = '30617:' + alice.pk + ':synth';
const module = '33570:' + alice.pk + ':poly';
const effect = 'wubl:device:delay';
const euc = 'a'.repeat(40);
const sample = parseEvent(alice.sample('felt', now, ['bpm:83', 'key:am', 'cat:keys']));
const synth = parseEvent(alice.sign(item(alice.pk, {
  type: 'module', d: 'poly', title: 'Poly', role: 'instrument', implementations: [{ format: 'nip5d', ref: manifest, relay: hub }],
  source: { repository: repo, commit: 'b'.repeat(40), euc, relay: remote },
})));

it('asks for one narrow label group, then ANDs groups locally in the WUBL namespace', () => {
  const q = browse({ topics: ['wubl'], facets: [['key:am', 'key:c'], 'cat:keys'], bpm: [82, 86], since: now, until: now });
  expect(q.filters[0]).toMatchObject({ '#l': ['cat:keys'], '#t': ['wubl'] });
  expect(matcher(q)(sample)).toBe(true);
  expect(matcher(browse({ bpm: [84, 86] }))(sample)).toBe(false);
  expect(matcher(browse({ facets: ['cat:keys', 'key:c'] }))(sample)).toBe(false);
  const spoof = structuredClone(sample.event);
  spoof.tags.find(t => t[1] === 'cat:keys')![2] = 'other';
  expect(matcher(q)(parseEvent(alice.sign(spoof)))).toBe(false);
  expect(matcher(browse({ until: 0 }))(sample)).toBe(false);
  const catalog = new Catalog();
  catalog.ingest(sample.event);
  expect(catalog.query([{ until: 0 }])).toEqual([]);
  catalog.close();
  expect(() => browse({ bpm: [80, 130] })).toThrow();
  expect(() => browse({ facets: [[]] })).toThrow();
});

it('batches indexed filters and refuses empty or malformed values without broadening the request', () => {
  const keys = Array.from({ length: 205 }, (_, i) => hash(String(i)));
  expect(authorInfo([...keys, ...keys]).filters.map(f => f.authors?.length)).toEqual([100, 100, 5]);
  expect(byHash(keys, true).filters[2]).toEqual({ kinds: [33578], '#x': keys.slice(200) });
  expect(matcher(browse({ authors: [] }))(sample)).toBe(false);
  expect(() => batches(keys, 0)).toThrow();
  expect(() => byHash(['not-a-hash'])).toThrow();
  for (const f of [{ '#title': ['x'] }, { '#l': [7] }, { search: ' ' }, { since: -1 }, { ids: ['short'] },
    { kinds: [65536] }, { authors: [] }, { limit: 1.5 }]) expect(() => validateFilters([f as Filter])).toThrow();
});

it('checks file hashes and the actual address-derived release id even after the relay matches', () => {
  const x = hash('felt'), rid = releaseId(sample.key);
  expect(matcher(byHash([x]))(sample)).toBe(true);
  expect(byHash([hash('different')]).accept!(sample)).toBe(false);
  expect(matcher(byReleaseId(rid))(sample)).toBe(true);
  expect(matcher(byReleaseId(rid, synth.key))(sample)).toBe(false);
  expect(byReleaseId(rid).accept!(synth)).toBe(false);
  expect(() => byReleaseId('abcdef')).toThrow();
  const a = availabilityFor(sample, bob.pk);
  expect(a.inboxes).toEqual([alice.pk]);
  expect(a.filters).toEqual([{ kinds: [33578], '#x': [x] }, { kinds: [33578], '#a': [sample.key] },
    { kinds: [10063], authors: [bob.pk, alice.pk] }]);
  const r = parseEvent(bob.sign(reaction(bob.pk, sample.event)));
  expect(availabilityFor(r).filters).toHaveLength(2);
  expect(contextFor(r).filters).toHaveLength(3);
  expect(contextFor(sample).filters).toContainEqual({ kinds: [kinds.report], '#x': [x] });
});

it('decodes NIP-19 pointers, preserving embedded colons and kind zero, without trusting arbitrary hints', () => {
  const pointer = naddrEncode({ kind: 30078, pubkey: alice.pk, identifier: 'prefs:music', relays: [hub] });
  expect(byPointer('nostr:' + pointer)).toMatchObject({
    filters: [{ authors: [alice.pk], kinds: [30078], '#d': ['prefs:music'], limit: 1 }], private: true, hints: [hub],
  });
  const e = neventEncode({ id: sample.event.id, author: alice.pk, kind: kinds.sample, relays: [hub] });
  expect(matcher(byPointer(e))(sample)).toBe(true);
  expect(byPointer(neventEncode({ id: sample.event.id, kind: 0 })).filters[0]?.kinds).toEqual([0]);
  expect(byPointer(noteEncode(sample.event.id)).filters).toEqual([{ ids: [sample.event.id] }]);
  expect(byCoordinate('10002:' + alice.pk + ':').filters[0]).not.toHaveProperty('#d');
  expect(byCoordinate(sample.key).accept!(synth)).toBe(false);
  expect(() => byCoordinate('7:' + alice.pk + ':')).toThrow();
  expect(() => byPointer('nostr:bogus')).toThrow();
  expect(relayHints(synth)).toEqual([hub, remote]);
});

it('finds both module representations, binds presets to the actual module and distinguishes relationship markers', () => {
  const bare = parseEvent(alice.sign(tagManifest(unsigned(alice.pk, kinds.manifest, [['d', 'synth'], ['x', hash('html')]]), 'effect')));
  expect(matcher(modules())(synth)).toBe(true);
  expect(matcher(modules('instrument'))(synth)).toBe(true);
  expect(matcher(modules('instrument'))(bare)).toBe(false);
  expect(matcher(modules('effect'))(bare)).toBe(true);
  expect(matcher(related(manifest))(synth)).toBe(true);
  expect(matcher(related(manifest, ['impl']))(synth)).toBe(true);
  expect(matcher(related(manifest, ['fork']))(synth)).toBe(false);
  for (const target of [module, manifest, effect]) {
    const preset = parseEvent(bob.sign(item(bob.pk, {
      type: 'preset', role: 'instrument', title: 'Warm', d: 'warm', params: hash('[]'),
      preset: { format: 'wubl.preset/1', params: {}, module: target },
    })));
    expect(matcher(presetsFor(module, manifest, effect))(preset)).toBe(true);
    expect(presetsFor('wubl:device:other').accept!(preset)).toBe(false);
  }
  expect(() => presetsFor(sample.key)).toThrow();
  expect(() => presetsFor('wubl:device:')).toThrow();
  expect(() => externalContext('https://bad.example')).toThrow();
  expect(externalContext(effect).filters[1]).toEqual({ kinds: [17], '#i': [effect] });
});

it('looks up repository state, contributions and fork families using indexed tags and verifies euc markers', () => {
  const q = matcher(repositoryContext(repo));
  expect(q(synth)).toBe(true);
  if (synth.data.family !== 'item') throw Error('Expected module');
  expect(byPointer(synth.data.source!).filters).toEqual(byCoordinate(repo).filters);
  for (const kind of [30617, 30618]) expect(q(parseEvent(alice.sign(unsigned(alice.pk, kind, [['d', 'synth']]))))).toBe(true);
  for (const kind of [1617, 1618]) expect(q(parseEvent(bob.sign(unsigned(bob.pk, kind, [['a', repo]]))))).toBe(true);
  expect(matcher(forkFamily(euc))(synth)).toBe(true);
  const misleading = alice.sign(unsigned(alice.pk, 30617, [['d', 'synth'], ['r', euc, 'unrelated']]));
  expect(matcher(forkFamily(euc))(parseEvent(misleading))).toBe(false);
  expect(() => repositoryContext(module)).toThrow();
  expect(() => forkFamily('a'.repeat(12))).toThrow();
});

it('discovers matching handler declarations and recommendations without evaluating their routes', () => {
  const app = parseEvent(alice.sign(handler(alice.pk, 'https://example.org/#nostr=<bech32>')));
  const recommendationEvent = parseEvent(bob.sign(recommendation(bob.pk, 33574, app.key, hub)));
  expect(matcher(handlersFor(33574))(app)).toBe(true);
  expect(matcher(handlersFor(33574))(recommendationEvent)).toBe(true);
  expect(matcher(handlersFor(33573))(recommendationEvent)).toBe(false);
  expect(() => handlersFor(-1)).toThrow();
});

it('refuses to accidentally erase a relay list with a malformed URL, while skipping bad incoming hints', () => {
  expect(() => relayList(alice.pk, { read: ['https://example.org'], write: [] })).toThrow();
  expect(() => relaySet(alice.pk, ['wss://name:secret@example.org'])).toThrow();
  const e = relayList(alice.pk, { read: [hub], write: [hub] });
  e.tags.push(['r', 'wss://secret:user@example.org'], ['r', 'invalid']);
  expect(parseEvent(alice.sign(e)).data).toEqual({ family: 'relays', read: [hub], write: [hub] });
  for (const [kind, t] of [[10002, ['r', hub, 'broken']], [10007, ['relay', 'file:///path']],
    [10063, ['server', 'https://name:password@host/']], [3, ['p', 'wrong']]] as const) {
    const template = unsigned(alice.pk, kind, [[...t]]);
    expect(() => validateUnsigned(template)).toThrow('Invalid');
  }
  expect(() => validateUnsigned(e)).toThrow('Invalid');
});
