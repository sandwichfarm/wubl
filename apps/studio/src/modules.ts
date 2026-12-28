/**
 * Modules that arrive as bytes rather than by address: written by the studio's
 * agent, or handed over by a connected one. They are content addressed: the
 * project pins a binding and the hash of its bytes. The bytes live in
 * this browser profile (IndexedDB `wubl-modules`, kept apart from the projects
 * database so its schema never moves). A project that uses one plays on
 * another machine only once the same bytes are there too: saving such a song
 * writes a .wubl.zip with them inside (song-file.ts).
 */
import { DEVICE_RUNTIME } from './generated/device-runtime.ts';
import { moduleSource, wrapModule } from './module-source.ts';
import { isLocalKind, type LocalModule } from './module-kind.ts';
import { matchesLocalKind } from './module-bytes.ts';

export { moduleSource };

export { isLocalKind, type LocalModule };
export { localKind, parseLocalKind } from './module-kind.ts';

const DB = 'wubl-modules';
const STORE = 'bytes';
const memory = new Map<string, LocalModule>();

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalModule(kind: string, m: LocalModule): Promise<void> {
  m = structuredClone(m);
  if (!matchesLocalKind(kind, m)) throw new Error('module bytes or binding do not match the local identifier');
  // A repeated import must leave the original editor source and lineage intact.
  if (await loadLocalModule(kind) || memory.has(kind)) return;
  memory.set(kind, m);
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ ...m }, kind);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) { console.warn('[wubl] could not keep module bytes', e); }
}

export async function loadLocalModule(kind: string): Promise<LocalModule | null> {
  const hit = memory.get(kind);
  if (hit) return structuredClone(hit);
  try {
    const db = await open();
    const m = await new Promise<LocalModule | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(kind);
      req.onsuccess = () => resolve(req.result as LocalModule | undefined);
      req.onerror = () => reject(req.error);
    });
    if (m && matchesLocalKind(kind, m)) { memory.set(kind, m); return structuredClone(m); }
  } catch { /* no store yet */ }
  return null;
}

/** Every local module kind kept in this browser (every version; `address:` copies excluded). */
export async function listLocalModules(): Promise<string[]> {
  const kinds = new Set([...memory.keys()].filter(isLocalKind));
  try {
    const db = await open();
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    for (const k of keys) if (typeof k === 'string' && isLocalKind(k)) kinds.add(k);
  } catch { /* no store yet */ }
  return [...kinds];
}

/**
 * Copies of modules loaded by address: the author's signed manifest event and the blobs it names, kept in the
 * same store by address and immutable event ID. An imported attachment is verified at import and again on mount.
 * An unpinned address without an attachment can fall back to the last saved historical copy when offline.
 */
export interface AddressCopy {
  /** Local provenance for the COPY indicator. Never part of the signed archive. */
  readonly fromSong?: true;
  readonly title: string;
  readonly event: Record<string, unknown>;
  readonly blobs: ReadonlyMap<string, Uint8Array>;
}
const copies = new Map<string, AddressCopy>();
const copyKey = (address: string, id?: string) => `address:${address.trim().replace(/^nostr:/, '')}${id ? '#' + id : ''}`;

export async function saveAddressCopy(
  address: string, c: AddressCopy, protocol: 'napplet' | 'flow' = 'napplet', origin: 'address' | 'song' = 'address',
): Promise<void> {
  // Imports keep an existing fallback for unrelated unpinned projects. Only
  // historical documents may populate it, even at a shared FLOW coordinate.
  const alias = copyKey(address);
  const imported = origin === 'song' && protocol === 'napplet';
  const keepFallback = imported && !copies.has(alias);
  const keys = protocol === 'napplet' && !imported ? [alias] : [];
  if (typeof c.event.id === 'string') keys.push(copyKey(address, c.event.id));
  if (!keys.length) throw new Error('signed module is missing its event ID');
  const copy: AddressCopy = structuredClone({
    title: c.title, event: c.event, blobs: new Map(c.blobs), ...(imported && { fromSong: true as const }),
  });
  for (const key of keys) copies.set(key, copy);
  let onDisk = false;
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const key of keys) store.put(copy, key);
      if (keepFallback) {
        const read = store.getKey(alias);
        read.onsuccess = () => {
          onDisk = read.result !== undefined;
          if (!onDisk && !copies.has(alias)) store.put(copy, alias);
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) { console.warn('[wubl] could not keep a module copy', e); }
  if (keepFallback && !onDisk && !copies.has(alias)) copies.set(alias, copy);
}

export async function loadAddressCopy(address: string, eventId?: string): Promise<AddressCopy | null> {
  const key = copyKey(address, eventId);
  const hit = copies.get(key);
  if (hit) return structuredClone(hit);
  try {
    const db = await open();
    const c = await new Promise<AddressCopy | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as AddressCopy | undefined);
      req.onerror = () => reject(req.error);
    });
    const updated = copies.get(key);
    if (updated) return structuredClone(updated);
    if (c && c.event && c.blobs instanceof Map) { copies.set(key, c); return structuredClone(c); }
  } catch { /* no store yet */ }
  return null;
}

/**
 * One single-file module from plain JavaScript: the device SDK (as the global
 * `wubl`) followed by the module's script, which must call `wubl.runDevice`.
 */
export function moduleHtml(name: string, code: string): string {
  return wrapModule(name, code, DEVICE_RUNTIME);
}

/** The versions a module was patched from, newest first, starting with `kind` itself (at most 50). */
export async function lineage(kind: string): Promise<{ kind: string; module: LocalModule }[]> {
  const out: { kind: string; module: LocalModule }[] = [];
  let k: string | undefined = kind;
  while (k && out.length < 50 && !out.some((v) => v.kind === k)) {
    const m = await loadLocalModule(k);
    if (!m) break;
    out.push({ kind: k, module: m });
    k = m.parent;
  }
  return out;
}
