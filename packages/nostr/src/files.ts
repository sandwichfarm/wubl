import {
  check, distinct, hash, isHash, isUInt, limit, tags, uint, utf8, values, webUrl,
  type UnsignedEvent,
} from './wire.ts';

export const transports = ['blossom', 'https', 'ipfs', 'bittorrent', 'usenet'] as const;
export type Transport = typeof transports[number];
export interface Locator {
  transport: Transport;
  uri: string;
  torrent?: string;
  group?: string;
}
export interface FileRef {
  x: string;
  size: number;
  m: string;
  path?: string;
  role?: string;
  part?: string;
  pcm?: string;
  dur?: number;
  rate?: number;
  ch?: number;
  bits?: number;
  frames?: number;
  'frame-size'?: number;
  cid?: string;
  urls?: string[];
  alt?: string;
  inline?: string | Uint8Array;
}

export function file(bytes: Uint8Array | string, info: Omit<FileRef, 'x' | 'size' | 'inline'>, inline = false): FileRef {
  const data = typeof bytes === 'string' ? utf8(bytes) : bytes;
  return { ...info, x: hash(data), size: data.byteLength, ...(inline ? { inline: bytes } : {}) };
}

export function jsonFile(name: string, value: unknown, role?: string): FileRef {
  return file(JSON.stringify(value), { m: 'application/vnd.wubl.' + name + '+json', path: name + '.json', role }, true);
}

export function verifyFile(ref: Pick<FileRef, 'x' | 'size'>, bytes: Uint8Array): boolean {
  return bytes.byteLength === ref.size && hash(bytes) === ref.x;
}

/** Caller supplies decoded, interleaved stereo, float32 little-endian 48 kHz PCM. */
export function verifyPCM(ref: FileRef, pcm: Uint8Array): boolean {
  return !!ref.pcm && pcm.byteLength % 8 === 0 && hash(pcm) === ref.pcm;
}

function safePath(path: string, sidecars: boolean): boolean {
  if (path.length > 4096 || /[\uD800-\uDFFF]/u.test(path) || path !== path.normalize('NFC')) return false;
  if (!sidecars && /^(wubl-events?\.json|[^/]*\.(nfo|par2))(\/|$)/i.test(path)) return false;
  return path.split('/').every(p => p && !/[<>:"\\|?*\x00-\x1f\x7f]/.test(p) && !/[. ]$/.test(p)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p) && utf8(p).length <= 255);
}

export const validPath = (path: string) => safePath(path, false);

/** Transport packages also carry sidecars. Keep them out of the signed item's file list. */
export function checkBundlePaths(paths: string[], sidecars = false) {
  // Sorting with a separator below all legal characters puts a file next to its first descendant.
  // Avoid allocating every possible directory prefix of a deeply nested index entry.
  const keys = paths.map(p => {
    check(safePath(p, sidecars), 'Unsafe path');
    return p.toLowerCase().replaceAll('/', '\0');
  }).sort();
  for (let i = 1; i < keys.length; i++) {
    const prev = keys[i - 1]!;
    check(keys[i] !== prev && !keys[i]!.startsWith(prev + '\0'), 'Duplicate path or file used as a directory');
  }
}

const extensions: Record<string, string> = {
  'audio/mpeg': 'mp3', 'audio/midi': 'mid', 'text/plain': 'txt', 'application/octet-stream': 'bin',
};
export function filePath(f: FileRef): string {
  const ext = extensions[f.m] ?? f.m.split(/[+/]/).at(-1)!;
  return f.path ?? f.x + '.' + (/^[a-z0-9]{1,12}$/.test(ext) ? ext : 'bin');
}

function checkPaths(files: FileRef[]) {
  checkBundlePaths(files.map(filePath));
  const sizes = new Map<string, number>();
  for (const f of files) {
    check(f.path || files.length === 1, 'Multiple files need paths');
    check(!sizes.has(f.x) || sizes.get(f.x) === f.size, 'Conflicting sizes for one hash');
    sizes.set(f.x, f.size);
  }
}

const strings = ['x', 'm', 'path', 'role', 'part', 'pcm', 'cid', 'alt'] as const;
const numbers = ['size', 'dur', 'ch', 'rate', 'bits', 'frames', 'frame-size'] as const;
export function fileTag(f: FileRef, name = 'file'): string[] {
  const entries = [...strings, ...numbers].flatMap(k => f[k] === undefined ? [] : [k + ' ' + f[k]]);
  return [name, ...entries, ...(f.urls ?? []).map(u => 'url ' + u)];
}

export function parseFile(t: string[]): FileRef | undefined {
  const fields = new Map<string, string>();
  const urls: string[] = [];
  for (const entry of t.slice(1)) {
    const split = entry.indexOf(' ');
    if (split === -1) continue;
    const k = entry.slice(0, split);
    const v = entry.slice(split + 1);
    if (k === 'url') {
      const url = webUrl(v);
      if (url) urls.push(url);
    } else if ([...strings, ...numbers].some(key => key === k)) {
      check(!fields.has(k), 'Duplicate file key');
      fields.set(k, v);
    }
  }
  const x = fields.get('x'), m = fields.get('m');
  if (!x || !m || !fields.has('size')) return;
  check(isHash(x) && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(m), 'Invalid hash or MIME type');
  const f: FileRef = { x, m, size: uint(fields.get('size'), 'file size') };
  for (const key of strings) if (fields.has(key)) f[key] = fields.get(key)!;
  for (const key of numbers) {
    const v = fields.get(key);
    if (v === undefined || key === 'size') continue;
    if (key === 'dur') {
      check(/^\d+(\.\d+)?$/.test(v) && Number.isFinite(Number(v)), 'Invalid duration');
      f.dur = Number(v);
    } else {
      f[key] = uint(v, key);
      check(f[key]! > 0, 'Invalid ' + key);
    }
  }
  if (f.role !== undefined) check(/^[a-z0-9-]+$/.test(f.role), 'Invalid file role');
  if (f.pcm !== undefined) check(isHash(f.pcm) && ['audio/wav', 'audio/flac', 'audio/aiff'].includes(m)
    && (f.rate ?? 48000) === 48000 && (f.ch ?? 2) === 2, 'Invalid PCM claim');
  if (urls.length) f.urls = distinct(urls);
  if (f.cid && !validCid(f.cid)) delete f.cid;
  return f;
}

function encode(bytes: Uint8Array) {
  check(bytes.length <= limit.inline, 'Inline file too large');
  return btoa(String.fromCharCode(...bytes));
}
export function inlineBytes(f: FileRef) {
  if (f.inline === undefined) return;
  return typeof f.inline === 'string' ? utf8(f.inline) : f.inline;
}

export function fileTags(files: FileRef[]): string[][] {
  const out = files.map(f => fileTag(f));
  const embedded = new Set<string>();
  for (const x of distinct(files.map(f => f.x))) out.push(['x', x]);
  for (const f of files) {
    const bytes = inlineBytes(f);
    if (!bytes) continue;
    check(bytes.length <= limit.inline && verifyFile(f, bytes), 'Invalid inline file');
    if (!embedded.has(f.x)) out.push(typeof f.inline === 'string'
      ? ['inline', f.x, 'utf8', f.inline] : ['inline', f.x, 'base64', encode(bytes)]);
    embedded.add(f.x);
  }
  return out;
}

/** A broken inline copy is a missing locator. Other verified locations are still usable. */
export function readFiles(e: UnsignedEvent, availability = false, writing = false) {
  const fileEntries = tags(e, 'file');
  const files = fileEntries.map(parseFile).filter(f => f !== undefined);
  if (writing) check(files.length === fileEntries.length, 'Incomplete file tag');
  const xs = values(e, 'x');
  check(xs.every(isHash) && xs.length === tags(e, 'x').length && xs.length === new Set(xs).size, 'Invalid x tags');
  check(files.length <= limit.files && xs.length <= (availability ? limit.availability : limit.files), 'Too many files');
  checkPaths(files);
  const hashes = new Set(files.map(f => f.x));
  check(files.every(f => xs.includes(f.x)) && (availability || hashes.size === xs.length), 'File hashes do not match x tags');
  const seen = new Set<string>();
  const missingInline: string[] = [];
  for (const [, x, encoding, data] of tags(e, 'inline')) {
    check(x && hashes.has(x) && !seen.has(x) && !availability, 'Unlisted or duplicate inline file');
    seen.add(x);
    try {
      check(data !== undefined, 'Missing inline content');
      let inline: string | Uint8Array;
      if (encoding === 'utf8') inline = data;
      else {
        check(encoding === 'base64', 'Unknown encoding');
        inline = Uint8Array.from(atob(data), c => c.charCodeAt(0));
        check(encode(inline) === data, 'Non-canonical base64');
      }
      const bytes = typeof inline === 'string' ? utf8(inline) : inline;
      const matching = files.filter(f => f.x === x);
      check(bytes.length <= limit.inline && verifyFile(matching[0]!, bytes), 'Inline file mismatch');
      for (const f of matching) f.inline = inline;
    } catch {
      check(!writing, 'Invalid inline file');
      missingInline.push(x);
    }
  }
  return { files, hashes: xs, missingInline };
}

const validCid = (s: string) => /^(b[a-z2-7]{10,150}|[zk][A-Za-z0-9]{10,150})$/.test(s);
export function locatorTag(l: Locator): string[] {
  const t = l.transport === 'blossom' ? ['server', l.uri] : ['via', l.transport, l.uri];
  if (l.group) t.push('group ' + l.group);
  if (l.torrent) t.push('torrent ' + l.torrent);
  check(readLocator(t), 'Invalid locator');
  return t;
}
export function readLocator(t: string[]): Locator | undefined {
  if (t[0] === 'server') {
    const uri = t[1] && webUrl(t[1], true);
    return uri ? { transport: 'blossom', uri } : undefined;
  }
  const [, transport, uri, ...params] = t;
  if (t[0] !== 'via' || !uri || uri.length > 4096) return;
  switch (transport) {
    case 'https':
      if (webUrl(uri) && uri.endsWith('/') && !uri.includes('?')) return { transport, uri };
      break;
    case 'ipfs':
      if (uri.startsWith('ipfs://') && validCid(uri.slice(7))) return { transport, uri };
      break;
    case 'bittorrent': {
      if (!uri.startsWith('magnet:?') || !new URLSearchParams(uri.slice(8)).getAll('xt').some(x =>
        /^urn:(btih:([0-9a-f]{40}|[A-Z2-7]{32})|btmh:1220[0-9a-f]{64})$/i.test(x))) return;
      const torrent = params.find(p => p.startsWith('torrent '))?.slice(8);
      return { transport, uri, ...(isHash(torrent) ? { torrent } : {}) };
    }
    case 'usenet': {
      if (!webUrl(uri) && !/^blossom:[0-9a-f]{64}\.nzb(?:\?\S*)?$/.test(uri)) return;
      const group = params.find(p => p.startsWith('group '))?.slice(6);
      return { transport, uri, ...(group && /^[\w.+-]+$/.test(group) ? { group } : {}) };
    }
  }
}
export const readLocators = (e: UnsignedEvent) => e.tags.map(readLocator).filter(l => l !== undefined);

/** A `via hashtree` tag. Its blobs are on Blossom servers, so it is not a transport of its own (see hashtree.ts). */
export interface TreeRef {
  root: string;
  encrypted: boolean;
  /** False when the profile version or the encryption is not one this client reads. */
  supported: boolean;
  files?: number;
  bytes?: number;
}
export function treeTag({ root, encrypted, files, bytes }: Omit<TreeRef, 'supported'>): string[] {
  check(isHash(root) && !(encrypted && (files !== undefined || bytes !== undefined)), 'Invalid tree');
  return ['via', 'hashtree', `blossom:${root}.bdir`, 'v 1', ...(encrypted ? ['enc rnd-v1'] : []),
    ...(files === undefined ? [] : ['files ' + files]), ...(bytes === undefined ? [] : ['bytes ' + bytes])];
}
/** The first readable tree of an event. A malformed tag is skipped like any unknown locator. */
export function readTreeRef(e: Pick<UnsignedEvent, 'tags'>): TreeRef | undefined {
  for (const [name, transport, uri, ...params] of e.tags) {
    const root = name === 'via' && transport === 'hashtree' && /^blossom:([0-9a-f]{64})\.bdir$/.exec(uri ?? '')?.[1];
    if (!root) continue;
    const get = (k: string) => params.find(p => p.startsWith(k + ' '))?.slice(k.length + 1);
    const count = (k: string) => { const v = get(k); return v && /^[1-9]\d{0,14}$/.test(v) ? { [k]: Number(v) } : {}; };
    const enc = get('enc');
    return { root, encrypted: enc !== undefined, supported: get('v') === '1' && (enc === undefined || enc === 'rnd-v1'), ...count('files'), ...count('bytes') };
  }
}

/**
 * An unlisted song's event (works.md): a tree and where its blobs are, and nothing that says what it is. Anything else
 * in it is refused, so an event that leaks something is never treated as a good one.
 */
export function readUnlisted(e: UnsignedEvent): { d: string; tree: TreeRef; servers: string[] } {
  const count = (n: string) => e.tags.filter(t => t[0] === n).length, d = e.tags.find(t => t[0] === 'd')?.[1] ?? '';
  const tree = readTreeRef(e);
  check(e.kind === 33572 && e.content === '' && /^[0-9a-f]{32}$/.test(d) && tree?.encrypted
    && count('d') === 1 && count('via') === 1 && count('alt') === 1
    && e.tags.every(t => ['d', 'via', 'server', 'alt'].includes(t[0]!)), 'Not an unlisted song');
  return { d, tree, servers: [...new Set(readLocators(e).flatMap(l => l.transport === 'blossom' ? [l.uri] : []))].slice(0, 32) };
}

export const isUnlisted = (e: UnsignedEvent) => { try { readUnlisted(e); return true; } catch { return false; } };

/** An index is itself just a file. Never expand one before its signed hash and size match. */
export function readPackIndex(ref: FileRef, data: Uint8Array): FileRef[] {
  check(ref.role === 'index' && data.length <= 8 * 1024 * 1024 && verifyFile(ref, data), 'Invalid pack index');
  const entries: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  check(Array.isArray(entries) && entries.length <= 20000, 'Invalid index entries');
  const files = entries.map(f => {
    check(f && typeof f.path === 'string' && isHash(f.x) && isUInt(f.size) && typeof f.m === 'string', 'Invalid pack entry');
    const result = parseFile(fileTag({ x: f.x, size: f.size, path: f.path, m: f.m, pcm: f.pcm, dur: f.dur }));
    check(result, 'Invalid pack file');
    return result;
  });
  checkPaths(files);
  return files;
}
