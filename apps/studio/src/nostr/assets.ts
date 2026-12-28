import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { SAMPLE_ID, SAMPLE_RATE } from '@wubl/engine';
import { item, kinds, limit, moduleProtocol, tagManifest, type ClipInput, type FileRef, type Link, type Marker, type Preset, type Role, type UnsignedEvent } from '@wubl/nostr';
import { localKind } from '../module-kind.ts';
import { ALL_RIGHTS_RESERVED } from '../licenses/catalogue.ts';
import { assetKey } from './ledger.ts';
import { waveformTag, type WavePreview } from './preview-hints.ts';

export type AssetKind = 'song' | 'module' | 'sample' | 'preset' | 'clip' | 'stems' | 'mix';

export interface AssetFile {
  sha256: string;
  size: number;
  mime: string;
  path?: string;
  /** The song file this blob is a part of (a tree's blob). Shown here only: never sent. */
  of?: string;
  /** A plain chunk: where in which file its bytes are, to read them again after a reload. */
  from?: { x: string; offset: number };
  /** Its bytes exist only in the upload store until they are sent (encrypted parts, manifests). */
  staged?: boolean;
  /** Read the bytes when they are uploaded; large files are not kept in memory by the plan. */
  load(): Promise<Uint8Array>;
}

/** One publishable thing in a project. */
export interface Asset {
  key: string;
  kind: AssetKind;
  title: string;
  /** sha256 of the canonical content; compared against the ledger to detect MODIFIED. */
  contentHash: string;
  /** Keys of assets that must be accepted before this one is sent. */
  dependsOn: string[];
  /** Older ledger keys for the same item (a module version's own hash key, from before lineage keys). */
  aliases?: string[];
  /** Files uploaded to Blossom (inline files are not listed). */
  files: AssetFile[];
  builtIn?: boolean;
  fromOthers?: boolean;
  /** Local identity includes the selected projection even for identical bytes. */
  moduleKind?: string;
  sha?: string;
  /** Unsigned events in send order. Empty for built-in and from-others. */
  build(owner: string, createdAt?: number): UnsignedEvent[];
  /** A song's files with their tags, for its tree (trees.ts). */
  bundle?: { ref: FileRef; load(): Promise<Uint8Array> }[];
  /** A song's event with a `via hashtree` tag. A song over `limit.files` files lists only project.json and needs one. */
  withTree?(owner: string, tree: string[] | undefined, createdAt?: number): UnsignedEvent;
  /** An unlisted song: the key of its link. Stays in this browser. */
  unlisted?: { key: string };
}

export const hex = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
const utf8 = (s: string) => new TextEncoder().encode(s);

/** Stable JSON: object keys sorted, so equal content always hashes the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    if (value instanceof Uint8Array) return JSON.stringify(hex(value));
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical((value as Record<string, unknown>)[k])).join(',') + '}';
  }
  return JSON.stringify(value ?? null);
}
export const contentHash = (value: unknown) => hex(utf8(canonical(value)));
/**
 * A preset's content: its name, module, parameter interface and values. Not its role, which only files it under
 * instrument or effect and is guessed outside a song: a preset read in a song and in EVERYTHING OF MINE is the same preset.
 */
export const presetHash = ({ role: _role, ...rest }: { role?: unknown } & Record<string, unknown>) => contentHash(rest);

/** Hash in ≤ 256 KiB slices, yielding between them, so a large WAV never blocks the main thread (DESIGN rule 5). */
export async function hashChunked(bytes: Uint8Array, chunk = 256 * 1024): Promise<string> {
  if (bytes.length <= chunk) return hex(bytes);
  const h = sha256.create();
  for (let i = 0; i < bytes.length; i += chunk) {
    h.update(bytes.subarray(i, i + chunk));
    await new Promise(r => setTimeout(r, 0));
  }
  return bytesToHex(h.digest());
}

/** A file given as bytes (hashed here, in chunks) or already hashed elsewhere (`sha256`, `size`, `load`). */
export type BundleFile = { path: string; mime: string; role?: string } & (
  | { bytes: Uint8Array }
  | { sha256: string; size: number; load(): Promise<Uint8Array> });
export interface ProjectAssetsInput {
  projectId: string;
  title: string;
  /** The licence of the song and every part made in it (an id or URL; see licenses/catalogue.ts; default all rights reserved). A sample may carry its own. */
  license?: string;
  /** The published song this one was opened from: linked as `remix`, its author credited. */
  origin?: { address: string; pubkey: string };
  /** The unpacked song bundle (packSong layout): project.json and friends. Conversations are dropped. */
  song: BundleFile[];
  songPreview?: { facets: string[]; duration?: number; activity?: string[] };
  modules?: (
    | { source: 'built-in'; id: string; title?: string }
    | { source: 'address'; address: string; title?: string }
    | { source: 'local'; sha: string; protocol?: 'napplet' | 'flow'; projection?: 'iframe' | 'wasm'; /** Hex of the lineage's root version (default `sha`): the ledger key, so patches replace it. */ root?: string; /** Hex of every version (for older ledger keys). */ aliases?: string[]; title: string; role: Role; d: string; manifest: (owner: string) => UnsignedEvent; files?: BundleFile[] }
  )[];
  samples?: ({ id: string; title: string; mime?: string; subtype?: 'one-shot' | 'loop' | 'sustained' | 'recording'; preview?: WavePreview; license?: string }
    & ({ bytes: Uint8Array } | { sha256: string; size: number; load(): Promise<Uint8Array> }))[];
  /** An audio clip carries its sample's WAV (`pcm` is the sample id's hex); it goes to Blossom like any file. */
  clips?: { id: string; title: string; subtype: 'notes' | 'drums' | 'audio'; clip: ClipInput; facets?: string[];
    sample?: { id: string; sha256: string; size: number; preview?: WavePreview; load(): Promise<Uint8Array> } }[];
  /** `params` is the sha256 hex of the module's parameter interface. */
  presets?: { moduleKind: string; name: string; role: Role; params: string; preset: Preset }[];
}

async function fileOf(b: BundleFile): Promise<{ ref: FileRef; asset: AssetFile }> {
  let sha: string, size: number, load: () => Promise<Uint8Array>;
  if ('bytes' in b) { const bytes = b.bytes; sha = await hashChunked(bytes); size = bytes.byteLength; load = async () => bytes; }
  else ({ sha256: sha, size, load } = b);
  const ref: FileRef = { m: b.mime, path: b.path, ...(b.role ? { role: b.role } : {}), x: sha, size };
  return { ref, asset: { sha256: sha, size, mime: b.mime, path: b.path, load } };
}

const isConversation = (path: string) => /(^|\/)conversations?(\.json|\/)/i.test(path);
/** Item d tags are [a-z0-9-]{1,64}. Longer keys keep a readable prefix plus a hash of the whole key, so they never collide. */
export function slug(s: string): string {
  const out = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
  return out.length <= 64 ? out : out.slice(0, 47).replace(/-$/, '') + '-' + hex(utf8(s)).slice(0, 16);
}

/** Attach optional tags only when there is still room for the signature and the queue's server hints. */
function withPreview(e: UnsignedEvent, facets?: string[], visual?: string[], duration?: number): UnsignedEvent {
  const extra = (facets ?? []).map(f => ['l', f, 'wubl']);
  if (duration !== undefined) extra.push(['duration', String(duration)]);
  if (visual) extra.push([...visual]);
  if (extra.length && utf8(JSON.stringify(e)).length + utf8(JSON.stringify(extra)).length < limit.event - 1024) e.tags.push(...extra);
  return e;
}

function measuredFile(ref: FileRef, id: string, preview?: WavePreview): FileRef {
  if (!preview || ref.m !== 'audio/wav' || !Number.isSafeInteger(preview.frames) || preview.frames < 1) return ref;
  return { ...ref, frames: preview.frames, dur: preview.frames / SAMPLE_RATE, ch: 2, rate: SAMPLE_RATE,
    ...(SAMPLE_ID.test(id) ? { pcm: id.slice(7) } : {}) };
}

type LocalPublication = Extract<NonNullable<ProjectAssetsInput['modules']>[number], { source: 'local' }>;

function moduleEvents(m: LocalPublication, license: string, owner: string, createdAt?: number): UnsignedEvent[] {
  const template = licensed({ ...m.manifest(owner), ...(createdAt ? { created_at: createdAt } : {}) }, license);
  if (m.projection === 'wasm') {
    if (template.kind !== kinds.wasm || m.protocol !== moduleProtocol(template)) throw new Error('inconsistent Wasm publication');
    return [template];
  }
  const manifest = tagManifest(template, m.role);
  const selector = moduleProtocol(manifest);
  if (selector !== (m.protocol ?? 'napplet')) throw new Error('module publication changed protocol');
  // A FLOW module is itself discoverable and loadable by immutable event ID.
  if (selector === 'flow') return [manifest];
  const ref = kinds.manifest + ':' + owner + ':' + manifest.tags.find(t => t[0] === 'd')![1];
  const listing = item(owner, { type: 'module', d: slug(m.d), title: m.title, role: m.role, license,
    implementations: [{ format: 'nip5d', ref }] }, createdAt);
  return [manifest, listing];
}

async function moduleAsset(m: LocalPublication, license: string): Promise<Asset> {
  const files = await Promise.all((m.files ?? []).map(fileOf));
  const key = assetKey.module(m.root ?? m.sha, m);
  const aliases = m.aliases?.map(h => assetKey.module(h, m)).filter(k => k !== key);
  return {
    key, ...(aliases?.length ? { aliases } : {}), moduleKind: localKind(m.sha, m),
    kind: 'module', title: m.title, contentHash: underLicense(m.sha, license), sha: m.sha, dependsOn: [], files: files.map(f => f.asset),
    build: (owner, createdAt) => moduleEvents(m, license, owner, createdAt),
  };
}

/** Every publishable asset of a project, parts first, the song last. Conversations are never included. */
export async function projectAssets(given: ProjectAssetsInput): Promise<Asset[]> {
  const input = { ...given, license: given.license ?? ALL_RIGHTS_RESERVED };
  const parts: Asset[] = [];
  for (const m of input.modules ?? []) {
    if (m.source === 'built-in') {
      parts.push({ key: 'builtin:' + m.id, kind: 'module', title: m.title ?? m.id, contentHash: '', dependsOn: [], files: [], builtIn: true, build: () => [] });
    } else if (m.source === 'address') {
      parts.push({ key: 'address:' + m.address, kind: 'module', title: m.title ?? m.address, contentHash: '', dependsOn: [], files: [], fromOthers: true, build: () => [] });
    } else parts.push(await moduleAsset(m, input.license));
  }
  for (const s of input.samples ?? []) {
    const f = await fileOf({ ...s, path: slug(s.title) + '.wav', mime: s.mime ?? 'audio/wav' });
    const ref = measuredFile(f.ref, s.id, s.preview);
    const wave = s.preview && waveformTag(ref.x, s.preview.peaks);
    parts.push({
      key: assetKey.sample(s.id), kind: 'sample', title: s.title, contentHash: f.ref.x, dependsOn: [], files: [f.asset],
      build: (owner, createdAt) => [withPreview(item(owner, { type: 'sample', d: slug(s.id), title: s.title, subtype: s.subtype ?? 'one-shot', license: s.license ?? input.license, files: [ref] }, createdAt), undefined, wave)],
    });
  }
  const songD = slug(input.projectId);
  for (const c of input.clips ?? []) {
    const f = c.sample ? await fileOf({ ...c.sample, path: 'sample.wav', mime: 'audio/wav', role: 'sample' }) : undefined;
    const ref = f ? measuredFile({ ...f.ref, pcm: c.sample!.id.replace(/^sha256:/, '') }, c.sample!.id, c.sample!.preview) : undefined;
    const wave = ref && c.sample?.preview && waveformTag(ref.x, c.sample.preview.peaks);
    const dep = c.sample ? parts.find(a => a.key === assetKey.sample(c.sample!.id)) : undefined;
    // Display hints leave the ledger's content identity and the inline clip.json untouched.
    const { sample: _s, facets, ...hashed } = c;
    parts.push({
      key: assetKey.clip(input.projectId, c.id), kind: 'clip', title: c.title, contentHash: underLicense(contentHash(f ? { ...hashed, sample: f.ref.x } : hashed), input.license),
      dependsOn: dep ? [dep.key] : [], files: f ? [f.asset] : [],
      // A clip made in a song points back at it (works.md lineage: clip → composition, marker source).
      build: (owner, createdAt) => [withPreview(item(owner, { type: 'clip', d: slug(input.projectId + '-' + c.id), title: c.title, subtype: c.subtype, clip: c.clip, license: input.license,
        ...(ref ? { files: [ref] } : {}), links: [{ target: kinds.song + ':' + owner + ':' + songD, marker: 'source' }] }, createdAt), facets, wave)],
    });
  }
  for (const p of input.presets ?? []) {
    const dep = parts.find(a => a.kind === 'module' && !a.builtIn && !a.fromOthers && p.preset.module === 'wubl:' + a.moduleKind);
    parts.push({
      key: assetKey.preset(p.moduleKind, p.name), kind: 'preset', title: p.name, contentHash: underLicense(presetHash(p), input.license), dependsOn: dep ? [dep.key] : [], files: [],
      // A Web module can also be found by its published coordinates. The local ID keeps the exact version and binding.
      build: (owner, createdAt) => [item(owner, { type: 'preset', d: slug(p.moduleKind + '-' + p.name), title: p.name, role: p.role, params: p.params, preset: p.preset, license: input.license,
        ...(dep ? { links: moduleLinks(dep, owner) } : {}) }, createdAt)],
    });
  }
  const bundle = await Promise.all(input.song.filter(b => !isConversation(b.path)).map(fileOf));
  const external = (input.modules ?? []).flatMap(m => m.source === 'built-in' ? ['wubl:device:' + m.id] : []);
  for (const part of parts) if (part.moduleKind?.startsWith('wasm:')) external.push('wubl:' + part.moduleKind);
  const big = bundle.length > limit.files;
  const withTree = (owner: string, tree: string[] | undefined, createdAt?: number) => {
    if (big && !tree) throw new Error(`A song of ${bundle.length} files needs a tree`);
    const links = [...partLinks(big ? parts.filter(p => p.kind !== 'sample') : parts, owner), ...originLinks(input.origin, owner)];
    const e = item(owner, { type: 'song', d: songD, title: input.title, license: input.license, files: bundle.map(b => b.ref).filter(r => !big || r.path === 'project.json'),
      ...(external.length ? { external } : {}), links, ...originCredit(input.origin, owner) }, createdAt);
    if (tree) e.tags.push(tree);
    if (utf8(JSON.stringify(e)).length > limit.event - 256) throw new Error('This song names too many parts for one event');
    const preview = input.songPreview;
    return withPreview(e, preview?.facets, preview?.activity, preview?.duration);
  };
  const song: Asset = {
    key: assetKey.song(input.projectId), kind: 'song', title: input.title,
    contentHash: underLicense(contentHash(bundle.map(b => [b.ref.path, b.ref.x])), input.license),
    // The song names the parts it plays (modules, samples) and the clips made in it point back at it. The user's
    // presets for its modules are theirs to publish or not: the song plays its own parameter values, never a preset.
    dependsOn: parts.filter(p => !p.builtIn && !p.fromOthers && p.kind !== 'preset').map(p => p.key),
    files: bundle.map(b => b.asset),
    bundle: bundle.map(b => ({ ref: b.ref, load: b.asset.load })),
    withTree,
    build: (owner, createdAt) => [withTree(owner, undefined, createdAt)],
  };
  return [...parts, song];
}

const MARKER: Partial<Record<AssetKind, Marker>> = { module: 'module', sample: 'sample' };

/**
 * A content hash that changes with the licence, so changing it shows the published item as MODIFIED. All rights
 * reserved leaves the hash as it was: an event published before licences were tagged meant the same.
 */
export function underLicense(hash: string, license: string): string {
  return license === ALL_RIGHTS_RESERVED ? hash : contentHash([hash, license]);
}

/** A NIP-5D manifest with the licence tag (it is built outside `item`, so `metadata` never adds one). */
function licensed(e: UnsignedEvent, license: string): UnsignedEvent {
  return { ...e, tags: [...e.tags.filter(t => t[0] !== 'license'), ['license', license]] };
}

/** A song opened from someone else's links back to it (works.md: `remix`), unless it was your own. */
function originLinks(origin: ProjectAssetsInput['origin'], owner: string): Link[] {
  return origin && origin.pubkey !== owner ? [{ target: origin.address, marker: 'remix' }] : [];
}
/** …and names its author as a contributor, which is the credit attribution licences ask for. */
function originCredit(origin: ProjectAssetsInput['origin'], owner: string) {
  return origin && origin.pubkey !== owner ? { contributors: [{ pubkey: origin.pubkey, role: 'original' }] } : {};
}

/**
 * The song's `a` links to the parts it plays (works.md: `a … module`, `a … sample`; not the user's presets), taken from each
 * part's own last event so the coordinate always matches what is published. Clips point the other way (`source`).
 */
export function partLinks(parts: readonly Asset[], owner: string): Link[] {
  const out: Link[] = [];
  for (const p of parts) {
    const marker = MARKER[p.kind];
    if (!marker || p.builtIn || p.fromOthers) continue;
    const e = p.build(owner).at(-1);
    const d = e?.tags.find(t => t[0] === 'd')?.[1];
    if (e && d) out.push({ target: e.kind + ':' + owner + ':' + d, marker });
  }
  return out;
}

/** A published module's coordinates, listing and NIP-5D manifest, as `module` links (from its own events, like partLinks). */
export function moduleLinks(module: Asset, owner: string): Link[] {
  return module.build(owner).reverse().flatMap(e => {
    const d = e.tags.find(t => t[0] === 'd')?.[1];
    return d ? [{ target: e.kind + ':' + owner + ':' + d, marker: 'module' as Marker }] : [];
  });
}

/** Dependency order (a part before anything that depends on it), the song after its parts, its stems and mix after it. Unknown dependencies are ignored. */
export function orderAssets(assets: readonly Asset[]): Asset[] {
  const byKey = new Map(assets.map(a => [a.key, a]));
  const out: Asset[] = [], seen = new Set<string>();
  const visit = (a: Asset, path: Set<string>) => {
    if (seen.has(a.key) || path.has(a.key)) return;
    path.add(a.key);
    for (const d of a.dependsOn) { const dep = byKey.get(d); if (dep) visit(dep, path); }
    seen.add(a.key);
    out.push(a);
  };
  // What listeners get goes after the song it links to: the stems, then the mix that links to both.
  for (const k of [(x: AssetKind) => x !== 'song' && x !== 'stems' && x !== 'mix', (x: AssetKind) => x === 'song', (x: AssetKind) => x === 'stems', (x: AssetKind) => x === 'mix'])
    for (const a of assets) if (k(a.kind)) visit(a, new Set());
  return out;
}
