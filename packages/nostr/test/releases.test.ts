import { expect, it } from 'vitest';
import {
  album, availability, blossomServers, hash, kinds, parseEvent, tagManifest, torrentIndex, track, validateUnsigned,
  type TrackInput,
} from '../src/index.ts';
import { unsigned } from '../src/wire.ts';
import { alice, bob, hub } from './fixtures.ts';

const mp3 = hash('master'), flac = hash('archive');
const input: TrackInput = {
  d: 'home', title: 'Home', artist: 'K', album: 'Night Bus', duration: 183, track_number: 1,
  format: 'mp3', bitrate: '320kbps', released: '2026-12-16', language: 'zxx', genre: 'Lo-fi',
  audio: { x: mp3, url: 'https://blobs.example/' + mp3 + '.mp3', m: 'audio/mpeg', size: 23 },
  fallback: ['https://cdn.example/' + mp3],
  renditions: [{ x: flac, url: 'https://blobs.example/' + flac, m: 'audio/flac', size: 42 }],
  links: [{ marker: 'source', target: '33572:' + alice.pk + ':song' }],
  image: { url: 'https://blobs.example/cover.png' },
};

it('encodes an interoperable track, retains the project and checks every rendition', () => {
  const song = track(alice.pk, input);
  expect(song.tags).toEqual(expect.arrayContaining([['duration', '183'], ['x', mp3], ['t', 'music'],
    ['imeta', 'x ' + flac, 'm audio/flac', 'size 42', 'url ' + input.renditions![0]!.url]]));
  const parsed = parseEvent(alice.sign(song));
  expect(parsed.data).toMatchObject({
    type: 'track', artist: 'K', album: 'Night Bus', genre: 'Lo-fi', hashes: [mp3, flac], trackNumber: '1',
    files: [{ urls: [input.audio.url, input.fallback![0]] }, { urls: [input.renditions![0]!.url] }],
    links: [{ marker: 'source' }],
  });
  expect(() => track(alice.pk, { ...input, duration: 183.5 })).toThrow();
  expect(() => track(alice.pk, { ...input, audio: { ...input.audio, x: hash('other') } })).toThrow('rendition');
  expect(() => track(alice.pk, { ...input, audio: { ...input.audio, url: 'javascript:1' } })).toThrow('URL');
  expect(() => track(alice.pk, { ...input, renditions: [{ ...input.renditions![0]!, x: mp3 }] })).toThrow();
  expect(() => track(alice.pk, { ...input, renditions: [{ ...input.audio, size: 999 }] })).toThrow('Conflicting');
  song.tags.find(t => t[0] === 'imeta')!.push('url https://cdn.example/wrong');
  expect(() => parseEvent(alice.sign(song))).toThrow('Unbound');
});

it('retains existing unbound music metadata but produces no playable files and refuses to publish it', () => {
  const e = unsigned(alice.pk, 36787, [['d', 'Track #1'], ['title', 'One'], ['t', 'music'], ['url', 'https://stream.example/']]);
  expect(parseEvent(alice.sign(e)).data).toMatchObject({ title: 'One', files: [] });
  expect(() => validateUnsigned(e)).toThrow();
});

it('allows music releases with a license tag and no corresponding label', () => {
  const e = track(alice.pk, { ...input, license: 'CC-BY-SA-4.0' });
  e.tags = e.tags.filter(t => !t[1]?.startsWith('license:'));
  expect(parseEvent(alice.sign(e)).data).toMatchObject({ license: 'CC-BY-SA-4.0' });
});

it('treats a malformed legacy split as absent and rejects it on new releases', () => {
  const split = ['zap', alice.pk, hub, '0x10'];
  const legacy = unsigned(alice.pk, kinds.track, [['d', 'home'], ['title', 'Home'], split]);
  expect(parseEvent(alice.sign(legacy)).data).toMatchObject({ splits: [] });
  const e = track(alice.pk, { ...input, description: 'Midnight', publishedAt: 123 });
  expect(parseEvent(alice.sign(e)).data).toMatchObject({ description: 'Midnight', publishedAt: 123, alt: 'Music track: Home by K' });
  e.tags.push(split);
  expect(() => validateUnsigned(e)).toThrow('zap');
});

it('round trips releases and playlists in authored order and rejects inconsistent totals', () => {
  const tracks = ['36787:' + bob.pk + ':intro', '36787:' + alice.pk + ':home'];
  const common = { title: 'Night Bus', d: 'night-bus', tracks, artist: 'K', released: '2026-12-16' };
  const lp = album(alice.pk, common);
  expect(parseEvent(alice.sign(lp)).data).toMatchObject({ tracks, releaseType: 'album', artist: 'K' });
  const list = album(alice.pk, { ...common, releaseType: 'playlist' });
  expect(list.tags).toContainEqual(['t', 'playlist']);
  expect(parseEvent(alice.sign(list)).data).toMatchObject({ tracks, releaseType: undefined });
  lp.tags.find(t => t[0] === 'total_tracks')![1] = '3';
  expect(() => parseEvent(alice.sign(lp))).toThrow('track count');
});

it('discovers a WUBL NIP-5D manifest without changing unrelated capability tags or executing HTML', () => {
  const x = hash('<html></html>');
  const raw = unsigned(alice.pk, kinds.manifest, [['d', 'kbd'], ['x', x], ['R', 'foo'], ['t', 'wubl-effect'],
    ['server', 'https://art.example']]);
  const manifest = tagManifest(raw, 'instrument');
  expect(manifest.tags).toContainEqual(['R', 'foo']);
  expect(raw.tags).toContainEqual(['t', 'wubl-effect']);
  expect(parseEvent(alice.sign(manifest)).data).toMatchObject({ family: 'manifest', title: 'kbd', hashes: [x], role: 'instrument' });
  expect(() => parseEvent(alice.sign(raw))).toThrow('wubl manifest');
  expect(() => tagManifest({ ...raw, tags: [...raw.tags, ['via', 'ftp', 'bad']] }, 'effect')).toThrow();
  const e = blossomServers(alice.pk, ['https://example.org']);
  expect(parseEvent(alice.sign(e)).data).toMatchObject({ family: 'servers', locators: [{ uri: 'https://example.org' }] });
  expect(() => blossomServers(alice.pk, ['https://example.org/path'])).toThrow();
});

it('keeps NIP-35 info hashes distinct from file x and validates transport ids', () => {
  const infoHash = 'f'.repeat(40);
  const target = '36787:' + alice.pk + ':home';
  const base = { infoHash, title: 'K-Home-TRACK', item: target, files: [{ path: 'music/home.mp3', size: 32 }] };
  const torrent = torrentIndex(alice.pk, { ...base, category: 'music', trackers: ['udp://tracker.example/announce'] });
  const files = [...base.files, { path: 'wubl-event.json', size: 1234 }, { path: 'Home.nfo', size: 155 }];
  const bundle = torrentIndex(alice.pk, { ...base, category: 'music', files });
  expect(parseEvent(alice.sign(bundle)).data).toMatchObject({ entries: files });
  for (const path of ['../file', 'Music', 'Home.NFO']) {
    expect(() => torrentIndex(alice.pk, { ...base, category: 'music', files: [...files, { path, size: 1 }] })).toThrow();
  }
  expect(torrent.tags).toContainEqual(['i', 'newznab:3010']);
  expect(parseEvent(alice.sign(torrent)).data).toMatchObject({ family: 'torrent', infoHash, items: [target] });
  expect(torrentIndex(alice.pk, { ...base, category: 'stems', lossless: true }).tags).toContainEqual(['i', 'newznab:3040']);
  expect(torrentIndex(alice.pk, { ...base, category: 'song' }).tags).toContainEqual(['i', 'newznab:3050']);
  expect(() => torrentIndex(alice.pk, { ...base, infoHash: flac, category: 'music' })).toThrow('infohash');
  const d = 'bittorrent:' + infoHash;
  const locator = { transport: 'bittorrent' as const, uri: 'magnet:?xt=urn:btih:' + infoHash };
  const ad = availability(alice.pk, { d, hashes: [flac], locators: [locator] });
  expect(() => availability(alice.pk, { d: 'bittorrent:' + infoHash.toUpperCase(), hashes: [flac], locators: [locator] })).not.toThrow();
  expect(parseEvent(alice.sign(ad)).data).toMatchObject({ family: 'availability', d, hashes: [flac] });
  expect(() => availability(alice.pk, { d: 'bittorrent:' + '1'.repeat(40), hashes: [flac], locators: [locator] })).toThrow();
  expect(() => availability(alice.pk, { d: 'usenet:' + mp3, hashes: [flac],
    locators: [{ transport: 'usenet', uri: 'blossom:' + flac + '.nzb' }] })).toThrow();
});

it('reads repository metadata, patches and profile fields as inert values', () => {
  const repo = unsigned(alice.pk, kinds.repository, [['d', 'piano'], ['name', 'felt'], ['r', 'f'.repeat(40), 'euc'],
    ['relays', hub], ['clone', 'https://git.example/piano.git']]);
  const parsed = parseEvent(alice.sign(repo));
  expect(parsed.data).toMatchObject({ family: 'git', name: 'felt', euc: 'f'.repeat(40), relays: [hub] });
  const pr = unsigned(bob.pk, kinds.pullRequest, [['a', parsed.key], ['commit', 'a'.repeat(40)]], 'improvement');
  expect(parseEvent(bob.sign(pr)).data).toMatchObject({ repositories: [parsed.key] });
  expect(() => parseEvent(alice.sign(unsigned(alice.pk, kinds.patch, [])))).toThrow('repository');
  const profile = unsigned(alice.pk, 0, [], '{"name":"Keys","about":42,"picture":"javascript:1"}');
  expect(parseEvent(alice.sign(profile)).data).toMatchObject({ name: 'Keys', picture: undefined, about: undefined });
  expect(() => parseEvent(alice.sign(unsigned(alice.pk, 65535, [])))).toThrow('Unsupported');
});

/** Tags every track in a December 2026 sample of 100 tracks by the largest nostr music store carried, and the arity it wrote them with. */
const STORE_TRACK = { d: 2, title: 2, artist: 2, url: 2, audio: 3, duration: 2, t: 2, alt: 2, image: 2, album: 2, released: 2, format: 2, access_mode: 2, a: 2, client: 2 };
const STORE_ALBUM = { d: 2, title: 2, t: 2, alt: 2, artist: 2, a: 2, released: 2, published_at: 2, image: 2, total_tracks: 2, release_type: 2, description: 2, client: 2 };

it('writes a single the way music stores write theirs, and names every encoding as a filterable facet', () => {
  const single = 'night-bus-single', coord = '34139:' + alice.pk + ':' + single;
  const t = track(alice.pk, { ...input, access_mode: 'free', client: 'wubl', image: { url: 'https://blobs.example/' + flac + '.png', x: flac },
    links: [...input.links!, { target: coord }] });
  for (const [name, arity] of Object.entries(STORE_TRACK)) expect(t.tags.some(x => x[0] === name && x.length >= arity), name).toBe(true);
  expect(t.tags).toEqual(expect.arrayContaining([['audio', input.audio.url, 'audio/mpeg'], ['audio', input.renditions![0]!.url, 'audio/flac'],
    ['l', 'format:mp3', 'wubl'], ['l', 'format:flac', 'wubl'], ['access_mode', 'free']]));
  expect(parseEvent(alice.sign(t)).data).toMatchObject({ formats: ['mp3', 'flac'], accessMode: 'free' });
  const lp = album(alice.pk, { d: single, title: 'Home', tracks: ['36787:' + alice.pk + ':home'], artist: 'K', released: '2026-12-16',
    releaseType: 'single', publishedAt: 1797379200, description: 'One song.', client: 'wubl', image: { url: 'https://blobs.example/c.png' } });
  for (const [name, arity] of Object.entries(STORE_ALBUM)) expect(lp.tags.some(x => x[0] === name && x.length >= arity), name).toBe(true);
  expect(lp.tags).toContainEqual(['alt', 'Album: Home by K']);
  const dropped = alice.sign({ ...t, tags: t.tags.filter(x => x[1] !== 'format:flac') });
  expect(() => parseEvent(dropped)).toThrow('format');
});

it('names encodings by their usual short name', async () => {
  const { audioFormat } = await import('../src/index.ts');
  expect(['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/flac', 'audio/ogg', 'audio/mp4', 'audio/aiff', 'audio/opus'].map(audioFormat))
    .toEqual(['mp3', 'wav', 'wav', 'flac', 'ogg', 'm4a', 'aiff', 'opus']);
});
