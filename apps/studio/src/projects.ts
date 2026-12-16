/**
 * Projects and named versions kept in the studio (IndexedDB in the browser, any key-value store in tests).
 * A project's song lives in the `projects` store under its id (as older keyed saves already did);
 * its name, times and version list live in `meta`; each version's song in `versions` under `id@n`.
 * Next to each project's name the meta store keeps a copy of its info (authors, tags, about) and of its song facts
 * (bpm, length, tracks…: project-info.ts), refreshed on every save, so the list sorts and filters without opening
 * every song. The song stays the truth: an entry without the copy (saved before there was one) gets it on read.
 */
import { checkProject, normalizeProject, type Project } from '@wubl/engine';
import { songFacts, stampCreated, type SongFacts } from './project-info.ts';

export type StoreName = 'projects' | 'meta' | 'versions';
export interface KV {
  get(store: StoreName, key: string): Promise<unknown>;
  put(store: StoreName, key: string, value: unknown): Promise<void>;
  del(store: StoreName, key: string): Promise<void>;
  keys(store: StoreName): Promise<string[]>;
}

export interface VersionInfo { readonly n: number; readonly label: string; readonly at: number }
export interface ProjectInfo {
  readonly id: string;
  readonly name: string;
  readonly created: number;
  readonly updated: number;
  readonly versions: readonly VersionInfo[];
  readonly authors?: readonly string[];
  readonly tags?: readonly string[];
  readonly about?: string;
  readonly facts?: SongFacts;
}

/** What `list` keeps: a text query (name, tag, author, about, version label), tags (all of them) and a bpm range. */
export interface ListFilter { readonly query?: string; readonly tags?: readonly string[]; readonly bpm?: readonly [number, number] }
export type SortKey = 'updated' | 'created' | 'name' | 'bpm' | 'length';

/** The info the meta store keeps for a song. */
function imprint(p: Project): Pick<ProjectInfo, 'authors' | 'tags' | 'about' | 'facts'> {
  return { authors: p.meta?.authors ?? [], tags: p.meta?.tags ?? [], about: p.meta?.about ?? '', facts: songFacts(p) };
}

/** Every tag in use, most used first. */
export function tagCounts(list: readonly ProjectInfo[]): { tag: string; count: number }[] {
  const n = new Map<string, number>();
  for (const p of list) for (const t of p.tags ?? []) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function sortProjects(list: readonly ProjectInfo[], by: SortKey): ProjectInfo[] {
  const key: Record<SortKey, (p: ProjectInfo) => number | string> = {
    updated: (p) => -p.updated,
    created: (p) => -p.created,
    name: (p) => p.name.toLowerCase(),
    bpm: (p) => p.facts?.bpm ?? 0,
    length: (p) => -(p.facts?.seconds ?? 0),
  };
  const k = key[by];
  return [...list].sort((a, b) => { const x = k(a), y = k(b); return x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name); });
}

const AUTOSAVE = 'current';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const asProject = (raw: unknown): Project | null => {
  if (!raw) return null;
  const p = checkProject(raw);
  return typeof p === 'string' ? null : normalizeProject(p);
};
export const cleanName = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 80);

/** "10:21" today, "yesterday", else "dec 12". */
export function when(at: number, now = Date.now()): string {
  const d = new Date(at), n = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86_400_000);
  if (diff === 0) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (diff === 1) return 'yesterday';
  return `${d.toLocaleString('en', { month: 'short' }).toLowerCase()} ${d.getDate()}`;
}

export class Library {
  constructor(private kv: KV, private now: () => number = Date.now, private newId: () => string = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`) {}

  private async meta(id: string): Promise<ProjectInfo | null> {
    const m = (await this.kv.get('meta', id)) as ProjectInfo | undefined;
    if (m?.facts) return m;
    // A song saved under a key before projects had metadata, or an entry from before the info copy: fill it in.
    const p = asProject(await this.kv.get('projects', id));
    if (!p) return m ?? null;
    const t = this.now();
    const info: ProjectInfo = m ? { ...m, ...imprint(p) } : { id, name: cleanName(p.name) || id, created: p.meta?.created ?? t, updated: t, versions: [], ...imprint(p) };
    await this.kv.put('meta', id, info);
    return info;
  }

  /**
   * Every project, most recently changed first. A string is a text query (name, tag, author, about, version
   * label); a filter also takes tags (a project must have all of them) and a bpm range.
   */
  async list(filter: string | ListFilter = ''): Promise<ProjectInfo[]> {
    const f: ListFilter = typeof filter === 'string' ? { query: filter } : filter;
    const ids = new Set([...(await this.kv.keys('projects')), ...(await this.kv.keys('meta'))]);
    ids.delete(AUTOSAVE);
    const all = (await Promise.all([...ids].map((id) => this.meta(id)))).filter((m): m is ProjectInfo => !!m);
    const q = (f.query ?? '').trim().toLowerCase();
    const tags = (f.tags ?? []).map((t) => t.toLowerCase());
    const has = (s: string | undefined) => !!s && s.toLowerCase().includes(q);
    return sortProjects(all.filter((m) =>
      (!q || has(m.name) || (m.tags ?? []).some(has) || (m.authors ?? []).some(has) || has(m.about) || m.versions.some((v) => has(v.label)))
      && tags.every((t) => (m.tags ?? []).includes(t))
      && (!f.bpm || (!!m.facts && m.facts.bpm >= f.bpm[0] && m.facts.bpm <= f.bpm[1]))), 'updated');
  }

  async get(id: string): Promise<ProjectInfo | null> { return id === AUTOSAVE ? null : this.meta(id); }

  async load(id: string): Promise<Project | null> { return id === AUTOSAVE ? null : asProject(await this.kv.get('projects', id)); }

  /** Keep a song as a new project; its name is the song's unless given. */
  async create(p: Project, name?: string): Promise<ProjectInfo> {
    const id = this.newId();
    const n = cleanName(name ?? p.name) || 'untitled';
    const t = this.now();
    const song = stampCreated({ ...p, name: n }, t);
    const info: ProjectInfo = { id, name: n, created: song.meta?.created ?? t, updated: t, versions: [], ...imprint(song) };
    await this.kv.put('projects', id, clone(song));
    await this.kv.put('meta', id, info);
    return info;
  }

  /** Write the song into its project (the autosave of an open project). */
  async save(id: string, p: Project): Promise<ProjectInfo> {
    const m = await this.need(id);
    const song = stampCreated(p, m.created);
    const info: ProjectInfo = { ...m, name: cleanName(p.name) || m.name, updated: this.now(), ...imprint(song) };
    await this.kv.put('projects', id, clone(song));
    await this.kv.put('meta', id, info);
    return info;
  }

  async saveVersion(id: string, p: Project, label?: string): Promise<VersionInfo> {
    const m = await this.need(id);
    const n = Math.max(0, ...m.versions.map((v) => v.n)) + 1;
    const v: VersionInfo = { n, label: cleanName(label ?? '') || `version ${n}`, at: this.now() };
    const song = stampCreated(p, m.created);
    await this.kv.put('versions', `${id}@${n}`, clone(song));
    await this.kv.put('projects', id, clone(song));
    await this.kv.put('meta', id, { ...m, name: cleanName(p.name) || m.name, updated: v.at, versions: [v, ...m.versions], ...imprint(song) });
    return v;
  }

  async loadVersion(id: string, n: number): Promise<Project | null> {
    const m = await this.need(id);
    if (!m.versions.some((v) => v.n === n)) return null;
    return asProject(await this.kv.get('versions', `${id}@${n}`));
  }

  /** A fork: the song as it is now, under a new name, with no versions yet. */
  async duplicate(id: string, name?: string): Promise<ProjectInfo> {
    const m = await this.need(id);
    const p = await this.load(id);
    if (!p) throw new Error(`${m.name} has no song saved`);
    const taken = new Set((await this.list()).map((x) => x.name));
    let n = cleanName(name ?? '') || `${m.name} copy`;
    for (let i = 2; !name && taken.has(n); i++) n = `${m.name} copy ${i}`;
    // A fork is a new song: it gets its own birth date.
    const { meta, ...rest } = p;
    const { created: _c, ...keep } = meta ?? {};
    return this.create({ ...rest, ...(Object.keys(keep).length ? { meta: keep } : {}) }, n);
  }

  async rename(id: string, name: string): Promise<ProjectInfo> {
    const m = await this.need(id);
    const n = cleanName(name);
    if (!n) throw new Error('a project needs a name');
    const p = await this.load(id);
    if (p) await this.kv.put('projects', id, clone({ ...p, name: n }));
    const info: ProjectInfo = { ...m, name: n, updated: this.now() };
    await this.kv.put('meta', id, info);
    return info;
  }

  async remove(id: string): Promise<void> {
    const m = await this.need(id);
    for (const v of m.versions) await this.kv.del('versions', `${id}@${v.n}`);
    await this.kv.del('projects', id);
    await this.kv.del('meta', id);
  }

  private async need(id: string): Promise<ProjectInfo> {
    const m = await this.get(id);
    if (!m) throw new Error(`no project ${id}`);
    return m;
  }
}

/** An in-memory store: tests, and a fallback when IndexedDB is unavailable. */
export function memoryKV(): KV {
  const s = { projects: new Map<string, unknown>(), meta: new Map<string, unknown>(), versions: new Map<string, unknown>() };
  return {
    get: async (st, k) => { const v = s[st].get(k); return v === undefined ? undefined : clone(v); },
    put: async (st, k, v) => { s[st].set(k, clone(v)); },
    del: async (st, k) => { s[st].delete(k); },
    keys: async (st) => [...s[st].keys()],
  };
}
