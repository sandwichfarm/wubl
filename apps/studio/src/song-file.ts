/**
 * Song files. A song whose modules all come from an address (or are bundled) is saved as before:
 * `<name>.wubl.json`, the project alone. A song that uses modules written here (`sha256:` kinds,
 * whose bytes live only in this browser profile) is saved as `<name>.wubl.zip` instead:
 *
 *   project.json          the project, same schema as a .wubl.json
 *   modules.json          { "<kind>": { title, source?, parent?, note?, at? } } for each module below
 *   modules/<hex>.html    the module's HTML; <hex> is the sha256 of these bytes (its kind without `sha256:`)
 *
 * Opening checks every module's hash against its name, so a file can't put other bytes under a kind.
 * Pure (no IndexedDB, no generated code): unit tests import it.
 */
import { allChains, checkProject, normalizeProject, type Project } from '@wubl/engine';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/** A module's bytes and what is kept with them (the stored `LocalModule`). */
export interface ModuleBytes {
  readonly html: string;
  readonly title: string;
  readonly source?: string;
  readonly parent?: string;
  readonly note?: string;
  readonly at?: number;
}

const LOCAL = /^sha256:([0-9a-f]{64})$/;
/** Same cap as LOAD. */
export const MAX_MODULE_BYTES = 8 * 1024 * 1024;

/** The `sha256:` module kinds the project uses, on any chain (tracks, frozen ones too, returns, master). */
export function localKinds(p: Project): string[] {
  const out = new Set<string>();
  for (const c of allChains(p, { frozen: true })) for (const d of [c.instrument, ...c.effects]) if (d && LOCAL.test(d.kind)) out.add(d.kind);
  return [...out].sort();
}

/** Starts like a zip (`PK\x03\x04`). */
export const isZip = (b: Uint8Array): boolean => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** The song file's name and bytes: JSON when no module needs to go with it, a zip otherwise. */
export function packSong(p: Project, modules: ReadonlyMap<string, ModuleBytes>, base: string): { name: string; bytes: Uint8Array; type: string; modules: number } {
  const json = JSON.stringify(p, null, 1);
  const kinds = localKinds(p).filter((k) => modules.has(k));
  if (!kinds.length) return { name: `${base}.wubl.json`, bytes: strToU8(json), type: 'application/json', modules: 0 };
  const files: Record<string, Uint8Array> = { 'project.json': strToU8(json) };
  const meta: Record<string, Omit<ModuleBytes, 'html'>> = {};
  for (const k of kinds) {
    const { html, ...rest } = modules.get(k)!;
    files[`modules/${k.slice(7)}.html`] = strToU8(html);
    meta[k] = rest;
  }
  files['modules.json'] = strToU8(JSON.stringify(meta, null, 1));
  return { name: `${base}.wubl.zip`, bytes: zipSync(files, { level: 6 }), type: 'application/zip', modules: kinds.length };
}

export interface OpenedSong {
  readonly project: Project;
  /** Modules that came with it, by kind, each checked against its hash. */
  readonly modules: ReadonlyMap<string, ModuleBytes>;
  /** Kinds the project uses that came neither with it nor are known here: they stay stopped. */
  readonly skipped: readonly string[];
}

function parseProject(text: string): Project {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('not a wubl project: not JSON'); }
  const p = checkProject(raw);
  if (typeof p === 'string') throw new Error(`not a wubl project: ${p}`);
  return normalizeProject(p);
}

/** Read a song file: a .wubl.json or a .wubl.zip, told apart by its first bytes. */
export function unpackSong(bytes: Uint8Array): OpenedSong {
  if (!isZip(bytes)) return { project: parseProject(strFromU8(bytes)), modules: new Map(), skipped: [] };
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'project.json' || f.name === 'modules.json' || (/^modules\/[0-9a-f]{64}\.html$/.test(f.name) && f.originalSize <= MAX_MODULE_BYTES) });
  } catch { throw new Error('not a wubl project: the zip is damaged'); }
  if (!files['project.json']) throw new Error('not a wubl project: the zip has no project.json');
  const project = parseProject(strFromU8(files['project.json']));
  let meta: Record<string, Partial<ModuleBytes>> = {};
  try { const m = files['modules.json'] && JSON.parse(strFromU8(files['modules.json'])); if (m && typeof m === 'object' && !Array.isArray(m)) meta = m; } catch { /* titles only */ }
  const modules = new Map<string, ModuleBytes>();
  const skipped: string[] = [];
  for (const kind of localKinds(project)) {
    const hex = kind.slice(7);
    const raw = files[`modules/${hex}.html`];
    if (!raw || raw.length > MAX_MODULE_BYTES) { skipped.push(kind); continue; }
    // The kind is the hash of the HTML as text (UTF-8), as LOAD computes it.
    if (bytesToHex(sha256(raw)) !== hex) throw new Error(`module ${hex.slice(0, 8)} does not match its hash: the file was changed`);
    const m = meta[kind] ?? {};
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    modules.set(kind, {
      html: strFromU8(raw),
      title: str(m.title) || 'module',
      ...(str(m.source) !== undefined ? { source: str(m.source) } : {}),
      ...(str(m.parent) && LOCAL.test(m.parent!) ? { parent: m.parent } : {}),
      ...(str(m.note) ? { note: m.note } : {}),
      ...(typeof m.at === 'number' ? { at: m.at } : {}),
    });
  }
  return { project, modules, skipped };
}
