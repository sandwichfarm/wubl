/**
 * Modules that arrive as bytes rather than by address: written by the studio's
 * agent, or handed over by a connected one. They are content addressed: the
 * project refers to one as `sha256:<hex of its HTML>`, and the bytes live in
 * this browser profile (IndexedDB `wubl-modules`, kept apart from the projects
 * database so its schema never moves). A project that uses one plays on
 * another machine only once the same bytes are there too: saving such a song
 * writes a .wubl.zip with them inside (song-file.ts).
 */
import { DEVICE_RUNTIME } from './generated/device-runtime.ts';
import { moduleSource, wrapModule } from './module-source.ts';

export { moduleSource };

export const LOCAL_PREFIX = 'sha256:';
export const isLocalKind = (kind: string): boolean => /^sha256:[0-9a-f]{64}$/.test(kind);
export interface LocalModule {
  readonly html: string;
  readonly title: string;
  /** The module's own JavaScript (what `moduleHtml` wrapped), kept so it can be read and patched. */
  readonly source?: string;
  /** The version this one was patched from (`sha256:` kind). */
  readonly parent?: string;
  /** What the patch changed, in a few words. */
  readonly note?: string;
  /** When it was kept (ms since epoch). */
  readonly at?: number;
}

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
  if (hit) return hit;
  try {
    const db = await open();
    const m = await new Promise<LocalModule | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(kind);
      req.onsuccess = () => resolve(req.result as LocalModule | undefined);
      req.onerror = () => reject(req.error);
    });
    if (m && typeof m.html === 'string') { memory.set(kind, m); return m; }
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
 * same store under `address:<address>`. A song file carries them, and the studio mounts one (after checking the
 * signature, the address and every blob) when the address can't be reached.
 */
export interface AddressCopy {
  readonly title: string;
  readonly event: Record<string, unknown>;
  readonly blobs: ReadonlyMap<string, Uint8Array>;
}
const copies = new Map<string, AddressCopy>();
const copyKey = (address: string) => `address:${address.trim().replace(/^nostr:/, '')}`;

export async function saveAddressCopy(address: string, c: AddressCopy): Promise<void> {
  const key = copyKey(address);
  copies.set(key, c);
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ title: c.title, event: c.event, blobs: new Map(c.blobs) }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) { console.warn('[wubl] could not keep a module copy', e); }
}

export async function loadAddressCopy(address: string): Promise<AddressCopy | null> {
  const key = copyKey(address);
  const hit = copies.get(key);
  if (hit) return hit;
  try {
    const db = await open();
    const c = await new Promise<AddressCopy | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as AddressCopy | undefined);
      req.onerror = () => reject(req.error);
    });
    if (c && c.event && c.blobs instanceof Map) { copies.set(key, c); return c; }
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
