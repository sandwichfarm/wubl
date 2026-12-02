import { checkProject, normalizeProject, type Project } from '@wubl/engine';

const DB = 'wubl';
const STORE = 'projects';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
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
