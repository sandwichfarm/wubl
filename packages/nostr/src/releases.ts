import { address, check, copyUnsigned, distinct, isHash, kinds, one, releaseId, tag, tags, uint, unsigned, values, webUrl, type UnsignedEvent } from './wire.ts';
import { fileTag, locatorTag, parseFile, readFiles, readLocators, type FileRef, type Locator } from './files.ts';
import { metadata, readMetadata, type Details } from './metadata.ts';

export type Rendition = Pick<FileRef, 'x' | 'size' | 'm'> & { url: string };
export type TrackInput = Details & {
  artist: string; audio: Rendition; duration: number; fallback?: string[]; renditions?: Rendition[];
  album?: string; track_number?: number; genre?: string; language?: string; released?: string; format?: string; bitrate?: string;
  /** `free` unless the track is paid for; music clients that sell tracks write it on every track. */
  access_mode?: string; client?: string;
};
export function track(pubkey: string, input: TrackInput, createdAt?: number) {
  const { audio, artist, duration } = input;
  const all = [audio, ...input.renditions ?? []];
  const result = metadata(pubkey, kinds.track, input, ['music'], distinct(all.map(r => 'format:' + audioFormat(r.m))),
    'Music track: ' + input.title + ' by ' + artist);
  result.push(['artist', artist], ['url', audio.url], ['x', audio.x], ['m', audio.m],
    ['size', String(audio.size)], ['duration', String(duration)], ...all.map(r => ['audio', r.url, r.m]));
  for (const key of ['album', 'track_number', 'genre', 'language', 'released', 'format', 'bitrate', 'access_mode', 'client'] as const)
    if (input[key] !== undefined) result.push([key, String(input[key])]);
  for (const fallback of input.fallback ?? []) result.push(['fallback', fallback]);
  for (const { url, x, m, size } of input.renditions ?? []) result.push(fileTag({ x, m, size, urls: [url] }, 'imeta'));
  const e = unsigned(pubkey, kinds.track, result, input.description, createdAt);
  readRelease(e, true);
  return e;
}

export type AlbumInput = Details & { tracks: string[]; artist?: string; released?: string; client?: string;
  releaseType?: 'single' | 'album' | 'ep' | 'compilation' | 'playlist' };
export function album(pubkey: string, input: AlbumInput, createdAt?: number) {
  const playlist = input.releaseType === 'playlist';
  const alt = playlist || !input.artist ? 'Playlist: ' + input.title : 'Album: ' + input.title + ' by ' + input.artist;
  const result = metadata(pubkey, kinds.album, input, [playlist ? 'playlist' : 'album'], [], alt);
  if (!playlist) result.push(['release_type', input.releaseType ?? 'album']);
  if (input.artist) result.push(['artist', input.artist]);
  if (input.description) result.push(['description', input.description]);
  if (input.client) result.push(['client', input.client]);
  if (input.released) result.push(['released', input.released]);
  result.push(['total_tracks', String(input.tracks.length)], ...input.tracks.map(a => ['a', a]));
  const e = unsigned(pubkey, kinds.album, result, input.description, createdAt);
  readRelease(e, true);
  return e;
}

/** An audio MIME type as the short encoding name tracks are filtered by (`#l: ["format:flac"]`): `audio/mpeg` is `mp3`. */
const FORMATS: Record<string, string> = { mpeg: 'mp3', mp3: 'mp3', 'x-wav': 'wav', wave: 'wav', 'x-flac': 'flac', mp4: 'm4a', 'x-m4a': 'm4a', 'x-aiff': 'aiff', webm: 'webm' };
export function audioFormat(mime: string): string {
  const sub = mime.toLowerCase().split(';')[0]!.trim().replace(/^audio\//, '');
  return FORMATS[sub] ?? sub.replace(/^x-/, '');
}

/** De facto tracks may not name the bytes. Keep their metadata, never pass unbound URLs to resolution. */
export function readRelease(e: UnsignedEvent, writing = false) {
  const strict = writing || values(e, 't').includes('wubl');
  const meta = readMetadata(e, strict);
  const files: FileRef[] = [];
  const artist = tag(e, 'artist');
  const tracks = values(e, 'a').filter(a => a.startsWith('36787:'));
  if (e.kind === kinds.track) {
    if (strict) {
      check(artist && meta.topics.includes('music') && meta.duration !== undefined, 'Incomplete track');
      one(e, 'x'); one(e, 'm'); one(e, 'size'); one(e, 'artist');
      check(webUrl(one(e, 'url')), 'Invalid track URL');
    }
    const add = (file?: FileRef, extra = false) => {
      if (strict) {
        const urls = extra ? file?.urls : file?.urls?.slice(0, 1);
        check(file && urls?.length && urls.every(url => file.x === new URL(url).pathname.split('/').at(-1)?.split('.')[0])
          && file.m.startsWith('audio/'), 'Unbound track rendition');
      }
      if (file?.urls?.length && file.m.startsWith('audio/')) {
        check(files.every(f => f.x !== file.x || f.size === file.size), 'Conflicting rendition sizes');
        files.push(file);
      }
    };
    add(parseFile(['file', ...['x', 'm', 'size', 'url'].flatMap(k => tag(e, k) ? [k + ' ' + tag(e, k)] : []),
      ...values(e, 'fallback').map(u => 'url ' + u)]));
    for (const t of tags(e, 'imeta')) add(parseFile(t), true);
  } else {
    check(meta.topics.some(t => ['album', 'playlist'].includes(t)), 'Invalid release type');
    if (strict) {
      check(tracks.length > 0 && uint(one(e, 'total_tracks'), 'track count') === tracks.length, 'Incorrect track count');
      if (meta.topics.includes('album')) one(e, 'release_type');
    }
  }
  const formats = meta.facets.filter(f => f.startsWith('format:')).map(f => f.slice(7));
  if (strict && e.kind === kinds.track && formats.length) check(files.every(f => formats.includes(audioFormat(f.m))), 'Missing format facet');
  return { family: 'release' as const, type: e.kind === kinds.track ? 'track' as const : 'album' as const,
    ...meta, files, formats, accessMode: tag(e, 'access_mode'), artist, tracks, hashes: files.map(f => f.x), released: tag(e, 'released'),
    genre: tag(e, 'genre'), album: tag(e, 'album'), releaseType: tag(e, 'release_type'),
    format: tag(e, 'format'), language: tag(e, 'language'), bitrate: tag(e, 'bitrate'), trackNumber: tag(e, 'track_number') };
}

/** Add the two WUBL topics to an unsigned NIP-5D manifest without rebuilding its capability tags. */
export function tagManifest(input: UnsignedEvent, role: 'instrument' | 'effect') {
  const e = copyUnsigned(input);
  check(e.kind === kinds.manifest && !tags(e, 'via').length && !tags(e, 'file').length, 'Expected a NIP-5D manifest');
  e.tags = e.tags.filter(t => t[0] !== 't' || !['wubl', 'wubl-instrument', 'wubl-effect'].includes(t[1]!));
  e.tags.push(['t', 'wubl'], ['t', 'wubl-' + role]);
  readManifest(e);
  return copyUnsigned(e);
}

/** A listing for discovery only. Execution and quarantine stay with the host's NIP-5D resolver. */
export function readManifest(e: UnsignedEvent) {
  const x = one(e, 'x');
  const d = one(e, 'd');
  const topics = values(e, 't');
  check(isHash(x) && topics.includes('wubl'), 'Expected a wubl manifest');
  return { family: 'manifest' as const, d, title: tag(e, 'title') ?? d, topics, hashes: [x],
    role: topics.includes('wubl-effect') ? 'effect' : topics.includes('wubl-instrument') ? 'instrument' : undefined,
    locators: readLocators(e).filter(l => l.transport === 'blossom') };
}

export interface Availability {
  d: string;
  hashes: string[];
  locators: Locator[];
  items?: string[];
  files?: FileRef[];
  expiration?: number;
  note?: string;
}
export function availability(pubkey: string, input: Availability, createdAt?: number) {
  const result = [['d', input.d], ...distinct(input.hashes).map(x => ['x', x]), ...input.locators.map(locatorTag),
    ...input.items?.map(a => ['a', a]) ?? [], ...input.files?.map(f => fileTag(f)) ?? [],
    ['alt', 'Availability: ' + input.hashes.length + ' files over ' + input.d.split(':')[0]]];
  if (input.expiration !== undefined) result.push(['expiration', String(input.expiration)]);
  const e = unsigned(pubkey, kinds.availability, result, input.note, createdAt);
  readAvailability(e);
  return e;
}

export function readAvailability(e: UnsignedEvent) {
  const d = one(e, 'd');
  one(e, 'alt');
  const { files, hashes } = readFiles(e, true);
  const locators = readLocators(e);
  const items = values(e, 'a');
  for (const a of items) address(a);
  const [transport, id] = d.split(':');
  check(id && /^(https|blossom|ipfs|usenet|bittorrent):[^:\s]+$/.test(d), 'Invalid availability id');
  if (transport === 'https' || transport === 'blossom') {
    check(/^[0-9a-f]{12}$/.test(id) && (!items.length || items.some(a => releaseId(a) === id)), 'Wrong availability release id');
  }
  if (transport === 'usenet') check(isHash(id), 'Invalid NZB hash');
  if (transport === 'bittorrent') check(/^([0-9a-f]{40}|1220[0-9a-f]{64}|[A-Z2-7]{32})$/i.test(id), 'Invalid torrent id');
  check(!hashes.length || locators.some(l => {
    if (l.transport !== transport) return false;
    if (transport === 'ipfs') return l.uri === 'ipfs://' + id;
    if (transport === 'usenet' && l.uri.startsWith('blossom:')) return l.uri.startsWith('blossom:' + id + '.nzb');
    if (transport === 'bittorrent') return new URL(l.uri).searchParams.getAll('xt').some(x => x.split(':').at(-1)?.toLowerCase() === id.toLowerCase());
    return true;
  }), 'Missing availability locator');
  return { family: 'availability' as const, d, hashes, files, locators, items, withdrawn: !hashes.length };
}

export function blossomServers(pubkey: string, servers: string[], createdAt?: number) {
  check(servers.every(s => webUrl(s, true)), 'Expected Blossom origins');
  return unsigned(pubkey, kinds.servers, distinct(servers).map(s => ['server', s]), '', createdAt);
}
