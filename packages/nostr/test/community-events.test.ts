import { expect, it } from 'vitest';
import { readDirectory } from '../src/directory.ts';
import {
  adaptPreset, album, availability, Catalog, file, hash, interfaceHash, item, kinds, parseEvent, readTreeRef,
  readUnlisted, treeTag, type ItemInput, type Preset,
} from '../src/index.ts';
import { unsigned } from '../src/wire.ts';
import { alice, bob, hub, now } from './fixtures.ts';

const manifest = [kinds.manifest, alice.pk, 'flange'].join(':');

it('keeps NIP-5D discovery separate from directory events and tolerates a manifest with no role', () => {
  const event = unsigned(alice.pk, kinds.manifest, [['d', 'flange'], ['x', hash('html')], ['t', 'wubl']]);
  expect(() => readDirectory(event)).toThrow('Unsupported directory event');
  expect(parseEvent(alice.sign(event)).data).toMatchObject({ family: 'manifest', role: undefined });
  const listing: ItemInput = {
    d: 'flange', type: 'module', title: 'Flange', role: 'effect', implementations: [{ format: 'nip5d', ref: manifest }],
  };
  const withoutRepo = parseEvent(alice.sign(item(alice.pk, listing)));
  expect(withoutRepo.data).toMatchObject({ role: 'effect', firstParty: true });
  const repository = [kinds.repository, alice.pk, 'dsp'].join(':');
  const source = { repository, commit: 'a'.repeat(40), euc: 'b'.repeat(40) };
  const withRepo = parseEvent(alice.sign(item(alice.pk, { ...listing, source })));
  expect(withRepo.data).toMatchObject({ source: expect.stringMatching(/^nostr:\/\/naddr1/) });
});

it('keeps explicit preset bindings unique for both bundled and published modules', () => {
  const params = [{ id: 'depth', min: 0, max: 1 }, { id: 'feedback', min: 0, max: 1 }];
  const binding = (module: string): Preset => ({ format: 'wubl.preset/1', module, params: { depth: 0.4 } });
  const preset: ItemInput = {
    type: 'preset', role: 'effect', title: 'Soft', d: 'soft', params: interfaceHash(params), preset: binding(manifest),
    links: [{ target: manifest, marker: 'module' }],
  };
  const published = item(alice.pk, preset);
  expect(published.tags.filter(t => t[0] === 'a')).toHaveLength(1);
  const module = 'wubl:device:delay';
  const bundled = item(alice.pk, { ...preset, links: [], external: [module], preset: binding(module) });
  expect(bundled.tags.filter(t => t[0] === 'i')).toEqual([['i', module]]);
  expect(adaptPreset(binding(manifest), preset.params, params)).toEqual({ changed: false, values: { depth: 0.4 }, ignored: [] });
});

it('orders parameter IDs by code unit and allows a sort to compare a tuple with itself', () => {
  // Engines choose their own comparison sequence. A comparator must be reflexive
  // even when a native sort never compares equal IDs in this particular input.
  class CheckedList<T> extends Array<T> {
    override sort(compare?: (a: T, b: T) => number) {
      if (compare) for (const entry of this) expect(compare(entry, entry)).toBe(0);
      return super.sort(compare);
    }
  }
  const params = new CheckedList({ id: 'z', min: 0, max: 1 }, { id: 'Ω', min: -1, max: 2 }, { id: 'Z', min: 0, max: 3 });
  const canonical = [['Z', 0, 3, '', 0], ['z', 0, 1, '', 0], ['Ω', -1, 2, '', 0]];
  expect(interfaceHash(params)).toBe(hash(JSON.stringify(canonical)));
});

it('preserves release time, contributor and split semantics on signed items and their public hints', () => {
  const publication = item(alice.pk, {
    type: 'sample', subtype: 'one-shot', title: 'Snare', d: 'snare', expiration: now + 3600,
    contributors: [{ pubkey: bob.pk, role: 'drums' }], splits: [{ pubkey: alice.pk, relay: hub, weight: 1 }],
    files: [file('snare', { m: 'audio/wav', role: 'sample' })],
  }, now);
  publication.tags.push(['content-warning'], ['zap', bob.pk, hub], ['p', 'malformed']);
  const entry = parseEvent(alice.sign(publication), now);
  expect(entry.data).toMatchObject({
    expiration: now + 3600, warning: '', contributors: [{ pubkey: bob.pk, role: 'drums' }],
    splits: [{ pubkey: alice.pk, relay: hub, weight: 1 }],
  });
  const server = 'https://files.example';
  const event = availability(alice.pk, {
    d: 'blossom:0123456789ab', hashes: [hash('snare')],
    locators: [{ transport: 'https', uri: server + '/' }, { transport: 'blossom', uri: server }],
  });
  expect(parseEvent(alice.sign(event)).data).toMatchObject({ withdrawn: false });
});

it('reads plain playlists and distinguishes local composition types without broadening public discovery', () => {
  const catalog = new Catalog();
  const track = [kinds.track, bob.pk, 'take'].join(':');
  const playlist = album(alice.pk, { title: 'Mix', d: 'mix', tracks: [track], releaseType: 'playlist' });
  expect(catalog.ingest(alice.sign(playlist))?.data).toMatchObject({ tracks: [track] });
  const external = unsigned(bob.pk, kinds.album, [
    ['title', 'Set'], ['d', 'set'], ['t', 'playlist'], ['a', track], ['zap', bob.pk, hub],
  ]);
  expect(catalog.ingest(bob.sign(external))?.data).toMatchObject({ splits: [{ pubkey: bob.pk, weight: 1 }] });
  const song = item(alice.pk, {
    type: 'song', title: 'Template', subtype: 'template', d: 'template',
    files: [file('{}', { role: 'project', path: 'project.json', m: 'application/vnd.wubl.project+json' })],
  });
  const stems = item(alice.pk, {
    type: 'stems', title: 'Live', d: 'live',
    files: [file('dry', { role: 'stem', path: 'dry.wav', m: 'audio/wav', part: 'drums' })],
  });
  for (const e of [song, stems]) expect(catalog.ingest(alice.sign(e))).toBeDefined();
  expect(catalog.query([{ '#t': ['wubl'] }])).toHaveLength(3);
  catalog.close();
});

it('accepts only Blossom origins on an encrypted song reference and drops incomplete tree tags', () => {
  expect(readTreeRef({ tags: [['via', 'hashtree']] })).toBeUndefined();
  const event = unsigned(alice.pk, kinds.song, [
    ['d', 'c'.repeat(32)], treeTag({ root: hash('song'), encrypted: true }), ['alt', 'Private link'],
    ['server', 'https://files.example/'], ['server', 'https://files.example/secret'],
  ]);
  expect(readUnlisted(event).servers).toEqual(['https://files.example']);
  event.tags.push(['title', 'Leaked title']);
  expect(() => readUnlisted(event)).toThrow('Not an unlisted song');
});

it('never promotes a substituted HTTPS directory to a private song’s Blossom server list', () => {
  const root = hash('private song');
  const event = unsigned(alice.pk, kinds.song, [
    ['d', 'd'.repeat(32)], treeTag({ root, encrypted: true }), ['alt', 'Private link'], ['server', 'https://files.example/'],
  ]);
  // The unsigned reader also accepts caller-owned tags. Model a mutable locator
  // that changes when its version is read, between tree and server discovery.
  const via = event.tags[1]!;
  const version = via[3]!;
  Object.defineProperty(via, 3, {
    get() {
      via[1] = 'https';
      via[2] = 'https://other.example/';
      return version;
    },
  });
  expect(readUnlisted(event)).toMatchObject({ tree: { root, encrypted: true }, servers: ['https://files.example'] });
});
