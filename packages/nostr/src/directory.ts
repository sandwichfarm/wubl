import {
  address, check, distinct, isHash, isRecord, kinds, limit, one, relayUrl, tag, tags, uint, unsigned, values, webUrl,
  type UnsignedEvent,
} from './wire.ts';
import { checkBundlePaths, readLocators } from './files.ts';

const domain = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::\d{1,5})?$/;

/** Blossom (BUD-11) authorisation for uploading specific blobs. It is never sent to relays. */
export function uploadPermit(pubkey: string, hashes: string[], expiration: number, servers: string[] = [], createdAt?: number) {
  const x = distinct(hashes);
  check(x.length > 0 && x.length <= limit.batch && x.every(h => isHash(h)), 'Invalid upload hashes');
  check(servers.every(s => domain.test(s)), 'Invalid upload server');
  check(Number.isSafeInteger(expiration) && expiration > 0, 'Invalid upload expiration');
  return unsigned(pubkey, kinds.upload, [['t', 'upload'], ['expiration', String(expiration)],
    ...x.map(h => ['x', h]), ...distinct(servers).map(s => ['server', s])], 'Upload wubl files', createdAt);
}

function readUploadPermit(e: UnsignedEvent) {
  check(one(e, 't') === 'upload' && e.tags.every(t => t.length === 2 && ['t', 'expiration', 'x', 'server'].includes(t[0]!)),
    'Invalid upload permit');
  const hashes = values(e, 'x'), servers = values(e, 'server');
  check(hashes.length > 0 && hashes.length <= limit.batch && hashes.every(h => isHash(h))
    && new Set(hashes).size === hashes.length, 'Invalid upload hashes');
  check(servers.every(s => domain.test(s)) && e.content.length <= 1024, 'Invalid upload permit');
  return { family: 'upload' as const, hashes, servers, expiration: uint(one(e, 'expiration'), 'expiration') };
}

export interface RelayList { read: string[]; write: string[] }
export const relays = (urls: Iterable<string>) => distinct(Array.from(urls, relayUrl).filter(u => u !== undefined));

export function relayList(pubkey: string, input: RelayList, createdAt?: number) {
  check([...input.read, ...input.write].every(url => relayUrl(url)), 'Invalid relay URL');
  const read = new Set(relays(input.read)), write = new Set(relays(input.write));
  const result = distinct([...read, ...write]).map(u =>
    read.has(u) && write.has(u) ? ['r', u] : ['r', u, read.has(u) ? 'read' : 'write']);
  return unsigned(pubkey, kinds.relays, result, '', createdAt);
}

export function relaySet(pubkey: string, urls: string[], purpose: 'wubl' | 'search' = 'wubl', createdAt?: number) {
  check(urls.every(url => relayUrl(url)), 'Invalid relay URL');
  const entries = relays(urls).map(u => ['relay', u]);
  return purpose === 'wubl'
    ? unsigned(pubkey, kinds.relaySet, [['d', 'wubl'], ...entries], '', createdAt)
    : unsigned(pubkey, kinds.searchRelays, entries, '', createdAt);
}

export function follows(pubkey: string, authors: string[], createdAt?: number) {
  check(authors.every(isHash), 'Invalid follow');
  return unsigned(pubkey, kinds.follows, distinct(authors).map(a => ['p', a]), '', createdAt);
}

function readProfile(e: UnsignedEvent) {
  const p: unknown = JSON.parse(e.content);
  check(isRecord(p), 'Invalid profile');
  const field = (k: string) => typeof p[k] === 'string' ? p[k] : undefined;
  return { family: 'profile' as const, name: field('name'), displayName: field('display_name'),
    about: field('about'), picture: webUrl(field('picture') ?? ''), nip05: field('nip05'),
    // Lightning addresses (NIP-57): a lud16 `name@domain`, or a lud06 bech32 LNURL. Untrusted until a zap resolves them.
    lud16: field('lud16'), lud06: field('lud06') };
}

export function readDirectory(e: UnsignedEvent, writing = false) {
  if (writing) {
    // A tolerant read must never silently turn malformed settings into a signed empty list.
    if (e.kind === kinds.relays) check(tags(e, 'r').every(([, url, mode]) => url && relayUrl(url)
      && (!mode || mode === 'read' || mode === 'write')), 'Invalid relay entry');
    if (e.kind === kinds.searchRelays || e.kind === kinds.relaySet)
      check(tags(e, 'relay').every(([, url]) => url && relayUrl(url)), 'Invalid relay URL');
    if (e.kind === kinds.servers) check(tags(e, 'server').every(([, url]) => url && webUrl(url, true)), 'Invalid server origin');
    if (e.kind === kinds.follows) check(tags(e, 'p').every(([, pk]) => isHash(pk)), 'Invalid follow');
  }
  switch (e.kind) {
    case kinds.relays: {
      const byMode = (mode: 'read' | 'write') => relays(tags(e, 'r').flatMap(([, url, usage]) =>
        url && (!usage || usage === mode) ? [url] : []));
      return { family: 'relays' as const, read: byMode('read'), write: byMode('write') };
    }
    case kinds.relaySet:
      return { family: 'relaySet' as const, d: one(e, 'd'), relays: relays(values(e, 'relay')) };
    case kinds.searchRelays:
      return { family: 'searchRelays' as const, relays: relays(values(e, 'relay')) };
    case kinds.follows:
      return { family: 'follows' as const, authors: distinct(values(e, 'p').filter(isHash)) };
    case kinds.servers:
      return { family: 'servers' as const, locators: readLocators(e).filter(l => l.transport === 'blossom') };
    case kinds.profile: return readProfile(e);
    case kinds.auth:
      check(!e.content && e.tags.length === 2 && e.tags.every(t => t.length === 2)
        && relayUrl(one(e, 'relay')) && one(e, 'challenge').length <= 4096, 'Invalid authentication challenge');
      return { family: 'auth' as const };
    case kinds.upload: return readUploadPermit(e);
    default: throw new Error('Unsupported directory event');
  }
}

export interface TorrentIndex {
  title: string;
  infoHash: string;
  item: string;
  files: { path: string; size: number }[];
  trackers?: string[];
  category: 'music' | 'music,lossless' | 'stems' | 'samples' | 'module' | 'preset' | 'song' | 'clip' | 'pack' | 'asset';
  lossless?: boolean;
}

/** NIP-35 x is a v1 infohash. It must never enter the file hash index. */
export function torrentIndex(pubkey: string, input: TorrentIndex, createdAt?: number) {
  const category = input.category;
  const music = category.startsWith('music');
  const lossless = category === 'music,lossless' || (input.lossless && ['stems', 'samples'].includes(category));
  const e = unsigned(pubkey, kinds.torrent, [
    ['title', input.title], ['x', input.infoHash], ['a', input.item],
    ['i', 'tcat:audio,' + (music ? '' : 'wubl,') + category], ['i', 'newznab:' + (lossless ? 3040 : music ? 3010 : 3050)],
    ...input.files.map(f => ['file', f.path, String(f.size)]), ...(input.trackers ?? []).map(t => ['tracker', t]),
  ], '', createdAt);
  readTorrent(e);
  return e;
}

export function readTorrent(e: UnsignedEvent) {
  const infoHash = one(e, 'x');
  check(/^[0-9a-f]{40}$/i.test(infoHash), 'Invalid BitTorrent infohash');
  const entries = tags(e, 'file').map(([, path, size]) => {
    check(path, 'Missing torrent path');
    return { path, size: uint(size, 'torrent file size') };
  });
  const items = values(e, 'a');
  for (const a of items) address(a);
  check(entries.length, 'Empty torrent');
  checkBundlePaths(entries.map(entry => entry.path), true);
  return { family: 'torrent' as const, title: one(e, 'title'), infoHash, entries, items, trackers: values(e, 'tracker') };
}

export function readGit(e: UnsignedEvent) {
  const repository = e.kind === kinds.repository || e.kind === kinds.state;
  const d = repository ? one(e, 'd') : undefined;
  const repositories = values(e, 'a').filter(a => a.startsWith('30617:'));
  if (!repository) check(repositories.length, 'Missing repository reference');
  for (const a of repositories) address(a);
  const euc = tags(e, 'r').find(t => t[2] === 'euc')?.[1];
  return { family: 'git' as const, d, name: tag(e, 'name'), repositories, euc, commit: tag(e, 'commit'),
    clones: tags(e, 'clone').flatMap(t => t.slice(1)), relays: relays(tags(e, 'relays').flatMap(t => t.slice(1))) };
}
