/**
 * Song files. A song that needs nothing from this browser profile (its modules are built in and it plays no
 * imported audio) is saved as before: `<name>.wubl.json`, the project alone. Any other song is saved as
 * `<name>.wubl.zip`, which carries what the project only refers to:
 *
 *   project.json          the project, same schema as a .wubl.json
 *   modules.json          module metadata keyed by the full local identifier, including the binding
 *   modules/<hex>.html    local document, named by SHA-256 of its exact UTF-8 bytes
 *   modules/<hex>.wasm    local binary, named by SHA-256 of its exact bytes
 *   samples.json          { "sha256:<hex>": { name, about?, generated?, editOf? } } for each sample below
 *   samples/<hex>.wav     a sample as a 32-bit float stereo 48 kHz WAV; <hex> is the sha256 of its PCM (the data chunk)
 *   addresses.json        { "<address>[#<eventId>]": { title, event, blobs: [<hex>…] } } for each signed module:
 *                         the author's signed manifest event and the blobs it names
 *   blobs/<hex>           one blob of those modules, by its sha256
 *   conversations.json    { "format": "wubl-agent-conversations/1", conversations: [...] }: the project's agent
 *                         conversations, only when the person asked for them (see agent/conversation-file.ts)
 *
 * Opening checks every hash against its name, so a file can't put other bytes under a kind or a sample id.
 * A module loaded by address is checked further by the studio before it runs (signature, address, every blob:
 * `verifyDevice` in @wubl/host): the zip only carries it.
 * Pure (no IndexedDB, no generated code): unit tests import it.
 */
import { allChains, checkProject, contextOf, keymapSamples, normalizeProject, projectFileJson, SAMPLE_RATE, type DevicePin, type Project } from '@wubl/engine';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { modulePath, parseLocalKind, refusedCopy, samePin, type LocalModule } from './module-kind.ts';
import { hexOf, matchesLocalKind, moduleBytes, readModule } from './module-bytes.ts';
import { readConversations, toBundle, type ConvFile, type Imported } from './agent/conversation-file.ts';
import { licenseId, sampleLicense } from './licenses/catalogue.ts';
import { licensedWav } from './licenses/wav.ts';

/** A module's bytes and what is kept with them (the stored `LocalModule`). */
export type ModuleBytes = LocalModule;

/** A sample's PCM (interleaved stereo f32, 48 kHz) and what is kept with it. Licence and provenance travel with it. */
export interface SampleBytes {
  readonly pcm: Float32Array;
  readonly name: string;
  readonly about?: unknown;
  readonly generated?: unknown;
  readonly editOf?: { readonly from: string; readonly how: string };
}

/** A module loaded by address: the author's signed manifest event and the blobs it names, by sha256. Unverified here. */
export interface AddressCopy {
  readonly title: string;
  readonly event: Record<string, unknown>;
  readonly blobs: ReadonlyMap<string, Uint8Array>;
}

/** What goes into a song file besides the project, each keyed as the project refers to it. */
export interface SongParts {
  readonly modules?: ReadonlyMap<string, ModuleBytes>;
  readonly samples?: ReadonlyMap<string, SampleBytes>;
  readonly addresses?: ReadonlyMap<string, AddressCopy>;
  /** The project's agent conversations: given only when the person chose to include them. A song file with any is a zip. */
  readonly conversations?: readonly ConvFile[];
}

const SAMPLE = /^sha256:[0-9a-f]{64}$/;
const ADDRESS = /^(nostr:)?(naddr1|nevent1)[0-9a-z]+$/;
const HEX = /^[0-9a-f]{64}$/;
/** Same cap as LOAD, for one module's HTML and for all the blobs of one module loaded by address. */
export const MAX_MODULE_BYTES = 8 * 1024 * 1024;
/** Ten minutes of stereo f32 at 48 kHz, plus the WAV header (the store's own cap). */
export const MAX_SAMPLE_BYTES = 10 * 60 * SAMPLE_RATE * 8 + 4096;
/** At most this much is unpacked from one song file. */
export const MAX_SONG_BYTES = 512 * 1024 * 1024;

/** The project and the saved variants inside it: everything a song file must be able to play. */
function projects(p: Project): Project[] {
  const context = contextOf(p);
  const saved = [...(context.variants ?? []), ...(context.objectives ?? []).flatMap(o => [o.baseline, ...o.iterations])];
  return [p, ...saved.map(v => v.project as Project).filter(v => v && Array.isArray(v.tracks))];
}

function* processors(p: Project) {
  for (const q of projects(p)) for (const c of allChains(q, { frozen: true })) {
    if (c.instrument) yield c.instrument;
    yield* c.effects;
  }
}

/** Every local implementation used, including frozen tracks, buses and saved versions. */
export function localKinds(p: Project): string[] {
  const out = new Set<string>();
  for (const d of processors(p)) {
    const pin = parseLocalKind(d.kind);
    if (!pin) continue;
    if (!d.pin && pin.protocol === 'flow') throw new Error('local FLOW module needs a pin');
    if (d.pin && !samePin(pin, d.pin)) throw new Error('module pin does not match its local identifier');
    out.add(d.kind);
  }
  return [...out].sort();
}

/** A historical attachment either supplies the exact signed version or records why that slot must stay stopped. */
export type SignedCopies = ReadonlyMap<string, DevicePin | string>;

/** Bind the imported song and its archived variants before any device can consult the address cache. */
export function withSignedCopies(project: Project, copies: SignedCopies): Project {
  const song = structuredClone(project);
  for (const ref of processors(song)) {
    const selection = copies.get(ref.kind);
    if (selection === undefined || ref.pin || refusedCopy(ref) !== undefined) continue;
    if (typeof selection === 'string') Object.assign(ref, { refusedCopy: { address: ref.kind, reason: selection } });
    else Object.assign(ref, { pin: selection });
  }
  return song;
}

interface AddressRef { readonly address: string; readonly key: string; readonly pin?: DevicePin }

/** Two saved variants may use different immutable events at the same mutable address. */
export function addressRefs(p: Project): AddressRef[] {
  const refs = new Map<string, AddressRef>();
  for (const ref of processors(p)) {
    const { kind: address, pin } = ref;
    if (!ADDRESS.test(address) || refusedCopy(ref) !== undefined) continue;
    if (pin && !pin.eventId) throw new Error('signed module pin needs an event ID');
    const key = pin?.eventId ? `${address}#${pin.eventId}` : address;
    if (refs.has(key) && !samePin(refs.get(key)?.pin, pin)) throw new Error('conflicting module pins for one event');
    refs.set(key, { address, key, pin });
  }
  return [...refs.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export const addressKinds = (p: Project): string[] => [...new Set(addressRefs(p).map(r => r.address))];

/**
 * The samples the song plays: audio clips, keymaps, frozen tracks, in the project and its saved variants.
 * Stretched copies are left out: the studio renders them again from the clip's own sample when they are missing.
 */
export function songSamples(p: Project): string[] {
  const out = new Set<string>();
  for (const q of projects(p)) {
    for (const t of q.tracks) {
      for (const c of t.slots) if (c?.audio) out.add(c.audio.sample);
      for (const id of keymapSamples(t.instrument?.keymap)) out.add(id);
      if (t.frozen) out.add(t.frozen.sample);
    }
  }
  return [...out].filter((id) => SAMPLE.test(id)).sort();
}

/** Whether the song refers to anything a .wubl.json can't carry (modules written here or loaded by address, samples). */
export const needsZip = (p: Project): boolean => localKinds(p).length > 0 || addressKinds(p).length > 0 || songSamples(p).length > 0;

/** Starts like a zip (`PK\x03\x04`). */
export const isZip = (b: Uint8Array): boolean => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** The sample's PCM as bytes (a view, no copy). */
const pcmBytes = (pcm: Float32Array): Uint8Array => new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);

/** The PCM of a 32-bit float stereo 48 kHz WAV, copied (zip entries aren't 4-byte aligned), or why it isn't one. */
export function wavPcm(b: Uint8Array): Float32Array | string {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
  if (b.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return 'not a WAV';
  let fmt = false;
  for (let o = 12; o + 8 <= b.length;) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > b.length) return 'damaged WAV';
      if (v.getUint16(body, true) !== 3 || v.getUint16(body + 2, true) !== 2 || v.getUint32(body + 4, true) !== SAMPLE_RATE || v.getUint16(body + 14, true) !== 32) return 'not 32-bit float stereo 48 kHz';
      fmt = true;
    } else if (id === 'data') {
      if (!fmt) return 'damaged WAV';
      if (body + size > b.length || size % 8) return 'damaged WAV';
      const out = new Float32Array(size / 4);
      new Uint8Array(out.buffer).set(b.subarray(body, body + size));
      return out;
    }
    o = body + size + (size & 1);
  }
  return 'damaged WAV';
}

export interface PackedSong {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly type: string;
  /** How many modules went in: written here plus loaded by address. */
  readonly modules: number;
  readonly samples: number;
  readonly conversations: number;
}

/** The song file's name and bytes: JSON when nothing needs to go with it, a zip otherwise. */
export function packSong(p: Project, parts: SongParts, base: string): PackedSong {
  const json = projectFileJson(p);
  const local = localKinds(p).filter((k) => parts.modules?.has(k));
  const addrs = addressRefs(p).map(r => r.key).filter(key => parts.addresses?.has(key));
  const samples = songSamples(p).filter((id) => parts.samples?.has(id));
  const convs = parts.conversations ?? [];
  if (!local.length && !addrs.length && !samples.length && !convs.length) return { name: `${base}.wubl.json`, bytes: strToU8(json), type: 'application/json', modules: 0, samples: 0, conversations: 0 };
  const files: Zippable = { 'project.json': strToU8(json) };
  if (local.length) {
    const meta: Record<string, Omit<ModuleBytes, 'html' | 'wasm'>> = {};
    for (const k of local) {
      const m = parts.modules!.get(k)!;
      if (!matchesLocalKind(k, m)) throw new Error('module hash, source or binding differs from the saved version');
      const { html: _html, wasm: _wasm, ...rest } = m;
      files[modulePath(k)] = moduleBytes(m);
      meta[k] = rest;
    }
    files['modules.json'] = strToU8(JSON.stringify(meta, null, 1));
  }
  if (samples.length) {
    const meta: Record<string, Omit<SampleBytes, 'pcm'>> = {};
    const license = licenseId(p.meta?.license);
    for (const id of samples) {
      const { pcm, ...rest } = parts.samples!.get(id)!;
      // PCM barely deflates: stored, so saving stays quick. The licence goes in the WAV, as publishing writes it.
      files[`samples/${id.slice(7)}.wav`] = [licensedWav(pcm, license && sampleLicense(rest.about, license)), { level: 0 }];
      meta[id] = rest;
    }
    files['samples.json'] = strToU8(JSON.stringify(meta, null, 1));
  }
  if (addrs.length) {
    const meta: Record<string, { title: string; event: Record<string, unknown>; blobs: string[] }> = {};
    for (const a of addrs) {
      const c = parts.addresses!.get(a)!;
      for (const [hex, b] of c.blobs) files[`blobs/${hex}`] = b;
      meta[a] = { title: c.title, event: c.event, blobs: [...c.blobs.keys()] };
    }
    files['addresses.json'] = strToU8(JSON.stringify(meta, null, 1));
  }
  if (convs.length) files['conversations.json'] = strToU8(JSON.stringify(toBundle(convs), null, 1));
  return { name: `${base}.wubl.zip`, bytes: zipSync(files, { level: 6 }), type: 'application/zip', modules: local.length + addrs.length, samples: samples.length, conversations: convs.length };
}

export interface OpenedSong {
  readonly project: Project;
  /** Modules written here that came with it, by kind, each checked against its hash. */
  readonly modules: ReadonlyMap<string, ModuleBytes>;
  /** Samples that came with it, by id, each checked against its hash. */
  readonly samples: ReadonlyMap<string, SampleBytes>;
  /** Copies of modules loaded by address, blobs checked against their hashes (the signature is checked before mounting). */
  readonly addresses: ReadonlyMap<string, AddressCopy>;
  /** Agent conversations that came with it, checked (none when the file has none or they can't be read). */
  readonly conversations: readonly Imported[];
  /** What the song uses that the file did not carry: modules written here, samples, modules loaded by address. */
  readonly skipped: { readonly modules: readonly string[]; readonly samples: readonly string[]; readonly addresses: readonly string[] };
}

function parseProject(text: string): Project {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('not a wubl project: not JSON'); }
  const p = checkProject(raw);
  if (typeof p === 'string') throw new Error(`not a wubl project: ${p}`);
  const project = normalizeProject(p);
  localKinds(project);
  addressRefs(project);
  return project;
}

const record = (b: Uint8Array | undefined, required?: string): Record<string, unknown> => {
  if (!b) return {};
  try {
    const value = obj(JSON.parse(strFromU8(b)));
    if (value) return value;
  } catch { /* Optional labels can be omitted. An unreadable signed inventory must fail closed below. */ }
  if (required) throw new Error(`unreadable ${required}`);
  return {};
};
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** A missing address may be resolved later. A supplied but unreadable copy must never discover other bytes. */
function readAddressCopy(files: Record<string, Uint8Array>, entry: unknown, pin?: DevicePin): AddressCopy {
  const metadata = obj(entry);
  const event = obj(metadata?.event);
  const names: unknown = metadata?.blobs;
  if (!metadata || !event || !Array.isArray(names) || !names.length) throw new Error('incomplete signed module copy');
  if (pin && event.id !== pin.eventId) throw new Error('signed module event does not match its pin');
  const blobs = new Map<string, Uint8Array>();
  let size = 0;
  for (const hex of names) {
    if (typeof hex !== 'string' || !HEX.test(hex)) throw new Error('invalid signed module blob name');
    if (blobs.has(hex)) continue;
    const raw = files[`blobs/${hex}`];
    if (!raw) throw new Error('a signed module blob is missing or too large');
    size += raw.length;
    if (size > MAX_MODULE_BYTES) throw new Error('signed module copy is too large');
    if (hexOf(raw) !== hex) throw new Error(`a blob of ${str(metadata.title) || 'a module'} does not match its hash: the file was changed`);
    blobs.set(hex, raw);
  }
  return { title: str(metadata.title) || 'module', event, blobs };
}

/** Which zip entries are read at all: known names only, each under its cap, and no more than MAX_SONG_BYTES in all. */
function entryFilter(): (f: { name: string; originalSize: number }) => boolean {
  let total = 0;
  const seen = new Set<string>();
  return (f) => {
    const cap = f.name === 'project.json' || (f.name.endsWith('.json') && !f.name.includes('/')) ? 64 * 1024 * 1024
      : /^modules\/[0-9a-f]{64}\.(?:html|wasm)$/.test(f.name) || /^blobs\/[0-9a-f]{64}$/.test(f.name) ? MAX_MODULE_BYTES
      : /^samples\/[0-9a-f]{64}\.wav$/.test(f.name) ? MAX_SAMPLE_BYTES : -1;
    if (cap < 0) return false;
    const key = f.name.replace(/\.(?:html|wasm)$/, '');
    if (seen.has(key)) throw new Error('duplicate song entry');
    seen.add(key);
    if (f.originalSize > cap || total + f.originalSize > MAX_SONG_BYTES) {
      if (f.name === 'addresses.json') throw new Error('signed module inventory is too large');
      return false;
    }
    total += f.originalSize;
    return true;
  };
}

/** Read a song file: a .wubl.json or a .wubl.zip, told apart by its first bytes. */
export function unpackSong(bytes: Uint8Array): OpenedSong {
  const none = { modules: [], samples: [], addresses: [] };
  if (!isZip(bytes)) return { project: parseProject(strFromU8(bytes)), modules: new Map(), samples: new Map(), addresses: new Map(), conversations: [], skipped: none };
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: entryFilter() }); } catch { throw new Error('not a wubl project: the zip is damaged'); }
  if (!files['project.json']) throw new Error('not a wubl project: the zip has no project.json');
  const project = parseProject(strFromU8(files['project.json']));

  const modMeta = record(files['modules.json']);
  const modules = new Map<string, ModuleBytes>();
  const skippedModules: string[] = [];
  for (const kind of localKinds(project)) {
    const raw = files[modulePath(kind)];
    if (!raw) { skippedModules.push(kind); continue; }
    modules.set(kind, readModule(kind, raw, obj(modMeta[kind]) ?? {}));
  }

  const sampleMeta = record(files['samples.json']);
  const samples = new Map<string, SampleBytes>();
  const skippedSamples: string[] = [];
  for (const id of songSamples(project)) {
    const hex = id.slice(7);
    const raw = files[`samples/${hex}.wav`];
    if (!raw) { skippedSamples.push(id); continue; }
    const pcm = wavPcm(raw);
    if (typeof pcm === 'string') throw new Error(`sample ${hex.slice(0, 8)} is ${pcm}: the file was changed`);
    // The id is the hash of the PCM bytes, as the sample store computes it.
    if (hexOf(pcmBytes(pcm)) !== hex) throw new Error(`sample ${hex.slice(0, 8)} does not match its hash: the file was changed`);
    const m = obj(sampleMeta[id]) ?? {};
    const editOf = obj(m.editOf);
    samples.set(id, {
      pcm,
      name: (str(m.name) || 'sample').slice(0, 64),
      ...(obj(m.about) ? { about: m.about } : {}),
      ...(obj(m.generated) ? { generated: m.generated } : {}),
      ...(editOf && str(editOf.from) && str(editOf.how) ? { editOf: { from: editOf.from as string, how: editOf.how as string } } : {}),
    });
  }

  const addrMeta = record(files['addresses.json'], 'signed module inventory');
  const addresses = new Map<string, AddressCopy>();
  const skippedAddresses: string[] = [];
  for (const { key, pin } of addressRefs(project)) {
    if (!Object.hasOwn(addrMeta, key)) skippedAddresses.push(key);
    else addresses.set(key, readAddressCopy(files, addrMeta[key], pin));
  }

  // Conversations are extra: a file whose conversations can't be read still opens as a song.
  let conversations: Imported[] = [];
  if (files['conversations.json']) try { conversations = readConversations(strFromU8(files['conversations.json'])); } catch { /* left out */ }

  return { project, modules, samples, addresses, conversations, skipped: { modules: skippedModules, samples: skippedSamples, addresses: skippedAddresses } };
}
