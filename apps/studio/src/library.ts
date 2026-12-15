/**
 * The studio side of projects: which project is open, and the actions the Projects panel,
 * the keys and the agent share. The storage logic is in projects.ts.
 */
import { emptyProject, type Project } from '@wubl/engine';
import { downloadBlob, idbKV } from './persist.ts';
import { Library, type ProjectInfo, type VersionInfo } from './projects.ts';
import type { Store } from './state.svelte.ts';

export const library = new Library(idbKV);
const OPEN = 'wubl.openProject';

export const openId = (): string | null => { try { return localStorage.getItem(OPEN); } catch { return null; } };
function setOpen(id: string | null): void {
  try { if (id) localStorage.setItem(OPEN, id); else localStorage.removeItem(OPEN); } catch { /* private mode */ }
}

/** The autosave also writes the open project. */
export async function syncOpen(p: Project): Promise<void> {
  const id = openId();
  if (!id) return;
  try { if (await library.get(id)) await library.save(id, p); else setOpen(null); } catch { /* storage unavailable */ }
}

/** The project the song on screen belongs to; the first time, the song becomes a project. */
export async function ensureOpen(store: Store): Promise<ProjectInfo> {
  const id = openId();
  const m = id ? await library.get(id) : null;
  if (m) return library.save(m.id, store.project);
  const info = await library.create(store.project);
  setOpen(info.id);
  return info;
}

export async function openProject(store: Store, id: string): Promise<ProjectInfo> {
  const m = await library.get(id);
  const p = m && (await library.load(id));
  if (!m || !p) throw new Error('that project is gone');
  await syncOpen(store.project);
  store.replaceProject(p);
  setOpen(id);
  return m;
}

export async function newProject(store: Store, name = 'untitled'): Promise<ProjectInfo> {
  await syncOpen(store.project);
  const p = emptyProject(name);
  store.replaceProject(p);
  const info = await library.create(p);
  setOpen(info.id);
  return info;
}

export async function saveVersion(store: Store, label?: string): Promise<{ project: ProjectInfo; version: VersionInfo }> {
  const project = await ensureOpen(store);
  const version = await library.saveVersion(project.id, store.project, label);
  store.flash(`saved v${version.n} · ${version.label}`);
  return { project, version };
}

/** Put a saved version on screen (one undo brings back what was there). */
export async function restoreVersion(store: Store, id: string, n: number): Promise<VersionInfo> {
  const m = await library.get(id);
  const v = m?.versions.find((x) => x.n === n);
  const p = v && (await library.loadVersion(id, n));
  if (!m || !v || !p) throw new Error(`no version v${n}`);
  if (openId() !== id) await syncOpen(store.project);
  store.replaceProject(p);
  setOpen(id);
  store.flash(`restored v${n} · ${v.label}`);
  return v;
}

export async function renameProject(store: Store, id: string, name: string): Promise<ProjectInfo> {
  const info = await library.rename(id, name);
  if (openId() === id) store.edit((p) => ({ ...p, name: info.name }), { label: 'rename project' });
  return info;
}

/** Delete a project; the song on screen stays, no longer kept as a project. */
export async function deleteProject(id: string): Promise<void> {
  await library.remove(id);
  if (openId() === id) setOpen(null);
}

export const fileName = (name: string): string => name.replace(/\W+/g, '-').replace(/^-|-$/g, '') || 'wubl';

export function downloadProject(p: Project): void {
  downloadBlob(new Blob([JSON.stringify(p, null, 1)], { type: 'application/json' }), `${fileName(p.name)}.wubl.json`);
}

/**
 * Sharing without a server: the project file's text goes to the clipboard (paste it anywhere,
 * OPEN FILE or the agent's project open reads it back). If the browser refuses, it downloads instead.
 */
export async function shareProject(p: Project): Promise<'clipboard' | 'download'> {
  try {
    await navigator.clipboard.writeText(JSON.stringify(p));
    return 'clipboard';
  } catch {
    downloadProject(p);
    return 'download';
  }
}
