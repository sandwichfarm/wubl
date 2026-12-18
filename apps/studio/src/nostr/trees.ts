/**
 * Songs as hashtree bundles (site/dev/nostr/files.md, works.md). Loaded on demand. Turns a song into blobs the publish
 * queue uploads like any file, so pacing, permits and resume stay there, and reads a bundle back, keeping every
 * finished part so a stopped or reloaded download continues.
 */
import { filePath, hash, httpBytes, limit, treeTag, validateSettings, type ByteProvider, type FileRef, type NostrSettings, type TreeRef, type UnsignedEvent } from '@wubl/nostr';
import { buildTree, CHUNK, readTree, readTreeFile, TreeError, type ReadBlob, type TreeFile, type TreeSource } from '@wubl/nostr/hashtree';
import { decode, naddrEncode } from 'nostr-tools/nip19';
import type { Asset, AssetFile } from './assets.ts';
import { unlistedKey } from './ledger.ts';

/** Stored bytes by sha256: encrypted parts waiting to upload, and downloaded parts of a song not opened yet. */
export interface BlobStore {
  get(sha: string): Promise<Uint8Array | undefined>;
  put(sha: string, bytes: Uint8Array): Promise<void>;
  delete(shas: readonly string[]): Promise<void>;
  keys(): Promise<string[]>;
}
export function memoryBlobs(): BlobStore & { data: Map<string, Uint8Array> } {
  const data = new Map<string, Uint8Array>();
  return { data, get: async s => data.get(s), put: async (s, b) => { data.set(s, b.slice()); }, delete: async l => { for (const s of l) data.delete(s); }, keys: async () => [...data.keys()] };
}
/** Its own database: the queue's key-value store copies values through JSON, which bytes do not survive. */
export function idbBlobs(name = 'wubl-nostr-blobs'): BlobStore {
  let db: Promise<IDBDatabase> | undefined;
  const opened = () => db ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('blobs'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { db = undefined; reject(r.error); };
  });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | undefined) => {
    const t = (await opened()).transaction('blobs', mode);
    return new Promise<T | undefined>((resolve, reject) => {
      const r = fn(t.objectStore('blobs'));
      // Resolved only once committed: a part counted as kept must still be there after a crash.
      t.oncomplete = () => resolve(r?.result);
      t.onerror = t.onabort = () => reject(t.error ?? new Error('Storage is full'));
    });
  };
  return {
    get: s => run<Uint8Array | undefined>('readonly', o => o.get(s)),
    put: async (s, b) => { await run('readwrite', o => o.put(b.slice(), s)); },
    keys: async () => ((await run('readonly', o => o.getAllKeys())) ?? []).map(String),
    delete: async l => { if (l.length) await run('readwrite', o => { for (const s of l) o.delete(s); return undefined; }); },
  };
}

export { CHUNK, TreeError };
export const needsTree = (files: readonly { size: number }[]) => files.length > limit.files || files.some(f => f.size > CHUNK);
export const UNLISTED_ALT = 'An unlisted song. It opens with its link.';

export interface SongFile { ref: FileRef; load(): Promise<Uint8Array> }
export interface Bundle { root: string; key?: string; tag: string[]; uploads: AssetFile[] }

/** The blobs of a song's tree. Plain chunks are read out of their file again when they upload; the rest waits in `store`. */
export async function bundleSong(files: readonly SongFile[], unlisted: boolean, store: BlobStore, signal?: AbortSignal): Promise<Bundle> {
  const sources: TreeSource[] = files.map(({ ref, load }) => ({ path: filePath(ref), x: ref.x, size: ref.size, m: ref.m, ...(ref.role ? { role: ref.role } : {}), ...(ref.pcm ? { pcm: ref.pcm } : {}), load }));
  const tree = await buildTree(sources, { encrypt: unlisted, signal, keep: (sha, bytes) => store.put(sha, bytes) });
  // One long file is cut into many chunks: keep the last one read instead of decoding it again for each.
  let last: { x: string; bytes: Promise<Uint8Array> } | undefined;
  const whole = (x: string) => (last?.x === x ? last : last = { x, bytes: sources.find(s => s.x === x)!.load() }).bytes;
  return {
    root: tree.root, ...(tree.key ? { key: tree.key } : {}),
    tag: treeTag({ root: tree.root, encrypted: unlisted, ...(unlisted ? {} : { files: tree.files, bytes: tree.bytes }) }),
    uploads: tree.blobs.map(b => ({
      // The type and name of an encrypted part say nothing about it.
      sha256: b.sha, size: b.size, mime: 'application/octet-stream', ...(b.path ? { of: b.path } : {}), ...(b.from ? { from: b.from } : { staged: true }),
      load: async () => {
        if (b.from) return (await whole(b.from.x)).slice(b.from.offset, b.from.offset + CHUNK);
        const kept = await store.get(b.sha);
        if (!kept) throw new Error('A prepared part is no longer in this browser');
        return kept;
      },
    })),
  };
}

export type Visibility = 'public' | 'unlisted';
export { unlistedKey };
/**
 * What PUBLISH offers for a project. Unlisted: the song alone, under its own ledger key, so a public copy keeps its
 * record. A public song over `limit.files` files: its samples and audio clips travel in the tree only, not as one event each.
 */
export function arrange(assets: readonly Asset[], visibility: Visibility): Asset[] {
  const song = assets.find(a => a.kind === 'song');
  if (!song?.bundle) return [...assets];
  if (visibility === 'unlisted') {
    const { withTree: _, ...own } = song;
    return [{ ...own, key: unlistedKey(song.key), dependsOn: [], build: () => { throw new Error('An unlisted song is encrypted first'); } }];
  }
  if (song.bundle.length <= limit.files) return [...assets];
  const samples = new Set(assets.filter(a => a.kind === 'sample').map(a => a.key));
  const kept = assets.filter(a => a === song || (a.kind !== 'sample' && !a.dependsOn.some(k => samples.has(k)))), keys = new Set(kept.map(a => a.key));
  return kept.map(a => a === song ? { ...a, dependsOn: a.dependsOn.filter(k => keys.has(k)) } : a);
}
/** The same assets ready to queue: a song that needs a tree gets its blobs and its event. */
export async function withTrees(assets: readonly Asset[], store: BlobStore, signal?: AbortSignal): Promise<Asset[]> {
  return Promise.all(assets.map(async a => {
    const unlisted = a.kind === 'song' && a.key.startsWith('unlisted:');
    if (!a.bundle || !(unlisted || needsTree(a.files))) return a;
    const tree = await bundleSong(a.bundle, unlisted, store, signal);
    if (unlisted) {
      const d = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
      return { ...a, files: tree.uploads, unlisted: { key: tree.key! }, build: (owner, at) => [unlistedEvent(owner, d, tree.tag, [], at ?? Math.floor(Date.now() / 1000))] };
    }
    // Listed files stay whole for clients that don't read trees; a blob that is a listed file is not uploaded twice.
    const listed = a.bundle.length > limit.files ? a.files.filter(f => f.path === 'project.json') : a.files, have = new Set(listed.map(f => f.sha256));
    return { ...a, files: [...listed, ...tree.uploads.filter(u => !have.has(u.sha256))], build: (owner, at) => [a.withTree!(owner, tree.tag, at)] };
  }));
}

/** The only event an unlisted song has (works.md, Unlisted songs). `d` is random, 32 hex characters. */
export function unlistedEvent(pubkey: string, d: string, tree: string[], servers: readonly string[], created_at: number): UnsignedEvent {
  return { pubkey, kind: 33572, created_at, content: '', tags: [['d', d], tree, ...servers.map(s => ['server', s]), ['alt', UNLISTED_ALT]] };
}

/** `https://wubl.one/app/#unlisted=<naddr>&k=<key>`. Everything after # stays in the browser. */
export function unlistedLink(app: string, coordinate: string, relays: readonly string[], key: string): string {
  const [kind, pubkey, ...d] = coordinate.split(':');
  return `${app}#unlisted=${naddrEncode({ kind: Number(kind), pubkey: pubkey!, identifier: d.join(':'), relays: relays.slice(0, 2) })}&k=${key}`;
}
/** Reads a pasted link, or just its part after #. A link cut short says its key is missing. */
export function parseLink(text: string): { pubkey: string; identifier: string; relays: string[]; key: string } {
  const at = /#?unlisted=(naddr1[02-9ac-hj-np-z]+)(?:&k=([^\s&]*))?/.exec(text.trim());
  let p: ReturnType<typeof decode> | undefined;
  try { p = at ? decode(at[1]!) : undefined; } catch { /* not an address */ }
  if (p?.type !== 'naddr' || p.data.kind !== 33572) throw new TreeError('invalid', 'This is not a link to an unlisted song');
  if (!at![2]) throw new TreeError('key', 'This link has no key');
  if (!/^02[0-9a-f]{64}$/.test(at![2])) throw new TreeError('key', 'The key in this link is wrong');
  return { pubkey: p.data.pubkey, identifier: p.data.identifier, relays: p.data.relays ?? [], key: at![2] };
}

export interface FetchTreeOptions {
  /** Bytes of a file this browser already has. Checked against the file's hash. */
  local?: (file: TreeFile) => Promise<Uint8Array | undefined>;
  /** Refuse the tree before any file is fetched. */
  accept?: (files: readonly TreeFile[]) => void;
  servers: readonly string[];
  store: BlobStore;
  maxBytes: number;
  key?: string;
  signal?: AbortSignal;
  settings?: Partial<NostrSettings>;
  provider?: ByteProvider;
  stallMs?: number;
  progress?: (p: TreeProgress) => void;
}

/** `kept`: bytes that were already in this browser. */
export interface TreeProgress { files: number; checked: number; bytes: number; total: number; kept: number; current?: { path: string; part: number; parts: number } }

/** Every file of a tree, or an error naming what is missing: nothing is returned unless all of it was checked. */
export async function fetchTree(tree: TreeRef, o: FetchTreeOptions): Promise<{ files: { file: TreeFile; bytes: Uint8Array }[]; used: string[] }> {
  if (!tree.supported) throw new TreeError('invalid', 'This song needs a newer wubl');
  const policy = { allowPrivateHints: validateSettings(o.settings ?? {}).allowPrivateHints, maxBytes: CHUNK + 4096, atMost: true };
  const used = new Set<string>();
  let kept = 0;
  const read: ReadBlob = async (sha, max) => {
    used.add(sha);
    const here = await o.store.get(sha);
    if (here && hash(here) === sha) { kept += here.byteLength; return here; }
    for (const server of o.servers) {
      o.signal?.throwIfAborted();
      const bytes = await blob(server, sha, max).catch(() => undefined);
      if (bytes && hash(bytes) === sha) { await o.store.put(sha, bytes); return bytes; }
    }
    o.signal?.throwIfAborted();
    return undefined;
  };
  /** A manifest's exact size is not known before it arrives, so the limit is a maximum and the hash decides. */
  async function blob(server: string, sha: string, max: number) {
    const own = new AbortController(), stop = () => own.abort();
    let timer = setTimeout(stop, o.stallMs ?? 15_000);
    const beat = () => { clearTimeout(timer); timer = setTimeout(stop, o.stallMs ?? 15_000); };
    o.signal?.addEventListener('abort', stop, { once: true });
    try { return await (o.provider ?? httpBytes)({ transport: 'blossom', uri: server + '/' + sha, x: sha, size: max, path: sha, publisher: '' }, own.signal, policy, beat); }
    finally { clearTimeout(timer); o.signal?.removeEventListener('abort', stop); }
  }
  // The small JSON files first: samples.json has the names people know their sounds by.
  const list = await readTree(tree.root, read, { key: o.key, encrypted: tree.encrypted, maxBytes: o.maxBytes });
  o.accept?.(list);
  list.sort((a, b) => Number(b.path.endsWith('.json')) - Number(a.path.endsWith('.json')));
  let names: Record<string, unknown> = {};
  const nameOf = (path: string) => {
    const id = /^samples\/([0-9a-f]{64})\.wav$/.exec(path)?.[1], given = id && (names['sha256:' + id] as { name?: unknown } | undefined)?.name;
    return typeof given === 'string' && given ? given.slice(0, 80) + '.wav' : path;
  };
  const total = list.reduce((n, f) => n + f.size, 0), files: { file: TreeFile; bytes: Uint8Array }[] = [], missing: string[] = [];
  let bytes = 0, current: TreeProgress['current'];
  const report = () => o.progress?.({ files: list.length, checked: files.length, bytes, total, kept, ...(current ? { current } : {}) });
  for (const file of list) {
    current = { path: nameOf(file.path), part: 0, parts: file.chunks.length };
    const held = await o.local?.(file);
    if (held && held.byteLength === file.size && hash(held) === file.x) { files.push({ file, bytes: held }); bytes += file.size; kept += file.size; report(); continue; }
    try { files.push({ file, bytes: await readTreeFile(file, read, n => { bytes += n; current = { ...current!, part: current!.part + 1 }; report(); }) }); }
    catch (e) { if (!(e instanceof TreeError) || e.fault !== 'missing') throw e; missing.push(nameOf(file.path)); }
    if (file.path === 'samples.json') try { names = JSON.parse(new TextDecoder().decode(files.at(-1)!.bytes)) ?? {}; } catch { /* the song opener reports a damaged file */ }
    report();
  }
  if (missing.length) throw new TreeError('missing', `${missing.length} of ${list.length} files can’t be found: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`);
  return { files, used: [...used] };
}
