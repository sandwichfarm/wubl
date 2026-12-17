import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { file, item, kinds, tagManifest, type ClipInput, type FileRef, type Preset, type Role, type UnsignedEvent } from '@wubl/nostr';
import { assetKey } from './ledger.ts';

export type AssetKind = 'song' | 'module' | 'sample' | 'preset' | 'clip';

export interface AssetFile {
  sha256: string;
  size: number;
  mime: string;
  path?: string;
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
  /** Files uploaded to Blossom (inline files are not listed). */
  files: AssetFile[];
  builtIn?: boolean;
  fromOthers?: boolean;
  /** Unsigned events in send order (a module is its manifest, then its listing). Empty for built-in and from-others. */
  build(owner: string, createdAt?: number): UnsignedEvent[];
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

export interface BundleFile { path: string; mime: string; bytes: Uint8Array; role?: string }
export interface ProjectAssetsInput {
  projectId: string;
  title: string;
  /** The unpacked song bundle (packSong layout): project.json and friends. Conversations are dropped. */
  song: BundleFile[];
  modules?: (
    | { source: 'built-in'; id: string; title?: string }
    | { source: 'address'; address: string; title?: string }
    | { source: 'local'; sha: string; title: string; role: Role; d: string; manifest: (owner: string) => UnsignedEvent; files?: BundleFile[] }
  )[];
  samples?: { id: string; title: string; bytes: Uint8Array; mime?: string; subtype?: 'one-shot' | 'loop' | 'sustained' | 'recording' }[];
  clips?: { id: string; title: string; subtype: 'notes' | 'drums' | 'audio'; clip: ClipInput }[];
  /** `params` is the sha256 hex of the module's parameter interface. */
  presets?: { moduleKind: string; name: string; role: Role; params: string; preset: Preset }[];
}

function fileOf(b: BundleFile): { ref: FileRef; asset: AssetFile } {
  const bytes = b.bytes;
  const ref = file(bytes, { m: b.mime, path: b.path, ...(b.role ? { role: b.role } : {}) });
  return { ref, asset: { sha256: ref.x, size: ref.size, mime: b.mime, path: b.path, load: async () => bytes } };
}

const isConversation = (path: string) => /(^|\/)conversations?(\.json|\/)/i.test(path);
/** Item d tags are [a-z0-9-]{1,64}. */
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'item';

/** Every publishable asset of a project, parts first, the song last. Conversations are never included. */
export function projectAssets(input: ProjectAssetsInput): Asset[] {
  const parts: Asset[] = [];
  for (const m of input.modules ?? []) {
    if (m.source === 'built-in') {
      parts.push({ key: 'builtin:' + m.id, kind: 'module', title: m.title ?? m.id, contentHash: '', dependsOn: [], files: [], builtIn: true, build: () => [] });
    } else if (m.source === 'address') {
      parts.push({ key: 'address:' + m.address, kind: 'module', title: m.title ?? m.address, contentHash: '', dependsOn: [], files: [], fromOthers: true, build: () => [] });
    } else {
      const files = (m.files ?? []).map(fileOf);
      parts.push({
        key: assetKey.module(m.sha), kind: 'module', title: m.title, contentHash: m.sha, dependsOn: [], files: files.map(f => f.asset),
        build(owner, createdAt) {
          const manifest = tagManifest({ ...m.manifest(owner), ...(createdAt ? { created_at: createdAt } : {}) }, m.role);
          const ref = kinds.manifest + ':' + owner + ':' + m.d;
          const listing = item(owner, { type: 'module', d: slug(m.d), title: m.title, role: m.role,
            implementations: [{ format: 'nip5d', ref }] }, createdAt);
          return [manifest, listing];
        },
      });
    }
  }
  for (const s of input.samples ?? []) {
    const f = fileOf({ path: slug(s.title) + '.wav', mime: s.mime ?? 'audio/wav', bytes: s.bytes });
    parts.push({
      key: assetKey.sample(s.id), kind: 'sample', title: s.title, contentHash: f.ref.x, dependsOn: [], files: [f.asset],
      build: (owner, createdAt) => [item(owner, { type: 'sample', d: slug(s.id), title: s.title, subtype: s.subtype ?? 'one-shot', files: [f.ref] }, createdAt)],
    });
  }
  for (const c of input.clips ?? []) {
    parts.push({
      key: assetKey.clip(input.projectId, c.id), kind: 'clip', title: c.title, contentHash: contentHash(c), dependsOn: [], files: [],
      build: (owner, createdAt) => [item(owner, { type: 'clip', d: slug(input.projectId + '-' + c.id), title: c.title, subtype: c.subtype, clip: c.clip }, createdAt)],
    });
  }
  for (const p of input.presets ?? []) {
    const dep = parts.find(a => a.kind === 'module' && !a.builtIn && !a.fromOthers && p.preset.module === 'wubl:sha256:' + a.contentHash);
    parts.push({
      key: assetKey.preset(p.moduleKind, p.name), kind: 'preset', title: p.name, contentHash: contentHash(p), dependsOn: dep ? [dep.key] : [], files: [],
      build: (owner, createdAt) => [item(owner, { type: 'preset', d: slug(p.moduleKind + '-' + p.name), title: p.name, role: p.role, params: p.params, preset: p.preset }, createdAt)],
    });
  }
  const bundle = input.song.filter(b => !isConversation(b.path)).map(fileOf);
  const song: Asset = {
    key: assetKey.song(input.projectId), kind: 'song', title: input.title,
    contentHash: contentHash(bundle.map(b => [b.ref.path, b.ref.x])),
    dependsOn: parts.filter(p => !p.builtIn && !p.fromOthers).map(p => p.key),
    files: bundle.map(b => b.asset),
    build: (owner, createdAt) => [item(owner, { type: 'song', d: slug(input.projectId), title: input.title, files: bundle.map(b => b.ref) }, createdAt)],
  };
  return [...parts, song];
}

/** Dependency order (a part before anything that depends on it), the song always last. Unknown dependencies are ignored. */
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
  for (const a of assets) if (a.kind !== 'song') visit(a, new Set());
  for (const a of assets) if (a.kind === 'song') visit(a, new Set());
  return out;
}
