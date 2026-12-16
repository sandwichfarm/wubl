/**
 * The studio side of projects: which project is open, and the actions the Projects panel,
 * the keys and the agent share. The storage logic is in projects.ts.
 */
import { emptyProject, type Project } from '@wubl/engine';
import { downloadBlob, idbKV } from './persist.ts';
import { loadLocalModule, type LocalModule } from './modules.ts';
import { localKinds, packSong, unpackSong } from './song-file.ts';
import { Library, type ProjectInfo, type VersionInfo } from './projects.ts';
import { stampCreated, withInfo, type InfoFields } from './project-info.ts';
import type { Store } from './state.svelte.ts';

export const library = new Library(idbKV);
const OPEN = 'wubl.openProject';

export const openId = (): string | null => { try { return localStorage.getItem(OPEN); } catch { return null; } };
function setOpen(id: string | null): void {
  try { if (id) localStorage.setItem(OPEN, id); else localStorage.removeItem(OPEN); } catch { /* private mode */ }
}

/** The autosave also writes the open project. True when the song is now kept in one. */
export async function syncOpen(p: Project): Promise<boolean> {
  const id = openId();
  if (!id) return false;
  try {
    if (await library.get(id)) { await library.save(id, p); return true; }
    setOpen(null);
  } catch { /* storage unavailable */ }
  return false;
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

/**
 * Put a song on screen as a new project. The project that was open keeps what it had: its last changes are
 * written first, and the new song is kept under its own id before it goes on screen, so the autosave can never
 * write it over the old one. Every way of starting a song goes through here (New, New from, opening a file).
 */
export async function startProject(store: Store, p: Project, name?: string): Promise<ProjectInfo> {
  await syncOpen(store.project);
  const info = await library.create(stampCreated(p, Date.now()), name);
  setOpen(info.id);
  store.replaceProject((await library.load(info.id)) ?? p);
  return info;
}

export async function newProject(store: Store, name = 'untitled'): Promise<ProjectInfo> {
  return startProject(store, emptyProject(name));
}

/** Change the open song's title, authors, tags or about: one undo step. */
export function setInfo(store: Store, fields: InfoFields): Project {
  const next = withInfo(store.project, fields);
  if (typeof next === 'string') throw new Error(next);
  store.edit(() => next, { label: 'project info' });
  return store.project;
}

/** The same for a project in the list: the open one through the song on screen, any other in storage. */
export async function setProjectInfo(store: Store, id: string, fields: InfoFields): Promise<ProjectInfo> {
  if (openId() === id) { setInfo(store, fields); return library.save(id, store.project); }
  const p = await library.load(id);
  if (!p) throw new Error('that project is gone');
  const next = withInfo(p, fields);
  if (typeof next === 'string') throw new Error(next);
  return library.save(id, next);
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

/** What a save wrote: the file, how many modules went with it, and modules the song uses whose bytes are not here. */
export interface SavedSong { readonly name: string; readonly bytes: Uint8Array; readonly type: string; readonly modules: number; readonly missing: readonly string[] }

/**
 * The song as a file: `.wubl.json` when every module comes from an address or is bundled, `.wubl.zip` with
 * the modules written here inside when it uses any (see song-file.ts).
 */
export async function songFile(p: Project): Promise<SavedSong> {
  const modules = new Map<string, LocalModule>();
  const missing: string[] = [];
  for (const k of localKinds(p)) {
    const m = await loadLocalModule(k);
    if (m) modules.set(k, m); else missing.push(k);
  }
  return { ...packSong(p, modules, fileName(p.name)), missing };
}

/** Download the song (see songFile). */
export async function downloadProject(p: Project): Promise<SavedSong> {
  const f = await songFile(p);
  downloadBlob(new Blob([f.bytes as BlobPart], { type: f.type }), f.name);
  return f;
}

/** One line for the flash after a save. */
export function savedNote(f: SavedSong): string {
  const mods = f.modules ? ` with ${f.modules} module${f.modules === 1 ? '' : 's'}` : '';
  const gone = f.missing.length ? ` · ${f.missing.length} module${f.missing.length === 1 ? ' is' : 's are'} not on this machine and stayed out` : '';
  return `saved ${f.name}${mods}${gone}`;
}

/** Open a .wubl.json or .wubl.zip as a new project: the modules inside are kept here, then the song goes on screen. */
export async function openSongFile(store: Store, file: Blob): Promise<{ modules: number; skipped: number; project: ProjectInfo }> {
  const s = unpackSong(new Uint8Array(await file.arrayBuffer()));
  await store.keepModules(s.project, s.modules);
  const project = await startProject(store, s.project);
  return { modules: s.modules.size, skipped: s.skipped.length, project };
}

/**
 * Sharing without a server: the project file's text goes to the clipboard (paste it anywhere,
 * OPEN FILE or the agent's project open reads it back). Text can't carry modules written here: a song
 * that uses any downloads as a .wubl.zip instead, as it does when the browser refuses the clipboard.
 */
export async function shareProject(p: Project): Promise<'clipboard' | 'download' | 'modules'> {
  if (localKinds(p).length) {
    await downloadProject(p);
    return 'modules';
  }
  try {
    await navigator.clipboard.writeText(JSON.stringify(p));
    return 'clipboard';
  } catch {
    await downloadProject(p);
    return 'download';
  }
}
