/**
 * The open studio project as `ProjectAssetsInput`: the song (its unpacked song-file bundle, packSong layout, never the
 * conversations), the modules written here, the samples it plays, its clips and the user presets of the modules it
 * uses. Built-in modules are named by id; modules loaded by address are someone else's. Everything the browser
 * profile holds (IndexedDB modules and samples, localStorage presets) comes in through `ProjectSources`, so this
 * file has no storage of its own and unit tests run it on plain objects. Loaded lazily by the publishing session.
 */
import { allChains, clipBars, meterMap, projectFileJson, sceneMeter, songEnd, type Meter, type Project } from '@wubl/engine';
import type { ClipInput, Preset, Role, UnsignedEvent } from '@wubl/nostr';
import { tempoAtTick } from '../arrange.ts';
import { DEFAULT_LICENSE, licenseId, sampleLicense } from '../licenses/catalogue.ts';
import { licensedWav } from '../licenses/wav.ts';
import { noteName, parseKey } from '../music/theory.ts';
import { songFacts } from '../project-info.ts';
import { addressKinds, localKinds, songSamples, type AddressCopy } from '../song-file.ts';
import { contentHash, hashChunked, slug, type BundleFile, type ProjectAssetsInput } from './assets.ts';
import { activityTag, wavePreview, type WavePreview } from './preview-hints.ts';
import type { KV } from './store.ts';
import type { Targets } from './queue.ts';

export interface LocalModuleLike { readonly html: string; readonly title: string; readonly source?: string; readonly parent?: string; readonly note?: string; readonly at?: number }
export interface SampleInfoLike { readonly name: string; readonly about?: unknown; readonly generated?: unknown; readonly editOf?: { readonly from: string; readonly how: string } }
interface WavMeasurement { sha256: string; size: number; preview?: WavePreview }

/** Where the project's parts live (the app passes modules.ts, samples.ts and presets.ts; tests pass maps). */
export interface ProjectSources {
  loadModule(kind: string): Promise<LocalModuleLike | null>;
  getSample(id: string): Promise<Float32Array | null>;
  sampleInfo(id: string): Promise<SampleInfoLike | null>;
  /** The published WAV's measurements and bytes (its licence in INFO), made off the main thread. Null: use `getSample` here. */
  measureWav?(id: string, license: string): Promise<WavMeasurement | null>;
  wavBytes?(id: string, license: string): Promise<Uint8Array | null>;
  /** The licence for a song that names none, and for EVERYTHING OF MINE (SETTINGS › SHARING). Default: all rights reserved. */
  defaultLicense?: string;
  /** The user's own presets for a module kind (name → params). */
  userPresets(kind: string): Record<string, Record<string, number>>;
  /** A module loaded by address, as kept for song files. Absent: the bundle leaves addresses out. */
  addressCopy?(address: string): Promise<AddressCopy | null>;
  /** sha256 hex of the module's parameter interface; default: a hash of the preset's parameter ids. */
  paramsHash?(kind: string): string | undefined;
  /** Display title of a built-in module. */
  title?(kind: string): string | undefined;
  /** The module's own role (built-in registry, else its hello as seen on this device); outside a song this is all there is. */
  role?(kind: string): Role | undefined;
}

const LOCAL = /^sha256:([0-9a-f]{64})$/;
const ADDRESS = /^(nostr:)?(naddr1|nevent1)[0-9a-z]+$/;
const utf8 = (s: string) => new TextEncoder().encode(s);
const PROJECT_MIME = 'application/vnd.wubl.project+json';

/** IDs are content addresses (and the licence is in the file). Reuse the measurements across clips, the library and later publish plans. */
const wavCache = new Map<string, WavMeasurement>();
export const clearWavCache = () => wavCache.clear();

/** One sample's WAV as a lazily loaded file: hashed once (in chunks), read again from the store when uploaded. */
async function sampleFile(id: string, src: ProjectSources, license: string): Promise<(WavMeasurement & { load(): Promise<Uint8Array> }) | null> {
  const load = async () => {
    const made = await src.wavBytes?.(id, license);
    if (made) return made;
    const pcm = await src.getSample(id);
    if (!pcm) throw new Error('Sample ' + id + ' is no longer in this browser');
    return licensedWav(pcm, license);
  };
  const key = id + '|' + license;
  let known = wavCache.get(key) ?? await src.measureWav?.(id, license) ?? undefined;
  if (!known) {
    const pcm = await src.getSample(id);
    if (!pcm) return null;
    const bytes = licensedWav(pcm, license);
    known = { sha256: await hashChunked(bytes), size: bytes.byteLength, preview: wavePreview(pcm) };
  }
  wavCache.set(key, known);
  return { ...known, load };
}

/** The song's licence: its own, else the default from settings, else all rights reserved. */
export const songLicense = (p: Project, fallback?: string) => licenseId(p.meta?.license) ?? fallback ?? DEFAULT_LICENSE;
const licenseOfSample = (info: SampleInfoLike | null, song: string) => sampleLicense(info?.about, song);
/** A sample's licence, named on its item only when it differs from the song's. */
const ownLicense = (own: string, song: string) => (own !== song ? { license: own } : {});
/** The published song this one was opened from, for its `remix` link and credit. */
const originOfSong = (p: Project) => { const o = p.meta?.origin; return o ? { origin: { address: o.address, pubkey: o.pubkey } } : {}; };

/** The role a module plays in this song: an instrument if any chain has it in the instrument slot. */
function roles(p: Project): Map<string, Role> {
  const out = new Map<string, Role>();
  for (const c of allChains(p, { frozen: true })) {
    if (c.instrument) out.set(c.instrument.kind, 'instrument');
    for (const e of c.effects) if (!out.has(e.kind)) out.set(e.kind, 'effect');
  }
  return out;
}

/** Every module kind on any chain (tracks, frozen ones too, returns, master). */
function moduleKinds(p: Project): string[] {
  const out = new Set<string>();
  for (const c of allChains(p, { frozen: true })) for (const d of [c.instrument, ...c.effects]) if (d) out.add(d.kind);
  return [...out].sort();
}

/**
 * A local module's NIP-5D manifest (kind 35129, current artifact-hash form, as kehto's resolveNapplet reads it): one `d`,
 * one `x` (sha256 of index.html, the only file), `title`, and a non-empty plain-text description as content (kehto
 * rejects an empty one; a module keeps no description of its own, only a patch note, so it is generated). Blossom `server` tags are added when the job's targets are known (queue.ts), and the `t` topics
 * by `tagManifest`.
 */
export function moduleManifest(owner: string, d: string, sha: string, m: Pick<LocalModuleLike, 'title'>, role: Role): UnsignedEvent {
  return { pubkey: owner, kind: 35129, created_at: Math.floor(Date.now() / 1000), content: `${m.title}: a wubl ${role} module.`,
    tags: [['d', d], ['x', sha], ['title', m.title]] };
}

const json = (v: unknown) => utf8(JSON.stringify(v, null, 1));

function musicalFacets(bpm: number, meter: Meter | undefined, bars: number | null): string[] {
  const facets = ['bpm:' + Math.round(bpm), meter ? `sig:${meter.beats}/${meter.unit}` : 'sig:4/4'];
  if (bars && Number.isInteger(bars)) facets.push('bars:' + bars);
  return facets;
}

export function songPreview(p: Project, modules: number, samples: number) {
  const facts = songFacts(p), end = songEnd(p.arrangement);
  const firstScene = end ? -1 : p.scenes.findIndex((_, i) => p.tracks.some(t => t.slots[i]));
  const meter = firstScene < 0 ? meterMap(p.arrangement?.meter).meter(0) : sceneMeter(p, firstScene);
  // A tempo point at the start overrides the project tempo, including the first step of a ramp.
  const bpm = end && p.arrangement?.tempo?.[0]?.tick === 0 ? tempoAtTick(p.arrangement, p.bpm, 0) : p.bpm;
  const facets = musicalFacets(bpm, meter, facts.bars);
  // A large song lists only project.json. Give the reader the totals without opening the tree.
  facets.push('tracks:' + facts.tracks, 'clips:' + facts.clips, 'modules:' + modules, 'samples:' + samples);
  // The key field can be free text. Only publish a recognized major/minor pitch class as a search label.
  if (facts.key) {
    try {
      const { root, mode } = parseKey(facts.key);
      if (mode === 'minor' || mode === 'major') facets.push('key:' + noteName(60 + root).slice(0, -1).toLowerCase() + (mode === 'minor' ? 'm' : ''));
    } catch { /* No single key to label. */ }
  }
  return { facets, duration: facts.seconds === null ? undefined : Math.round(facts.seconds), activity: activityTag(p, end) };
}

/** Map a studio project to what `projectAssets` enumerates. Missing modules or samples are left out (`missing`). */
export async function projectInput(p: Project, projectId: string, src: ProjectSources): Promise<ProjectAssetsInput & { missing: string[] }> {
  const missing: string[] = [];
  const license = songLicense(p, src.defaultLicense);
  const role = roles(p);
  const song: BundleFile[] = [{ path: 'project.json', mime: PROJECT_MIME, role: 'project', bytes: utf8(projectFileJson(p)) }];
  const modules: NonNullable<ProjectAssetsInput['modules']> = [];

  // Modules written here: the HTML is both the module's own file and the bundle's modules/<hex>.html (same sha, one upload).
  const localMeta: Record<string, Omit<LocalModuleLike, 'html'>> = {};
  const found: { kind: string; sha: string; m: LocalModuleLike; bytes: Uint8Array; line: { hex: string; title: string }[] }[] = [];
  for (const kind of localKinds(p)) {
    const m = await src.loadModule(kind);
    if (!m) { missing.push(kind); continue; }
    const sha = LOCAL.exec(kind)![1]!;
    const { html, ...rest } = m;
    localMeta[kind] = rest;
    const bytes = utf8(html);
    song.push({ path: `modules/${sha}.html`, mime: 'text/html', bytes });
    found.push({ kind, sha, m, bytes, line: await lineageOf(kind, m, src) });
  }
  // A patched module keeps its lineage's root (oldest version): one ledger key and one d-tag for every version, so a
  // new version replaces the same addressable coordinate and shows MODIFIED, not DRAFT. Unpatched: root = itself.
  // Two versions of one lineage in the same song would share a coordinate, so then each is filed under its own hash.
  const rootsUsed = new Map<string, number>();
  for (const f of found) { const r = f.line.at(-1)!.hex; rootsUsed.set(r, (rootsUsed.get(r) ?? 0) + 1); }
  const rootKind = new Map<string, string>();
  for (const { kind, sha, m, bytes, line } of found) {
    const root = rootsUsed.get(line.at(-1)!.hex)! > 1 ? line[0]! : line.at(-1)!;
    rootKind.set(kind, 'sha256:' + root.hex);
    const d = slug(root.title + '-' + root.hex.slice(0, 8));
    modules.push({
      source: 'local', sha, root: root.hex, ...(line.length > 1 ? { aliases: line.map(v => v.hex) } : {}), title: m.title, role: role.get(kind) ?? 'effect', d,
      manifest: (owner): UnsignedEvent => moduleManifest(owner, d, sha, m, role.get(kind) ?? 'effect'),
      files: [{ path: 'index.html', mime: 'text/html', bytes }],
    });
  }
  if (Object.keys(localMeta).length) song.push({ path: 'modules.json', mime: 'application/json', bytes: json(localMeta) });

  // Samples: the same WAV is the sample item's file and the bundle's samples/<hex>.wav.
  const samples: NonNullable<ProjectAssetsInput['samples']> = [];
  const sampleMeta: Record<string, unknown> = {};
  const files = new Map<string, NonNullable<Awaited<ReturnType<typeof sampleFile>>>>();
  for (const id of songSamples(p)) {
    const info = await src.sampleInfo(id);
    const own = licenseOfSample(info, license);
    const f = await sampleFile(id, src, own);
    if (!f) { missing.push(id); continue; }
    files.set(id, f);
    const name = info?.name ?? 'sample';
    sampleMeta[id] = { name, ...(info?.about ? { about: info.about } : {}), ...(info?.generated ? { generated: info.generated } : {}), ...(info?.editOf ? { editOf: info.editOf } : {}) };
    song.push({ path: `samples/${id.slice(7)}.wav`, mime: 'audio/wav', ...f });
    samples.push({ id, title: name, mime: 'audio/wav', subtype: 'one-shot', ...ownLicense(own, license), ...f });
  }
  if (Object.keys(sampleMeta).length) song.push({ path: 'samples.json', mime: 'application/json', bytes: json(sampleMeta) });

  // Modules loaded by address: carried in the bundle like a song file does, never published as ours.
  const addrMeta: Record<string, { title: string; event: Record<string, unknown>; blobs: string[] }> = {};
  for (const a of addressKinds(p)) {
    const c = await src.addressCopy?.(a).catch(() => null);
    modules.push({ source: 'address', address: a, title: c?.title });
    if (!c) { if (src.addressCopy) missing.push(a); continue; }
    for (const [hex, b] of c.blobs) song.push({ path: `blobs/${hex}`, mime: 'application/octet-stream', bytes: b });
    addrMeta[a] = { title: c.title, event: c.event, blobs: [...c.blobs.keys()] };
  }
  if (Object.keys(addrMeta).length) song.push({ path: 'addresses.json', mime: 'application/json', bytes: json(addrMeta) });

  const kinds = moduleKinds(p);
  for (const kind of kinds) if (!LOCAL.test(kind) && !ADDRESS.test(kind)) modules.push({ source: 'built-in', id: kind, title: src.title?.(kind) });

  // Clips in the project's tracks (not saved variants). An audio clip carries its sample's WAV.
  const clips: NonNullable<ProjectAssetsInput['clips']> = [];
  const seenClips = new Set<string>();
  for (const t of p.tracks) {
    for (const c of t.slots) {
      // One clip can sit in several slots (scenes share it): it is one item, published once.
      if (!c || seenClips.has(c.id)) continue;
      seenClips.add(c.id);
      const clip: ClipInput = {
        id: c.id, name: c.name, lengthTicks: c.lengthTicks,
        notes: c.notes.map(n => ({ tick: n.tick, dur: n.dur, pitch: n.pitch, vel: n.vel, ...(n.fx?.length ? { fx: n.fx } : {}) })),
        ...(c.audio ? { audio: { ...c.audio } } : {}),
        ...(c.torus ? { torus: c.torus } : {}),
      };
      const sample = c.audio ? files.get(c.audio.sample) : undefined;
      if (c.audio && !sample) continue; // its sample is missing: the clip can't be published on its own
      clips.push({ id: c.id, title: c.name || c.id, subtype: c.audio ? 'audio' : t.instrument?.kind === 'drums' ? 'drums' : 'notes', clip,
        facets: musicalFacets(c.audio?.bpm ?? p.bpm, c.meter, clipBars(c)),
        ...(sample ? { sample: { id: c.audio!.sample, ...sample } } : {}) });
    }
  }

  // The user's presets for the modules the song uses (built-in or written here; address modules are linked by naddr, left out).
  const presets: NonNullable<ProjectAssetsInput['presets']> = [];
  for (const kind of kinds) {
    if (ADDRESS.test(kind)) continue;
    const module = LOCAL.test(kind) ? 'wubl:' + kind : 'wubl:device:' + kind;
    for (const [name, params] of Object.entries(src.userPresets(kind))) {
      const preset: Preset = { format: 'wubl.preset/1', module, params };
      presets.push({ moduleKind: rootKind.get(kind) ?? kind, name, role: role.get(kind) ?? src.role?.(kind) ?? 'effect', params: src.paramsHash?.(kind) ?? contentHash(Object.keys(params).sort()), preset });
    }
  }

  return { projectId, title: p.name || 'untitled', license, ...originOfSong(p), song, songPreview: songPreview(p, modules.length, samples.length), modules, samples, clips, presets, missing };
}

/** What this browser keeps, for EVERYTHING OF MINE (the app passes modules.ts, samples.ts and presets.ts). */
export interface LibraryLists {
  /** Every local module kind (`sha256:` kinds), every version. */
  modules: readonly string[];
  /** Every stored sample id. */
  samples: readonly string[];
  /** Module kinds that have user presets. */
  presetKinds: readonly string[];
}

/**
 * Every own item kept in this browser, outside any song: local modules (the latest version of each lineage, filed
 * under its root like in a song), samples and user presets. No song and no clips; built-in and address modules are
 * never ours. Feed it to `projectAssets` and drop the song row.
 */
export async function libraryInput(src: ProjectSources, lists: LibraryLists): Promise<ProjectAssetsInput & { missing: string[] }> {
  const missing: string[] = [];
  const found: { kind: string; sha: string; m: LocalModuleLike; line: { hex: string; title: string }[] }[] = [];
  for (const kind of new Set(lists.modules)) {
    const sha = LOCAL.exec(kind)?.[1];
    if (!sha) continue;
    const m = await src.loadModule(kind);
    if (!m) { missing.push(kind); continue; }
    found.push({ kind, sha, m, line: await lineageOf(kind, m, src) });
  }
  const parents = new Set(found.map(f => f.m.parent).filter(Boolean));
  const rootKind = new Map<string, string>();
  const heads = new Map<string, (typeof found)[number]>();
  for (const f of found) {
    const root = f.line.at(-1)!.hex;
    rootKind.set(f.kind, 'sha256:' + root);
    if (parents.has(f.kind)) continue; // an older version: its newer one goes
    const cur = heads.get(root);
    if (!cur || (f.m.at ?? 0) > (cur.m.at ?? 0)) heads.set(root, f);
  }
  const modules: NonNullable<ProjectAssetsInput['modules']> = [];
  for (const { kind, sha, m, line } of heads.values()) {
    const root = line.at(-1)!;
    const d = slug(root.title + '-' + root.hex.slice(0, 8));
    const bytes = utf8(m.html);
    modules.push({
      source: 'local', sha, root: root.hex, ...(line.length > 1 ? { aliases: line.map(v => v.hex) } : {}), title: m.title, role: src.role?.(kind) ?? 'effect', d,
      manifest: (owner): UnsignedEvent => moduleManifest(owner, d, sha, m, src.role?.(kind) ?? 'effect'),
      files: [{ path: 'index.html', mime: 'text/html', bytes }],
    });
  }
  const license = src.defaultLicense ?? DEFAULT_LICENSE;
  const samples: NonNullable<ProjectAssetsInput['samples']> = [];
  for (const id of new Set(lists.samples)) {
    const info = await src.sampleInfo(id);
    const own = sampleLicense(info?.about, license);
    const f = await sampleFile(id, src, own);
    if (!f) { missing.push(id); continue; }
    samples.push({ id, title: info?.name ?? 'sample', mime: 'audio/wav', subtype: 'one-shot', ...ownLicense(own, license), ...f });
  }
  const presets: NonNullable<ProjectAssetsInput['presets']> = [];
  for (const kind of new Set(lists.presetKinds)) {
    if (ADDRESS.test(kind)) continue;
    const module = LOCAL.test(kind) ? 'wubl:' + kind : 'wubl:device:' + kind;
    for (const [name, params] of Object.entries(src.userPresets(kind))) {
      const preset: Preset = { format: 'wubl.preset/1', module, params };
      presets.push({ moduleKind: rootKind.get(kind) ?? kind, name, role: src.role?.(kind) ?? 'effect', params: src.paramsHash?.(kind) ?? contentHash(Object.keys(params).sort()), preset });
    }
  }
  return { projectId: 'library', title: 'library', license, song: [], modules, samples, presets, missing };
}

/** A local module's versions, itself first then each parent, oldest (the root) last; stops at a missing or repeated parent (max 50). */
export async function lineageOf(kind: string, m: LocalModuleLike, src: Pick<ProjectSources, 'loadModule'>): Promise<{ hex: string; title: string }[]> {
  const out = [{ hex: LOCAL.exec(kind)![1]!, title: m.title }];
  let parent = m.parent;
  while (parent && out.length < 50) {
    const hex = LOCAL.exec(parent)?.[1];
    if (!hex || out.some(v => v.hex === hex)) break;
    const pm = await src.loadModule(parent);
    if (!pm) break;
    out.push({ hex, title: pm.title });
    parent = pm.parent;
  }
  return out;
}

/** Same shape as projects.ts `KV` (the studio's IndexedDB stores), without importing it. */
export interface StoreKV<S extends string = string> {
  get(store: S, key: string): Promise<unknown>;
  put(store: S, key: string, value: unknown): Promise<void>;
  del(store: S, key: string): Promise<void>;
}

/**
 * The nostr modules' `KV` on top of a store-based KV (persist.ts `idbKV`-like). Keys are prefixed. Never point this at
 * `projects` or `meta`: the project library lists those stores' keys as projects.
 */
export function storeKV<S extends string>(kv: StoreKV<S>, store: S, prefix = 'nostr:'): KV {
  return {
    get: key => kv.get(store, prefix + key),
    set: (key, value) => kv.put(store, prefix + key, value),
    delete: key => kv.del(store, prefix + key),
  };
}

/** The nostr queue and ledger's own IndexedDB database (`wubl-nostr`, one store), apart from the project library. */
export function idbNostrKV(name = 'wubl-nostr'): KV {
  let db: Promise<IDBDatabase> | null = null;
  const open = () => db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const s = (await open()).transaction('kv', mode).objectStore('kv');
    return new Promise<T>((resolve, reject) => { const r = fn(s); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  };
  return storeKV<'kv'>({
    get: (_s, k) => run('readonly', s => s.get(k)),
    put: async (_s, k, v) => { await run('readwrite', s => s.put(JSON.parse(JSON.stringify(v)), k)); },
    del: async (_s, k) => { await run('readwrite', s => s.delete(k)); },
  }, 'kv', '');
}

/**
 * Blossom servers used only when the signed-in account has no server list (kind 10063); an account that publishes
 * its own list uploads only there.
 */
export const DEFAULT_BLOSSOM = ['https://blossom.primal.net', 'https://nostr.download', 'https://blssm.us', 'https://cdn.hzrd149.com'] as const;

const norm = (urls: readonly string[]) => [...new Set(urls.map(u => u.trim()).filter(Boolean))];

/**
 * Where a job goes: the owner's write relays (10002), else the settings' bootstrap relays; the owner's Blossom
 * servers (10063), else `DEFAULT_BLOSSOM`. Blocked relays are always left out.
 */
export function resolveTargets(info: { writeRelays?: readonly string[]; servers?: readonly string[] },
  settings?: { relays?: readonly string[]; blockedRelays?: readonly string[] } | null,
  defaults: readonly string[] = DEFAULT_BLOSSOM): Targets {
  const blocked = new Set(settings?.blockedRelays ?? []);
  const own = norm(info.writeRelays ?? []).filter(r => !blocked.has(r));
  const relays = own.length ? own : norm(settings?.relays ?? []).filter(r => !blocked.has(r));
  const servers = norm(info.servers ?? []);
  return { relays, servers: servers.length ? servers : [...defaults] };
}
