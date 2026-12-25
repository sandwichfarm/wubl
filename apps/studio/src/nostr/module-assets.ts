import type { Project } from '@wubl/engine';
import type { Role, UnsignedEvent } from '@wubl/nostr';
import { isLocalKind, localKind, modulePath, parseLocalKind, type LocalModule } from '../module-kind.ts';
import { matchesLocalKind, moduleBytes } from '../module-bytes.ts';
import { addressRefs, localKinds } from '../song-file.ts';
import { slug, type BundleFile, type ProjectAssetsInput } from './assets.ts';
import type { ProjectSources } from './project-assets.ts';

type Module = NonNullable<ProjectAssetsInput['modules']>[number];
type Version = { kind: string; hex: string; title: string };
type Draft = { m: LocalModule; versions: Version[] };
const encoder = new TextEncoder();
const json = (value: unknown) => encoder.encode(JSON.stringify(value, null, 1));

/** A fork keeps its parent for editing. Only versions with the same binding share a publication. */
async function lineage(kind: string, m: LocalModule, src: ProjectSources): Promise<Version[]> {
  const versions = [{ kind, hex: parseLocalKind(kind)!.hash, title: m.title }];
  let parent = m.parent;
  while (parent && versions.length < 50) {
    const pin = parseLocalKind(parent);
    if (!pin || localKind(pin.hash, m) !== parent || versions.some(v => v.kind === parent)) break;
    const source = await src.loadModule(parent);
    if (!source || !matchesLocalKind(parent, source)) break;
    versions.push({ kind: parent, hex: pin.hash, title: source.title });
    parent = source.parent;
  }
  return versions;
}

async function drafts(kinds: Iterable<string>, src: ProjectSources, missing: string[]): Promise<Draft[]> {
  const found: Draft[] = [];
  for (const kind of kinds) {
    if (!isLocalKind(kind)) continue;
    const m = structuredClone(await src.loadModule(kind));
    if (!m) { missing.push(kind); continue; }
    if (!matchesLocalKind(kind, m)) throw new Error('module bytes or binding changed before publication');
    found.push({ m, versions: await lineage(kind, m, src) });
  }
  return found;
}

function manifest(owner: string, d: string, sha: string, m: LocalModule, role: Role): UnsignedEvent {
  const content = `${m.title}: a wubl ${role} module.`;
  const created_at = Math.floor(Date.now() / 1000);
  const fields = [['x', sha], ['title', m.title]];
  if (m.projection === 'wasm') {
    // The signing queue adds the file's exact HTTPS URL once destinations are known.
    return { pubkey: owner, kind: 1063, created_at, content, tags: [...fields,
      ['m', 'application/wasm'], ['flow', 'wasm/1'], ['t', 'wubl'], ['t', 'wubl-' + role]] };
  }
  const tags = [['d', d], ...fields];
  if (m.protocol === 'flow') tags.push(['T', 'flow']);
  return { pubkey: owner, kind: 35129, created_at, content, tags };
}

function file(m: LocalModule, path: string): BundleFile {
  return { path, mime: m.projection === 'wasm' ? 'application/wasm' : 'text/html', bytes: moduleBytes(m).slice() };
}

function publication({ m, versions }: Draft, root: Version, role: Role): Module {
  const sha = versions[0]!.hex;
  // Keep the full fork suffix, including when a long title needs shortening.
  const d = m.protocol === 'flow'
    ? 'flow-' + slug(root.title).slice(0, 42).replace(/-$/, '') + '-' + root.hex.slice(0, 16)
    : slug(root.title + '-' + root.hex.slice(0, 8));
  return {
    source: 'local', sha, root: root.hex, title: m.title, role, d,
    protocol: m.protocol ?? 'napplet', projection: m.projection ?? 'iframe',
    ...(versions.length > 1 ? { aliases: versions.map(v => v.hex) } : {}),
    manifest: owner => manifest(owner, d, sha, m, role),
    files: [file(m, m.projection === 'wasm' ? 'module.wasm' : 'index.html')],
  };
}

function addOnce(song: BundleFile[], file: BundleFile) {
  if (!song.some(other => other.path === file.path)) song.push(file);
}

/** Song archives use the same paths and per-version metadata as local ZIP export. */
export async function projectModules(p: Project, src: ProjectSources, roles: Map<string, Role>, song: BundleFile[], missing: string[]) {
  const local = await drafts(localKinds(p), src, missing);
  const roots = new Map<string, number>();
  for (const { versions } of local) {
    const key = versions.at(-1)!.kind;
    roots.set(key, (roots.get(key) ?? 0) + 1);
  }
  const rootKind = new Map<string, string>();
  const metadata: Record<string, Omit<LocalModule, 'html' | 'wasm'>> = {};
  const modules = local.map(draft => {
    const { m, versions } = draft;
    const first = versions[0]!, last = versions.at(-1)!;
    const root = roots.get(last.kind)! > 1 ? first : last;
    rootKind.set(first.kind, root.kind);
    const { html: _html, wasm: _wasm, ...rest } = m;
    metadata[first.kind] = rest;
    addOnce(song, file(m, modulePath(first.kind)));
    return publication(draft, root, roles.get(first.kind) ?? 'effect');
  });
  if (local.length) song.push({ path: 'modules.json', mime: 'application/json', bytes: json(metadata) });
  return { modules, rootKind };
}

/** A referenced publication travels as its original signed event and verified files. */
export async function bundleAddresses(p: Project, src: ProjectSources, modules: Module[], song: BundleFile[], missing: string[]) {
  const metadata: Record<string, unknown> = {};
  for (const { key, address, pin } of addressRefs(p)) {
    const copy = await src.addressCopy?.(address, pin).catch(() => null);
    modules.push({ source: 'address', address: key, title: copy?.title });
    if (!copy) { if (src.addressCopy) missing.push(key); continue; }
    const { verifyDevice } = await import('@wubl/host');
    const verified = await verifyDevice(address, copy, pin?.eventId ? { ...pin, eventId: pin.eventId } : undefined);
    if (!pin && verified.protocol === 'flow') throw new Error('missing signed event pin for FLOW');
    for (const [hex, bytes] of verified.blobs) addOnce(song, { path: `blobs/${hex}`, mime: 'application/octet-stream', bytes });
    metadata[key] = { title: copy.title, event: verified.event, blobs: [...verified.blobs.keys()] };
  }
  if (Object.keys(metadata).length) song.push({ path: 'addresses.json', mime: 'application/json', bytes: json(metadata) });
}

export async function libraryModules(kinds: readonly string[], src: ProjectSources, missing: string[]) {
  const local = await drafts(new Set(kinds), src, missing);
  const parents = new Set(local.flatMap(d => d.versions.slice(1).map(v => v.kind)));
  const rootKind = new Map<string, string>();
  const heads = new Map<string, Draft>();
  for (const draft of local) {
    const { kind } = draft.versions[0]!;
    const root = draft.versions.at(-1)!.kind;
    rootKind.set(kind, root);
    if (parents.has(kind)) continue;
    const current = heads.get(root);
    if (!current || (draft.m.at ?? 0) > (current.m.at ?? 0)) heads.set(root, draft);
  }
  const modules = [...heads.values()].map(d => publication(d, d.versions.at(-1)!, src.role?.(d.versions[0]!.kind) ?? 'effect'));
  return { modules, rootKind };
}
