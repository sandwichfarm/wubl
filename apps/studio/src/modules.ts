/**
 * Modules that arrive as bytes rather than by address: written by the studio's
 * agent, or handed over by a connected one. They are content addressed: the
 * project refers to one as `sha256:<hex of its HTML>`, and the bytes live in
 * this browser profile (IndexedDB `wubl-modules`, kept apart from the projects
 * database so its schema never moves). A project that uses one plays on
 * another machine only once the same bytes are there too.
 */
import { DEVICE_RUNTIME } from './generated/device-runtime.ts';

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

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * One single-file module from plain JavaScript: the device SDK (as the global
 * `wubl`) followed by the module's script, which must call `wubl.runDevice`.
 */
export function moduleHtml(name: string, code: string): string {
  const js = code.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(name)}</title></head><body><script>${DEVICE_RUNTIME}</script><script>${js}</script></body></html>\n`;
}

const HEAD = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>';

/**
 * A module's own JavaScript: kept with it, or read back out of HTML that `moduleHtml` built (the runtime script,
 * then the module's). Null for anything else (bundled modules, HTML built elsewhere).
 */
export function moduleSource(m: LocalModule): string | null {
  if (typeof m.source === 'string') return m.source;
  if (!m.html.startsWith(HEAD)) return null;
  // Both scripts have every `</script` escaped, so this boundary and the closing tag occur once each.
  const start = m.html.indexOf('</script><script>');
  const end = m.html.lastIndexOf('</script></body>');
  if (start < 0 || end < start) return null;
  const last = m.html.slice(start + 17, end);
  return last.replace(/<\\\/script/gi, '</script');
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
