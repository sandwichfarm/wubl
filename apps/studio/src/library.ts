/**
 * The studio side of projects: which project is open, and the actions the Projects panel,
 * the keys and the agent share. The storage logic is in projects.ts.
 */
import { emptyProject, type DevicePin, type Project, type SongOrigin } from '@wubl/engine';
import { ALL_RIGHTS_RESERVED } from './licenses/catalogue.ts';
import { settings } from './settings/instance.ts';
import { downloadBlob, idbKV } from './persist.ts';
import { loadLocalModule, type LocalModule } from './modules.ts';
import { addressRefs, localKinds, needsZip, packSong, songSamples, unpackSong, withSignedCopies, type AddressCopy, type SampleBytes } from './song-file.ts';
import type { ConvFile, Imported } from './agent/conversation-file.ts';
import { getSample, sampleInfo } from './samples.ts';
import { Library, type ProjectInfo, type VersionInfo } from './projects.ts';
import { stampCreated, stampLicense, stampOrigin, withInfo, type InfoFields } from './project-info.ts';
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
  const info = await library.create(stampLicense(stampCreated(p, Date.now()), String(settings.get('sharing.default_license'))), name);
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

/** What a save wrote: the file, what went with it, and what the song uses whose bytes are not here. */
export interface SavedSong {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly type: string;
  /** Modules that went in (written here or loaded by address). */
  readonly modules: number;
  readonly samples: number;
  /** Agent conversations that went in (only when asked for). */
  readonly conversations: number;
  /** Modules and samples the song uses that could not go in. */
  readonly missing: readonly string[];
}

/**
 * Where a save finds copies of the modules the song loads by address: the signed manifest and its blobs, as
 * resolved this session or kept from a song file. Null when there is none (the address is then left to the network).
 */
export type AddressCopies = (address: string, pin?: DevicePin) => Promise<AddressCopy | null>;
let addressCopies: AddressCopies = async () => null;
/** The studio says where address copies come from (see modules.ts). */
export function setAddressCopies(f: AddressCopies): void { addressCopies = f; }

/** Where a song file's agent conversations come from and go to (the AGENT panel, see App.svelte). */
export interface SongConversations {
  /** The conversations of a project, as files. */
  collect(project: string | null): Promise<ConvFile[]>;
  /** Keep conversations that came with a song file in that project; returns how many were kept. */
  keep(list: readonly Imported[], project: { id: string; name: string }): Promise<number>;
}
let songConversations: SongConversations | null = null;
export function setSongConversations(c: SongConversations | null): void { songConversations = c; }

export interface SongFileOptions {
  /** Put this project's agent conversations in the file (it is then a .wubl.zip); null: an unsaved song's. Left out (off) unless the person asks. */
  readonly conversationsOf?: string | null;
}

/**
 * The song as a file: `.wubl.json` when it needs nothing from this browser profile, `.wubl.zip` with the modules
 * (written here or loaded by address) and the samples it uses inside otherwise (see song-file.ts). With
 * `conversationsOf`, that project's agent conversations go in too.
 */
export async function songFile(p: Project, opts: SongFileOptions = {}): Promise<SavedSong> {
  const modules = new Map<string, LocalModule>();
  const samples = new Map<string, SampleBytes>();
  const addresses = new Map<string, AddressCopy>();
  const missing: string[] = [];
  for (const k of localKinds(p)) {
    const m = await loadLocalModule(k);
    if (m) modules.set(k, m); else missing.push(k);
  }
  for (const id of songSamples(p)) {
    const pcm = await getSample(id);
    const info = pcm && (await sampleInfo(id));
    if (!pcm) { missing.push(id); continue; }
    samples.set(id, { pcm, name: info?.name ?? 'sample', ...(info?.about ? { about: info.about } : {}), ...(info?.generated ? { generated: info.generated } : {}), ...(info?.editOf ? { editOf: info.editOf } : {}) });
  }
  for (const { key, address, pin } of addressRefs(p)) {
    const c = await addressCopies(address, pin).catch(() => null);
    if (c) addresses.set(key, c); else missing.push(address);
  }
  const conversations = opts.conversationsOf !== undefined && songConversations ? await songConversations.collect(opts.conversationsOf) : [];
  return { ...packSong(p, { modules, samples, addresses, conversations }, fileName(p.name)), missing };
}

/** Download the song (see songFile). */
export async function downloadProject(p: Project, opts: SongFileOptions = {}): Promise<SavedSong> {
  const f = await songFile(p, opts);
  downloadBlob(new Blob([f.bytes as BlobPart], { type: f.type }), f.name);
  return f;
}

const count = (n: number, what: string, plural = `${what}s`) => `${n} ${n === 1 ? what : plural}`;
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '');

/** One line for the flash after a save. */
export function savedNote(f: SavedSong): string {
  const parts = [f.modules ? count(f.modules, 'module') : '', f.samples ? count(f.samples, 'sample') : '', f.conversations ? count(f.conversations, 'agent conversation') : ''].filter(Boolean);
  const gone = f.missing.length ? ` · ${f.missing.length} ${f.missing.length === 1 ? 'is' : 'are'} not on this machine and stayed out` : '';
  return `saved ${f.name}${parts.length ? ` with ${list(parts)}` : ''}${gone}`;
}

/** What opening a song file brought in, and what it could not. */
export interface OpenedNote {
  readonly name: string;
  readonly modules: number;
  readonly samples: number;
  /** Agent conversations that came with it, kept in the new project. */
  readonly conversations: number;
  /** Modules written elsewhere and samples the song uses that neither came with it nor are here: they stay stopped or silent. */
  readonly skipped: number;
  /** Samples the store refused (it is full): the clips that use them stay silent. */
  readonly refused: readonly string[];
  /** The project the song became. */
  readonly project: ProjectInfo;
}

/** One line for the flash after an open. */
export function openedNote(r: OpenedNote): string {
  const parts = [r.modules ? count(r.modules, 'module') : '', r.samples ? count(r.samples, 'sample') : '', r.conversations ? count(r.conversations, 'agent conversation') : ''].filter(Boolean);
  const skipped = r.skipped ? ` · ${count(r.skipped, 'module or sample', 'modules or samples')} it uses ${r.skipped === 1 ? 'is' : 'are'} not on this machine` : '';
  const refused = r.refused.length ? ` · ${count(r.refused.length, 'sample')} not kept: ${r.refused[0]}` : '';
  return `opened ${r.name} as a new project${parts.length ? ` with ${list(parts)}` : ''}${skipped}${refused}`;
}

/**
 * Open a song file (.wubl.json or .wubl.zip, told apart by its bytes): what came with it is kept here, the song
 * goes on screen and becomes a project of its own in PROJECTS (the project that was open keeps what it had).
 */
export async function openSongFile(store: Store, file: Blob | Uint8Array, opts: { origin?: SongOrigin } = {}): Promise<OpenedNote> {
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  const s = unpackSong(bytes);
  const { refused, signedCopies } = await store.keepSongParts(s.project, s);
  const song = signedCopies ? withSignedCopies(s.project, signedCopies) : s.project;
  // A song from DISCOVER keeps the licence its signed event carried, not what its project.json says.
  const project = await startProject(store, opts.origin ? stampOrigin(song, opts.origin, ALL_RIGHTS_RESERVED) : song);
  // What the song needs that is neither in the file nor already here (a .wubl.json carries none of it).
  // Modules loaded by address are left out: they are fetched from their address.
  const blocked = signedCopies ? [...signedCopies.values()].filter(selection => typeof selection === 'string').length : 0;
  let skipped = blocked;
  for (const k of localKinds(s.project)) if (!s.modules.has(k) && !(await loadLocalModule(k))) skipped++;
  for (const id of songSamples(s.project)) if (!s.samples.has(id) && !(await getSample(id))) skipped++;
  // Conversations that came with it belong to the new project (a failure to keep them doesn't undo the open).
  let conversations = 0;
  if (s.conversations.length && songConversations) {
    try { conversations = await songConversations.keep(s.conversations, { id: project.id, name: project.name }); } catch { /* the song is open; its conversations are not */ }
  }
  return { name: store.project.name, modules: s.modules.size + s.addresses.size - blocked, samples: s.samples.size - refused.length, conversations, skipped, refused, project };
}

/**
 * Sharing without a server: the project file's text goes to the clipboard (paste it anywhere,
 * OPEN FILE or the agent's project open reads it back). Text can't carry modules or samples: a song
 * that uses any downloads as a .wubl.zip instead, as it does when the browser refuses the clipboard.
 */
export async function shareProject(p: Project): Promise<'clipboard' | 'download' | 'modules'> {
  if (needsZip(p)) {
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
