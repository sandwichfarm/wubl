/**
 * Hashtree bundles: an item's files as blobs of at most 2 MiB plus small manifests (site/dev/nostr/files.md, Hashtree).
 * Follows github.com/mmalmi/hashtree-spec at 876cd90a9254c1c113d3876fba23fb013e29857d. Loaded on demand through
 * `@wubl/nostr/hashtree`. No network and no storage here: callers pass blobs in and out, so the publish queue, pacer
 * and Blossom client stay in charge. A tree only locates bytes; a file is its whole-file sha256 (`x`).
 */
import {
  LinkType, decodeTreeNode, decryptObject, encodeTreeNode, encryptObject, encryptionMode, fromHex, sha256, toHex,
  type Link, type TreeNode,
} from '@hashtree/core';
import { sha256 as slices } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { checkBundlePaths } from './files.ts';
import { isHash } from './wire.ts';

export const CHUNK = 2 * 1024 * 1024;
export const MAX_LINKS = 174;
/** 12-byte nonce and 16-byte tag around every `rnd-v1` object. */
const SEAL = 28;
export const treeLimits = { node: 256 * 1024, links: MAX_LINKS, depth: 12, visits: 8192, files: 4096 } as const;

export type TreeFault = 'missing' | 'key' | 'invalid' | 'too-big';
export class TreeError extends Error {
  readonly fault: TreeFault;
  constructor(fault: TreeFault, message: string) { super(message); this.fault = fault; }
}
const insist: (ok: unknown, message: string, fault?: TreeFault) => asserts ok = (ok, message, fault = 'invalid') => {
  if (!ok) throw new TreeError(fault, message);
};

export interface TreeSource { path: string; x: string; size: number; m: string; role?: string; pcm?: string; load(): Promise<Uint8Array> }
/** A blob to upload. `from` reads a plain chunk out of its file again; every other blob is handed to `keep`. */
export interface TreeBlob { sha: string; size: number; path?: string; from?: { x: string; offset: number } }
export interface BuiltTree { root: string; key?: string; files: number; bytes: number; blobs: TreeBlob[] }
export interface BuildOptions {
  encrypt?: boolean;
  /** Keep a blob that cannot be read from its file again: manifests, and everything encrypted. */
  keep: (sha: string, bytes: Uint8Array) => Promise<void>;
  signal?: AbortSignal;
}

const bytewise = (a: string, b: string) => {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
};
const sum = (links: Link[]) => links.reduce((n, l) => n + l.size, 0);

export async function buildTree(files: readonly TreeSource[], { encrypt = false, keep, signal }: BuildOptions): Promise<BuiltTree> {
  insist(files.length > 0 && files.length <= treeLimits.files, `A tree holds 1 to ${treeLimits.files} files`, 'too-big');
  checkBundlePaths(files.map(f => f.path));
  const blobs = new Map<string, TreeBlob>();

  async function store(plain: Uint8Array, info: Pick<TreeBlob, 'path' | 'from'> = {}): Promise<Pick<Link, 'hash' | 'key'>> {
    signal?.throwIfAborted();
    const sealed = encrypt ? await encryptObject(plain, 'rnd-v1') : undefined;
    const stored = sealed?.ciphertext ?? plain;
    const hash = await sha256(stored), sha = toHex(hash);
    if (sealed || !info.from) await keep(sha, stored);
    if (!blobs.has(sha)) blobs.set(sha, { sha, size: stored.byteLength, ...(info.path ? { path: info.path } : {}), ...(sealed || !info.from ? {} : { from: info.from }) });
    return { hash, ...(sealed ? { key: sealed.key } : {}) };
  }
  const node = async (type: TreeNode['type'], links: Link[], path?: string) => ({ ...await store(encodeTreeNode({ type, links }), { path }), size: sum(links), type });

  async function fileLink(f: TreeSource): Promise<Link> {
    const bytes = await f.load();
    insist(bytes.byteLength === f.size && await hashSlices(bytes) === f.x, `${f.path} changed while it was being prepared`);
    let links: Link[] = [];
    for (let offset = 0; offset < Math.max(f.size, 1); offset += CHUNK) {
      const part = bytes.subarray(offset, offset + CHUNK);
      links.push({ ...await store(part, { path: f.path, from: { x: f.x, offset } }), size: part.byteLength, type: LinkType.Blob });
    }
    while (links.length > 1) {
      const up: Link[] = [];
      for (let i = 0; i < links.length; i += MAX_LINKS) up.push(await node(LinkType.File, links.slice(i, i + MAX_LINKS), f.path));
      links = up;
    }
    return { ...links[0]!, name: f.path.split('/').at(-1)!, meta: { x: f.x, m: f.m, ...(f.role ? { role: f.role } : {}), ...(f.pcm ? { pcm: f.pcm } : {}) } };
  }

  async function directory(entries: Link[]): Promise<Link> {
    entries.sort((a, b) => bytewise(a.name!, b.name!));
    if (entries.length <= MAX_LINKS) return node(LinkType.Dir, entries);
    let level: { link: Link; first: string; last: string; count: number }[] = [];
    for (let i = 0; i < entries.length; i += MAX_LINKS) {
      const part = entries.slice(i, i + MAX_LINKS);
      level.push({ link: await node(LinkType.Dir, part), first: part[0]!.name!, last: part.at(-1)!.name!, count: part.length });
    }
    do {
      const up: typeof level = [];
      for (let i = 0; i < level.length; i += MAX_LINKS) {
        const part = level.slice(i, i + MAX_LINKS);
        const links = part.map(p => ({ ...p.link, meta: { count: p.count, first: p.first, last: p.last } }));
        up.push({ link: await node(LinkType.Fanout, links), first: part[0]!.first, last: part.at(-1)!.last, count: part.reduce((n, p) => n + p.count, 0) });
      }
      level = up;
    } while (level.length > 1);
    return level[0]!.link;
  }

  type Folder = Map<string, Folder | TreeSource>;
  const top: Folder = new Map();
  for (const f of files) {
    const names = f.path.split('/');
    let at = top;
    for (const n of names.slice(0, -1)) {
      if (!at.has(n)) at.set(n, new Map());
      at = at.get(n) as Folder;
    }
    at.set(names.at(-1)!, f);
  }
  const visit = async (folder: Folder): Promise<Link> => {
    const links: Link[] = [];
    for (const [name, v] of folder) links.push(v instanceof Map ? { ...await visit(v), name } : await fileLink(v));
    return directory(links);
  };
  const root = await visit(top);
  return { root: toHex(root.hash), ...(root.key ? { key: toHex(root.key) } : {}), files: files.length, bytes: root.size, blobs: [...blobs.values()] };
}

export interface TreeChunk { sha: string; size: number; key?: Uint8Array }
export interface TreeFile { path: string; x: string; size: number; m: string; role?: string; pcm?: string; chunks: TreeChunk[] }
/** The stored bytes of a blob, or nothing when no server has it. `max` is the most it may weigh. */
export type ReadBlob = (sha: string, max: number) => Promise<Uint8Array | undefined>;
export interface ReadOptions { key?: string; encrypted: boolean; maxBytes: number }

/** The stored hash is checked before anything is decrypted or decoded. */
async function open(read: ReadBlob, sha: string, max: number, key?: Uint8Array, root = false): Promise<Uint8Array> {
  const limit = max + (key ? SEAL : 0);
  const stored = await read(sha, limit);
  insist(stored, 'No server has a part of it', 'missing');
  insist(stored.byteLength <= limit, 'A part of it is too big', 'too-big');
  insist(toHex(await sha256(stored)) === sha, 'A part of it does not match its hash');
  if (!key) return stored;
  try { return await decryptObject(stored, key); }
  catch { throw new TreeError(root ? 'key' : 'invalid', root ? 'The key does not open it' : 'A part of it does not decrypt'); }
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.byteLength === b.byteLength && a.every((v, i) => v === b[i]);

/**
 * The file list of an untrusted tree. Reads manifests only; nothing is returned unless every one of them is valid.
 * The library's decoder accepts more than the specification does (a missing type, names in file nodes), so a manifest
 * must also encode back to the bytes it came from.
 */
export async function readTree(root: string, read: ReadBlob, { key, encrypted, maxBytes }: ReadOptions): Promise<TreeFile[]> {
  insist(isHash(root), 'Invalid root');
  insist(!encrypted || key !== undefined, 'The key is missing', 'key');
  insist(!encrypted || /^02[0-9a-f]{64}$/.test(key!), 'The key is not valid', 'key');
  const files: TreeFile[] = [];
  let visits = 0, total = 0;

  async function load(sha: string, k: Uint8Array | undefined, above: readonly string[]): Promise<TreeNode> {
    insist(!above.includes(sha), 'A folder contains itself');
    insist(above.length < treeLimits.depth, 'It is nested too deeply', 'too-big');
    insist(++visits <= treeLimits.visits, 'It has too many parts', 'too-big');
    const bytes = await open(read, sha, treeLimits.node, k, !above.length);
    let node: TreeNode;
    try {
      node = decodeTreeNode(bytes);
      if (!sameBytes(encodeTreeNode(node), bytes)) throw new Error('Not canonical');
    } catch { throw new TreeError('invalid', 'A file list in it is damaged'); }
    insist(node.links.length <= treeLimits.links, 'A file list in it is too long', 'too-big');
    for (const l of node.links) {
      insist(encrypted ? l.key && encryptionMode(l.key) === 'rnd-v1' : !l.key, 'Its encryption is not consistent');
      insist((node.type === LinkType.Dir) === (l.name !== undefined), 'An entry in it is wrongly named');
    }
    return node;
  }

  async function chunks(l: Link, above: readonly string[]): Promise<TreeChunk[]> {
    const sha = toHex(l.hash);
    if (l.type === LinkType.Blob) {
      insist(l.size <= CHUNK, 'A part of it is too big', 'too-big');
      return [{ sha, size: l.size, ...(l.key ? { key: l.key } : {}) }];
    }
    const node = await load(sha, l.key, above);
    insist(node.type === LinkType.File && node.links.length > 0 && sum(node.links) === l.size, 'A file in it has the wrong size');
    const out: TreeChunk[] = [];
    for (const child of node.links) {
      insist((child.type === LinkType.Blob || child.type === LinkType.File) && child.size > 0, 'A file in it is damaged');
      out.push(...await chunks(child, [...above, sha]));
    }
    return out;
  }

  /** Entries of a directory or fanout node, in name order. Returns their count and first and last names. */
  async function folder(sha: string, k: Uint8Array | undefined, prefix: string, above: readonly string[], want?: LinkType, size = 0) {
    const node = await load(sha, k, above);
    insist(node.type !== LinkType.File && (want === undefined || node.type === want), 'A folder in it is not a folder');
    insist(!size || sum(node.links) === size, 'A folder in it has the wrong size');
    const inside = [...above, sha];
    let count = 0, first: string | undefined, last: string | undefined;
    for (const l of node.links) {
      if (node.type === LinkType.Fanout) {
        insist(l.type === LinkType.Dir || l.type === LinkType.Fanout, 'A folder in it is damaged');
        const part: { count: number; first?: string; last?: string } = await folder(toHex(l.hash), l.key, prefix, inside, l.type, l.size);
        insist(part.count > 0 && l.meta?.count === part.count && l.meta.first === part.first && l.meta.last === part.last
          && (last === undefined || bytewise(last, part.first!) < 0), 'A folder in it is out of order');
        count += part.count; first ??= part.first; last = part.last;
        continue;
      }
      const name = l.name!, path = prefix + name;
      insist(name && !name.includes('/') && (last === undefined || bytewise(last, name) < 0), 'Two files in it have the same name');
      count++; first ??= name; last = name;
      if (l.type === LinkType.Dir || l.type === LinkType.Fanout) { await folder(toHex(l.hash), l.key, path + '/', inside, l.type, l.size); continue; }
      const { x, m, role, pcm } = l.meta ?? {};
      insist(isHash(x) && typeof m === 'string' && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(m)
        && (role === undefined || (typeof role === 'string' && /^[a-z0-9-]+$/.test(role))) && (pcm === undefined || isHash(pcm)), 'A file in it is not described');
      insist((total += l.size) <= maxBytes, 'It is too big to open', 'too-big');
      insist(files.length < treeLimits.files, 'It has too many files', 'too-big');
      files.push({ path, x, size: l.size, m, ...(role ? { role } : {}), ...(pcm ? { pcm } : {}), chunks: await chunks(l, inside) });
    }
    return { count, first, last };
  }

  await folder(root, encrypted ? fromHex(key!) : undefined, '', []);
  insist(files.length, 'It has no files');
  try { checkBundlePaths(files.map(f => f.path)); } catch { throw new TreeError('invalid', 'A file in it has an unsafe name'); }
  return files;
}

/** One whole file. Each chunk is checked as it arrives, then the file against its `x`. */
export async function readTreeFile(f: TreeFile, read: ReadBlob, done: (bytes: number) => void = () => {}): Promise<Uint8Array> {
  const out = new Uint8Array(f.size);
  let offset = 0;
  for (const c of f.chunks) {
    const part = await open(read, c.sha, c.size, c.key);
    insist(part.byteLength === c.size && offset + c.size <= f.size, `${f.path} has a part of the wrong size`);
    out.set(part, offset);
    offset += c.size;
    done(c.size);
  }
  insist(offset === f.size && toHex(await sha256(out)) === f.x, `${f.path} does not match its hash`);
  return out;
}

/** Hash a file of any size without holding its thread: one `digest` copies all of it first, which can be heard. */
async function hashSlices(bytes: Uint8Array, slice = 256 * 1024): Promise<string> {
  const h = slices.create();
  for (let i = 0; i < bytes.length; i += slice) {
    h.update(bytes.subarray(i, i + slice));
    if (i + slice < bytes.length) await new Promise((r) => setTimeout(r, 0));
  }
  return bytesToHex(h.digest());
}
