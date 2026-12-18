import { expect, it } from 'vitest';
import { lastValueFrom, toArray } from 'rxjs';
import { coordinate, kinds, NostrClient, parseEvent, torrentIndex } from '../src/index.ts';
import { byReleaseName, parseReleaseName, releaseCategory, releaseName,
  type ReleaseNameFields, type ReleaseType } from '../src/naming.ts';
import { alice, bob, fakeRelay, hub, now } from './fixtures.ts';

const author = 'ab'.repeat(32);
const address = '33573:' + author + ':tram';
const rid = '0cbe640d1926';
const minimal = { artist: 'Sandwich', title: 'Late Tram Home' };

it('derives the label from the full address, rounds tempo and writes every facet in canonical order', () => {
  const name = releaseName(address, { ...minimal, bpm: 83.6, key: 'Am', format: 'FLAC', bits: 24, khz: 48 });
  expect(name).toBe('Sandwich-Late.Tram.Home-STEMS-84BPM-Am-FLAC-24BIT-48KHZ-WUBL-' + rid);
  expect(parseReleaseName(name)).toEqual({
    artist: 'Sandwich', title: 'Late.Tram.Home', type: 'stems', kind: kinds.stems, rid,
    bpm: 84, key: 'Am', format: 'FLAC', bits: 24, khz: 48,
  });
  expect(parseReleaseName('Sandwich-Tape.Wobble-PRESET-WUBL-9b10e2f6c3a5')).toEqual({
    artist: 'Sandwich', title: 'Tape.Wobble', type: 'preset', kind: kinds.preset, rid: '9b10e2f6c3a5',
  });
  expect(parseReleaseName('Sandwich-Late.Tram.Home-TRACK-84BPM-Am-FLAC-WUBL-0c4d7e9a1f28'))
    .toMatchObject({ type: 'track', kind: kinds.track, rid: '0c4d7e9a1f28', bpm: 84, key: 'Am' });
});

it('folds common accents, trims dots after clipping, and uses a stable fallback', () => {
  expect(releaseName(address, { artist: ' .Łódź Æsir--Øß. ', title: 'Szűrő..+_Å/🎹' }))
    .toBe('Lodz.AEsir.Oss-Szuro.+_A-STEMS-WUBL-' + rid);
  expect(releaseName(address, { artist: '♫ - .', title: '東京' })).toBe('Untitled-Untitled-STEMS-WUBL-' + rid);
  const name = releaseName(address, {
    artist: 'A'.repeat(200), title: 'a'.repeat(47) + '-truncated', bpm: 999, key: 'Dbm', format: 'AIFF', bits: 32, khz: 192,
  });
  expect(name.length).toBeLessThanOrEqual(200);
  expect(parseReleaseName(name)).toMatchObject({ artist: 'A'.repeat(48), title: 'a'.repeat(47), key: 'Dbm' });
  expect(releaseName(address, { ...minimal, key: 'C#m', khz: 8 })).toContain('-C#m-08KHZ-');
});

it('rejects malformed or ambiguous wire names without trying to sanitize them', () => {
  for (const prefix of [
    '', '-B-TRACK', 'A--TRACK', 'A-B', 'A-B-MANIFEST', 'A-B-track', 'A-B-TRACK-', 'A -B-TRACK',
    'A-Ｂ-TRACK', 'A-.-TRACK', 'A-B..C-TRACK', '.A-B-TRACK', 'A-B.-TRACK', 'A-../B-TRACK',
    'A'.repeat(49) + '-B-TRACK', 'A-' + 'B'.repeat(49) + '-TRACK', 'A'.repeat(201),
    'A-B-TRACK-1000BPM', 'A-B-TRACK-1.5BPM', 'A-B-TRACK-42bpm', 'A-B-TRACK-Hm', 'A-B-TRACK-B##m',
    'A-B-TRACK-M4A', 'A-B-TRACK-100BIT', 'A-B-TRACK-8KHZ', 'A-B-TRACK-128BPM-90BPM',
    'A-B-TRACK-A-120BPM', 'A-B-TRACK-MP3-FLAC', 'A-B-TRACK-44KHZ-16BIT', 'A-B-TRACK-24BIT-A',
  ]) expect(() => parseReleaseName(prefix + '-WUBL-' + rid), prefix).toThrow();
  for (const suffix of ['wubl-' + rid, 'WUBL', 'WUBL-' + rid.toUpperCase(), 'WUBL-' + rid + '\n',
    'WUBL-' + rid + '.torrent', 'WUBL-123', 'WUBL-' + rid.slice(1), 'WUBL-gcbe640d1926'])
    expect(() => parseReleaseName('A-B-SONG-' + suffix), suffix).toThrow();
});

it('rejects unsupported kinds and invalid or injected generator facets', () => {
  for (const bad of ['33573:bad:key', '33573:' + author + ':', '35129:' + author + ':device'])
    expect(() => releaseName(bad, minimal)).toThrow();
  for (const fields of [
    { bpm: NaN }, { bpm: -1 }, { bpm: 999.5 }, { key: 'Am-MIDI' }, { key: '120BPM' },
    { format: 'MP3-24BIT' }, { format: 'ogg' }, { bits: 24.5 }, { bits: 100 }, { khz: 1000 }, { khz: -1 },
  ]) expect(() => releaseName(address, { ...minimal, ...fields } as ReleaseNameFields)).toThrow();
});

it('narrows relay reads by kind and rid, then binds the verified event to an optional full coordinate', async () => {
  const signed = alice.sample('kick', now);
  const key = coordinate(signed);
  const name = releaseName(key, { artist: 'Alice', title: 'Kick' });
  const parsed = parseEvent(signed);
  const { rid } = parseReleaseName(name);
  const query = byReleaseName(name, key);
  expect(query.filters).toEqual([{ kinds: [33575], '#l': ['rid:' + rid] }]);
  expect(query.accept!(parsed)).toBe(true);
  expect(query.accept!(parseEvent(alice.sample('kick', now + 1)))).toBe(true);
  expect(query.accept!(parseEvent(bob.sample('kick')))).toBe(false);
  expect(byReleaseName(name.replace('-SAMPLE-', '-TRACK-')).accept!(parsed)).toBe(false);
  expect(byReleaseName(name, address).accept!(parsed)).toBe(false);
  expect(() => byReleaseName(name + '.zip')).toThrow();
  const forged = bob.sample('kick');
  forged.tags.find(t => t[1]?.startsWith('rid:'))![1] = 'rid:' + rid;
  const { io } = fakeRelay({ [hub]: [bob.sign(forged), signed] });
  const client = new NostrClient({ settings: { lookupRelays: [], relays: [hub] }, io });
  try {
    const changes = await lastValueFrom(client.discover(query).pipe(toArray()));
    expect(changes).toMatchObject([{ type: 'insert', row: { key } }, { type: 'relay', rejected: 1 }]);
  } finally { client.close(); }
});

it('maps all ten item types to matching NIP-35 and newznab categories', () => {
  const cases: [ReleaseType, boolean, boolean, string, number][] = [
    ['track', true, false, 'music,lossless', 3040], ['album', false, false, 'music', 3010],
    ['stems', true, false, 'wubl,stems', 3040], ['sample', false, false, 'wubl,samples', 3050],
    ['pack', true, true, 'wubl,samples', 3040], ['pack', false, false, 'wubl,pack', 3050],
    ['module', false, false, 'wubl,module', 3050], ['preset', false, false, 'wubl,preset', 3050],
    ['clip', false, false, 'wubl,clip', 3050], ['song', false, false, 'wubl,song', 3050],
    ['asset', false, false, 'wubl,asset', 3050],
  ];
  for (const [type, lossless, samplePack, tcat, newznab] of cases) {
    const item = kinds[type] + ':' + author + ':tram';
    const title = releaseName(item, minimal);
    expect(parseReleaseName(title)).toMatchObject({ type, kind: kinds[type] });
    const index = torrentIndex(author, {
      title, item, files: [{ path: 'example', size: 12 }], infoHash: 'ab'.repeat(20),
      ...releaseCategory(type, { lossless, samplePack }),
    });
    expect(index.tags).toContainEqual(['i', 'tcat:audio,' + tcat]);
    expect(index.tags).toContainEqual(['i', 'newznab:' + newznab]);
  }
  expect(releaseCategory('track')).toEqual({ category: 'music', lossless: false });
  expect(() => releaseCategory('asset', { samplePack: true })).toThrow();
});
