import { checkProject, normalizeProject, type Project } from '@wubl/engine';
import type { KV, StoreName } from './projects.ts';

const DB = 'wubl';
const STORE = 'projects';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // v2 adds project metadata and named versions; v1 songs stay where they were.
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of [STORE, 'meta', 'versions']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let opened: Promise<IDBDatabase> | null = null;
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, store: StoreName = STORE): Promise<T> {
  opened ??= open().then((db) => { db.onversionchange = () => { db.close(); opened = null; }; return db; }, (e) => { opened = null; throw e; });
  const db = await opened;
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProject(p: Project, key = 'current'): Promise<void> {
  await tx('readwrite', (s) => s.put(JSON.parse(JSON.stringify(p)), key));
}

export async function loadProject(key = 'current'): Promise<Project | null> {
  try {
    const raw = await tx('readonly', (s) => s.get(key));
    if (!raw) return null;
    const p = checkProject(raw);
    return typeof p === 'string' ? null : normalizeProject(p);
  } catch {
    return null;
  }
}

export async function listProjects(): Promise<string[]> {
  const keys = await tx('readonly', (s) => s.getAllKeys());
  return keys.map(String).filter((k) => k !== 'current').sort();
}

/** The studio's IndexedDB as the projects library's key-value store. */
export const idbKV: KV = {
  get: (st, k) => tx('readonly', (s) => s.get(k), st),
  put: async (st, k, v) => { await tx('readwrite', (s) => s.put(JSON.parse(JSON.stringify(v)), k), st); },
  del: async (st, k) => { await tx('readwrite', (s) => s.delete(k), st); },
  keys: async (st) => (await tx('readonly', (s) => s.getAllKeys(), st)).map(String),
};

export function downloadBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export function readProjectFile(file: File): Promise<Project> {
  return file.text().then((t) => {
    const p = checkProject(JSON.parse(t));
    if (typeof p === 'string') throw new Error(`not a wubl project: ${p}`);
    return normalizeProject(p);
  });
}
