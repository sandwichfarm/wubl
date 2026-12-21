/**
 * Opening what DISCOVER found: a song as a new project, a sample into the sample store, a clip into the selected
 * track's first empty slot, a pack's members (and a sample pack's WAVs). Loaded lazily with the action.
 * Framework-free: the studio parts (open a song file, store a sample, the clip store) are injected.
 *
 * Every file comes through `resolveFiles`, which checks the declared size and the sha256 of the bytes; audio that
 * declares a PCM hash is decoded and checked against it too. Every file is fetched and checked before anything is
 * applied: a missing or tampered file fails the whole action, naming what was missing.
 */
import {
  authorInfo, byCoordinate, filePath, httpBytes, kinds, payload, planFiles, readPackIndex, readTreeRef, readUnlisted, resolveFiles, validateSettings, verifyFile, verifyPCM,
  type ByteProvider, type Clip as SharedClip, type FileRef, type FileResult, type NostrClient, type ParsedEvent, type Transport, type TreeRef,
} from '@wubl/nostr';
import { checkAudio, encodeWav, MAX_CLIP_BARS, newId, normalizeAudio, SAMPLE_RATE, TICKS_PER_BAR, validMeter,
  type Clip, type Meter, type MeterUnit, type Note, type NoteFx, type Project, type SongOrigin } from '@wubl/engine';
import { validTorusPattern } from '@wubl/device-torus/performance';
import { zipSync } from 'fflate';
import type { Observable } from 'rxjs';
import { MAX_MODULE_BYTES, MAX_SAMPLE_BYTES, MAX_SONG_BYTES, wavPcm } from '../song-file.ts';
import { licensedWav } from '../licenses/wav.ts';

import type { TreeFault, TreeFile } from '@wubl/nostr/hashtree';
import type { BlobStore, TreeProgress } from './trees.ts';

export type Outcome = { ok: boolean; text: string };
export class OpenError extends Error {}

type PutResult = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: string };

/** The part of the studio store a clip lands in: the selected track, its slots, one undo step per placement. */
export interface ClipStore {
  readonly track: number;
  readonly project: Project;
  setClip(track: number, slot: number, clip: Clip | null): void;
  edit(fn: (p: Project) => Project, opts?: { devices?: boolean; label?: string }): void;
  select(s: { track?: number; scene?: number }): void;
}

export interface OpenDeps {
  client: Pick<NostrClient, 'catalog' | 'settings' | 'discover'>;
  /** Byte providers by transport (default: Blossom GET and HTTPS). */
  providers?: Partial<Record<Transport, ByteProvider>>;
  /** DISCOVER already reads profiles and server lists. A preview with known sources can start immediately. */
  knownSources?: boolean;
  /** Fetch and check files somewhere else (a worker), and the same for one audio file, decoded. */
  files?: (entry: ParsedEvent, xs: string[]) => Promise<Map<string, { bytes: Uint8Array }>>;
  audio?: (entry: ParsedEvent, x: string) => Promise<Float32Array>;
  signal?: AbortSignal;
  progress?: (text: string) => void;
  treeProgress?: (p: TreeProgress) => void;
  /** Where finished parts of a download wait (default: IndexedDB). */
  parts?: BlobStore;
  /** Open a `.wubl.zip` as a new project; returns the note to show. `origin`: the published song it came from. */
  openSong?: (zip: Uint8Array, origin?: SongOrigin) => Promise<string>;
  putSample?: (pcm: Float32Array, name: string, opts?: { id?: string }) => Promise<PutResult>;
  /** A sample already in this browser, by id (`sha256:<pcm hash>`): its file is rebuilt and checked, not fetched. */
  getSample?: (id: string) => Promise<Float32Array | null>;
  /** Decoder for WAVs that aren't the studio's own float stereo 48 kHz. */
  decodeAudio?: (bytes: ArrayBuffer, name: string) => Promise<Float32Array>;
  /** Where clips go. Its own place-audio-clip rule is injected for audio clips (the sampler rules). */
  store?: ClipStore;
  placeAudioClip?: (p: Project, track: number, slot: number, clip: Clip) => { project: Project; track: number; slot: number; sampler: string } | string;
}

/** Caps for untrusted input. */
export const MAX_SONG_FILES = 4096;
export const MAX_PACK_SAMPLES = 256;
export const MAX_CLIP_NOTES = 4096;

const MAX_JSON_BYTES = 32 * 1024 * 1024;

const title = (e: ParsedEvent) => {
  const d = e.data as { title?: unknown; d?: unknown };
  const t = typeof d.title === 'string' && d.title.trim() ? d.title : typeof d.d === 'string' ? d.d : '';
  return t.trim().slice(0, 64) || 'untitled';
};
const filesOf = (e: ParsedEvent): FileRef[] => (e.data as { files?: FileRef[] }).files ?? [];
const isAudio = (f: FileRef) => f.m.startsWith('audio/') && f.role !== 'preview';
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function drain<T>(o: Observable<T>, each: (v: T) => void = () => {}): Promise<void> {
  return new Promise((resolve, reject) => { o.subscribe({ next: each, error: reject, complete: () => resolve() }); });
}

/** The author's relay list and Blossom server list (10002, 10063) into the catalogue, so file locations exist. */
export async function loadAuthor(client: OpenDeps['client'], pubkey: string, signal?: AbortSignal): Promise<void> {
  try { await drain(client.discover(authorInfo([pubkey]), { signal })); } catch { /* a missing list only means fewer locations */ }
}

/** The cap for one file of an item, by what it is. */
function capOf(f: FileRef): number {
  const p = filePath(f);
  if (f.m.startsWith('audio/')) return MAX_SAMPLE_BYTES;
  if (/\.json$/i.test(p)) return MAX_JSON_BYTES;
  return MAX_MODULE_BYTES;
}

/**
 * The published WAV of a sample this browser already holds. The store keeps PCM, so the studio's own float WAV is
 * written again: with the item's licence in INFO (as wubl publishes it), else bare (as it did before). A file encoded
 * any other way matches neither, and is fetched.
 */
async function heldFile(f: FileRef | undefined, deps: OpenDeps, license?: string): Promise<Uint8Array | undefined> {
  if (!deps.getSample || !f?.pcm || f.m !== 'audio/wav') return;
  const pcm = await deps.getSample('sha256:' + f.pcm);
  if (!pcm || deps.signal?.aborted || pcm.byteLength > f.size) return;
  const made = [...(license ? [licensedWav(pcm, license)] : []), encodeWav(pcm, SAMPLE_RATE, 'f32')];
  return made.find((b) => b.byteLength === f.size && verifyFile(f, b)) ?? made.at(-1);
}
const licenseTag = (entry: ParsedEvent) => entry.event.tags.find((t) => t[0] === 'license')?.[1];

/**
 * Every file of `entry` (or those `want` picks), size-capped, hash-verified. Throws, naming what is missing,
 * unless every one arrived.
 */
export async function fetchFiles(entry: ParsedEvent, deps: OpenDeps, want: (f: FileRef) => boolean = () => true): Promise<Map<string, { file: FileRef; bytes: Uint8Array; aliases: string[] }>> {
  const files = filesOf(entry).filter(want);
  if (!files.length) throw new OpenError('it lists no files to fetch');
  if (files.length > MAX_SONG_FILES) throw new OpenError(`it lists ${files.length} files: at most ${MAX_SONG_FILES}`);
  const big = files.find((f) => f.size > capOf(f));
  if (big) throw new OpenError(`${filePath(big)} is ${(big.size / 1048576).toFixed(1)} MB: too big to open`);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_SONG_BYTES) throw new OpenError(`its files add up to ${(total / 1048576).toFixed(0)} MB: at most ${MAX_SONG_BYTES / 1048576} MB`);
  const xs = new Set(files.map((f) => f.x));
  deps.progress?.(`fetching ${plural(xs.size, 'file')} · verifying hashes`);
  if (!deps.knownSources) await loadAuthor(deps.client, entry.event.pubkey, deps.signal);
  stopped(deps);
  const results: FileResult[] = [];
  await drain(resolveFiles(entry, {
    catalog: deps.client.catalog, settings: deps.client.settings, signal: deps.signal, hashes: xs,
    providers: deps.providers ?? { blossom: httpBytes, https: httpBytes }, maxBytes: MAX_SAMPLE_BYTES,
    ...(deps.getSample ? { local: (x: string) => heldFile(files.find((f) => f.x === x && f.pcm), deps, licenseTag(entry)) } : {}),
  }), (r) => {
    if (!xs.has(r.x)) return;
    results.push(r);
    deps.progress?.(`fetching ${plural(xs.size, 'file')} · ${results.filter((x) => x.status === 'verified').length} verified`);
  });
  if (deps.signal?.aborted) throw new OpenError('stopped');
  const out = new Map<string, { file: FileRef; bytes: Uint8Array; aliases: string[] }>();
  for (const r of results) if (r.status === 'verified') {
    const file = files.find((f) => f.x === r.x)!;
    out.set(r.x, { file, bytes: r.bytes, aliases: [r.path, ...r.aliases] });
  }
  const missing = files.filter((f) => !out.has(f.x)).map(filePath);
  if (missing.length) {
    const why = results.find((r) => r.status === 'missing' && r.reason === 'timeout') ? ' (timed out)' : '';
    throw new OpenError(`could not fetch ${missing.length === 1 ? missing[0] : `${missing.length} files: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`}${why}: no server had bytes matching the published hash`);
  }
  return out;
}

const pcmBytes = (pcm: Float32Array) => new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);

/** A WAV's PCM, checked against its published PCM hash when it carries one. */
export async function decodeSample(file: FileRef, bytes: Uint8Array, deps: OpenDeps): Promise<Float32Array> {
  let pcm = wavPcm(bytes);
  if (typeof pcm === 'string') {
    if (!deps.decodeAudio) throw new OpenError(`${filePath(file)}: ${pcm}`);
    try { pcm = await deps.decodeAudio(bytes.slice().buffer, filePath(file)); } catch (e) { throw new OpenError(`${filePath(file)} could not be decoded: ${e instanceof Error ? e.message : String(e)}`); }
  }
  if (file.pcm && !verifyPCM(file, pcmBytes(pcm))) throw new OpenError(`${filePath(file)}: the decoded audio does not match its published hash`);
  return pcm;
}

/** One audio file of an item: fetched, checked and decoded. */
export async function fetchAudio(entry: ParsedEvent, x: string, deps: OpenDeps): Promise<Float32Array> {
  const { file, bytes } = (await fetchFiles(entry, deps, (f) => f.x === x)).get(x)!;
  return decodeSample(file, bytes, deps);
}

async function put(deps: OpenDeps, pcm: Float32Array, name: string): Promise<string> {
  if (!deps.putSample) throw new OpenError('no sample store');
  const r = await deps.putSample(pcm, name);
  if (!r.ok) throw new OpenError(r.reason);
  return r.id;
}
const stopped = (deps: OpenDeps) => { if (deps.signal?.aborted) throw new OpenError('stopped'); };

const fail = (e: unknown): Outcome => ({ ok: false, text: e instanceof Error ? e.message : String(e) });

// ---------------------------------------------------------------- song

const cannot = (f: { path: string; m: string; size: number }) => f.size > capOf({ ...f, x: '' });
function acceptTree(files: readonly TreeFile[]) {
  const big = files.find(cannot);
  if (big) throw new OpenError(`${big.path} is ${(big.size / 1048576).toFixed(1)} MB: too big to open`);
  if (!files.some((f) => f.path === 'project.json')) throw new OpenError('it has no project.json');
}
const heldIn = (deps: OpenDeps, license?: string) => (f: TreeFile) => heldFile(f.pcm ? f : undefined, deps, license);
let parts: BlobStore | undefined;

/** A song's files from its tree, zipped. Finished parts are kept until the whole song arrived, so it can continue later. */
async function treeZip(tree: TreeRef, servers: readonly string[], deps: OpenDeps, key?: string, license?: string): Promise<{ zip: Uint8Array; done(): Promise<void> }> {
  const { fetchTree, idbBlobs } = await import('./trees.ts');
  const store = deps.parts ?? (parts ??= idbBlobs('wubl-nostr-downloads'));
  const { files, used } = await fetchTree(tree, { servers, store, key, maxBytes: MAX_SONG_BYTES, signal: deps.signal, settings: deps.client.settings,
    provider: deps.providers?.blossom, local: heldIn(deps, license), accept: acceptTree, progress: (p) => {
      deps.treeProgress?.(p);
      deps.progress?.(`${p.checked} of ${plural(p.files, 'file')} checked · ${(p.bytes / 1048576).toFixed(0)} of ${(p.total / 1048576).toFixed(0)} MB`);
    } });
  return { zip: zipSync(Object.fromEntries(files.map((f) => [f.file.path, f.bytes])), { level: 0 }), done: () => store.delete(used) };
}

/** An unlisted song by its link, as a new project. Nothing is opened unless every file arrived and was checked. */
export async function openUnlisted(link: string, deps: OpenDeps & { client: Pick<NostrClient, 'unlisted'> }): Promise<Outcome & { fault?: TreeFault }> {
  const { parseLink, TreeError } = await import('./trees.ts');
  try {
    if (!deps.openSong) throw new OpenError('cannot open songs here');
    const at = parseLink(link);
    deps.progress?.('looking for the song');
    const event = await deps.client.unlisted(at, deps.signal);
    stopped(deps);
    if (!event) throw new TreeError('missing', 'No relay in this link has the song');
    const { tree, servers } = readUnlisted(event);
    const { zip, done } = await treeZip(tree, servers, deps, at.key);
    stopped(deps);
    const text = await deps.openSong(zip);
    await done().catch(() => {});
    return { ok: true, text };
  } catch (e) {
    if (deps.signal?.aborted) return { ok: false, text: 'stopped' };
    return { ...fail(e), ...(e instanceof TreeError ? { fault: e.fault } : {}) };
  }
}

/** A published song (33572) as a `.wubl.zip`: every file at its path (and its aliases). */
export async function songZip(entry: ParsedEvent, deps: OpenDeps): Promise<Uint8Array> {
  if (entry.event.kind !== kinds.song) throw new OpenError('not a song');
  const tree = readTreeRef(entry.event), listed = filesOf(entry);
  if (tree && !tree.encrypted && validateSettings(deps.client.settings).transports.includes('blossom')) {
    await loadAuthor(deps.client, entry.event.pubkey, deps.signal);
    stopped(deps);
    const servers = [...new Set(planFiles(entry, { catalog: deps.client.catalog, settings: deps.client.settings })
      .flatMap((f) => f.locations.flatMap((l) => l.transport === 'blossom' ? [l.uri.slice(0, -65)] : [])))];
    try {
      const { zip, done } = await treeZip(tree, servers, deps, undefined, licenseTag(entry));
      await done().catch(() => {});
      return zip;
    } catch (e) {
      stopped(deps);
      // Up to 150 files are all listed too, so a tree that fails costs nothing. A bigger song has only its tree.
      if (listed.length < 2 || e instanceof OpenError) throw e;
    }
  }
  const got = await fetchFiles(entry, deps);
  const zip: Record<string, Uint8Array> = {};
  for (const { file, bytes, aliases } of got.values()) for (const p of new Set([filePath(file), ...aliases])) zip[p] = bytes;
  if (!zip['project.json']) throw new OpenError('it has no project.json');
  return zipSync(zip, { level: 0 });
}

/** Whose song this is and the licence its signed event carries: the new project keeps both. */
export function originOf(entry: ParsedEvent): SongOrigin {
  const { kind, pubkey, tags } = entry.event;
  const d = tags.find((t) => t[0] === 'd')?.[1] ?? '';
  const license = tags.find((t) => t[0] === 'license')?.[1];
  return { address: `${kind}:${pubkey}:${d}`, pubkey, ...(license ? { license } : {}), title: title(entry) };
}

export async function openSong(entry: ParsedEvent, deps: OpenDeps): Promise<Outcome> {
  try {
    if (!deps.openSong) throw new OpenError('cannot open songs here');
    const zip = await songZip(entry, deps);
    stopped(deps);
    deps.progress?.('opening it as a new project');
    return { ok: true, text: await deps.openSong(zip, originOf(entry)) };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- sample

export async function addSample(entry: ParsedEvent, deps: OpenDeps): Promise<Outcome> {
  try {
    if (entry.event.kind !== kinds.sample) throw new OpenError('not a sample');
    const wav = filesOf(entry).filter(isAudio);
    if (wav.length !== 1) throw new OpenError('it carries no audio file');
    const got = await fetchFiles(entry, deps, (f) => f.x === wav[0]!.x);
    const { file, bytes } = got.get(wav[0]!.x)!;
    const name = title(entry);
    await put(deps, await decodeSample(file, bytes, deps), name);
    return { ok: true, text: `added ${name} to your samples` };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- clip

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Unambiguous signed time signatures give the piano roll and an imported clip the same grid. */
export function itemMeter(facets: readonly string[]): Meter | undefined {
  const found = facets.filter(f => f.startsWith('sig:'));
  if (found.length !== 1 || !/^sig:\d{1,2}\/\d{1,2}$/.test(found[0]!)) return;
  const [beats, unit] = found[0]!.slice(4).split('/').map(Number);
  const meter = { beats: beats!, unit: unit as MeterUnit };
  if (validMeter({ bar: 1, ...meter })) return meter;
}

/** An untrusted published clip as a studio clip (new id, name = title): bounded, finite, clamped. */
export function clipFrom(raw: unknown, name: string): Clip {
  if (!raw || typeof raw !== 'object') throw new OpenError('it carries no clip data');
  const c = raw as { lengthTicks?: unknown; notes?: unknown; audio?: unknown; torus?: unknown };
  if (!finite(c.lengthTicks) || c.lengthTicks <= 0 || c.lengthTicks > MAX_CLIP_BARS * TICKS_PER_BAR) throw new OpenError('its length is out of range');
  const lengthTicks = Math.round(c.lengthTicks);
  if (!Array.isArray(c.notes) || c.notes.length > MAX_CLIP_NOTES) throw new OpenError(`its notes are missing or over ${MAX_CLIP_NOTES}`);
  const notes: Note[] = [];
  for (const n of c.notes as unknown[]) {
    if (!n || typeof n !== 'object') continue;
    const { tick, dur, pitch, vel, fx } = n as Record<string, unknown>;
    if (!finite(tick) || !finite(dur) || !finite(pitch) || !finite(vel) || tick < 0 || tick >= lengthTicks || dur <= 0) continue;
    const fxs: NoteFx[] = Array.isArray(fx) ? fx.filter((f): f is NoteFx => !!f && typeof f.id === 'string' && f.id.length <= 64 && finite(f.value)).slice(0, 16).map((f) => ({ id: f.id, value: f.value })) : [];
    notes.push({ tick: Math.round(tick), dur: Math.max(1, Math.round(Math.min(dur, lengthTicks))), pitch: Math.round(clamp(pitch, 0, 127)), vel: clamp(vel, 0, 1), ...(fxs.length ? { fx: fxs } : {}) });
  }
  // Torus performance data stays opaque on the wire: kept only when the device's own validator accepts it.
  let torus: Clip['torus'];
  if (c.torus !== undefined) {
    try { const t = JSON.parse(JSON.stringify(c.torus)) as unknown; if (validTorusPattern(t, lengthTicks)) torus = t as Clip['torus']; } catch { /* dropped */ }
  }
  const clip: Clip = { id: newId('clip'), name: name.slice(0, 32) || 'CLIP', lengthTicks, notes, ...(torus ? { torus } : {}) };
  if (c.audio === undefined) return clip;
  const why = checkAudio(c.audio);
  if (why) throw new OpenError(why);
  // A stretched copy is rendered locally for the song's tempo: never taken from the wire.
  const { stretched: _s, ...audio } = normalizeAudio(c.audio as Parameters<typeof normalizeAudio>[0]);
  return { ...clip, audio };
}

/** The first empty slot an audio clip can go to: the sampler rules may move it to another track (same slot), never over a clip. */
function audioSpot(store: ClipStore, place: NonNullable<OpenDeps['placeAudioClip']>, t: number, clip: Clip): { track: number; slot: number } {
  const first = (i: number) => store.project.tracks[i]?.slots.findIndex((s) => s === null) ?? -1;
  let slot = first(t);
  if (slot < 0) throw new OpenError(`${store.project.tracks[t]?.name ?? 'the track'} has no empty clip slot`);
  let r = place(store.project, t, slot, clip);
  if (typeof r === 'string') throw new OpenError(r);
  if (store.project.tracks[r.track]?.slots[slot] !== null) {
    const to = r.track;
    slot = first(to);
    if (slot < 0) throw new OpenError(`${store.project.tracks[to]?.name ?? 'the sampler track'} has no empty clip slot`);
    r = place(store.project, t, slot, clip);
    if (typeof r === 'string') throw new OpenError(r);
    if (r.track !== to || store.project.tracks[to]?.slots[slot] !== null) throw new OpenError('no empty slot for it');
  }
  return { track: r.track, slot };
}

/** `files` and `audio` fetch elsewhere; without both, `client` is needed. */
type ClipDeps = OpenDeps | (Omit<OpenDeps, 'client'> & Required<Pick<OpenDeps, 'files' | 'audio'>>);

/** Use the checked inline clip or recover only clip.json from a verified file source. */
export async function readClipData(entry: ParsedEvent, deps: OpenDeps): Promise<SharedClip> {
  if (entry.event.kind !== kinds.clip || entry.data.family !== 'item') throw new OpenError('not a clip');
  if (entry.data.clip) return entry.data.clip;
  const ref = entry.data.files.find((f) => f.path === 'clip.json' && f.m === 'application/vnd.wubl.clip+json');
  if (!ref) throw new OpenError('it carries no clip data');
  // payload() already caps clip.json at 1 MiB. Reject larger declarations before downloading them.
  if (ref.size > 1024 * 1024) throw new OpenError('its clip.json is invalid');
  const got = await (deps.files?.(entry, [ref.x]) ?? fetchFiles(entry, deps, (f) => f.x === ref.x));
  try {
    const raw = payload(ref, got.get(ref.x)!.bytes);
    if (raw?.format === 'wubl.clip/1' && (entry.data.subtype === 'audio') === !!raw.audio) return raw;
  } catch { /* report a bad file without exposing a parser error */ }
  throw new OpenError('its clip.json is invalid');
}

export async function addClip(entry: ParsedEvent, d: ClipDeps): Promise<Outcome> {
  const deps = d as OpenDeps;
  try {
    if (entry.event.kind !== kinds.clip) throw new OpenError('not a clip');
    const store = deps.store;
    if (!store) throw new OpenError('no track to add it to');
    const raw = clipFrom(await readClipData(entry, deps), title(entry));
    const meter = entry.data.family === 'item' && itemMeter(entry.data.facets);
    // Keep an implicit 4/4 grid implicit. An explicit clip meter would override the destination scene's grid.
    const clip = meter && (meter.beats !== 4 || meter.unit !== 4) ? { ...raw, meter } : raw;
    const t = store.track;
    const track = store.project.tracks[t];
    if (!track) throw new OpenError('no track selected');
    if ((track as { group?: unknown }).group) throw new OpenError('a group has no clips: pick a track inside it');
    if (clip.audio) {
      const place = deps.placeAudioClip;
      if (!place) throw new OpenError('audio clips cannot be added here');
      const want = clip.audio.sample.replace(/^sha256:/, '');
      const file = filesOf(entry).find((f) => f.role === 'sample' && f.pcm === want);
      if (!file) throw new OpenError('its audio file is not listed');
      // Where it goes is checked before anything is fetched or stored.
      audioSpot(store, place, t, clip);
      const pcm = await (deps.audio?.(entry, file.x) ?? fetchAudio(entry, file.x, deps));
      if (clip.audio.start + clip.audio.frames > pcm.length / 2) throw new OpenError('its region runs past the end of its audio');
      stopped(deps);
      // The song may have changed while fetching: place again on the current project.
      const spot = audioSpot(store, place, t, clip);
      const id = await put(deps, pcm, title(entry));
      if (id !== clip.audio.sample) throw new OpenError('its audio does not match the sample the clip names');
      stopped(deps);
      const r = place(store.project, t, spot.slot, clip);
      if (typeof r === 'string') throw new OpenError(r);
      store.edit(() => r.project, { devices: r.sampler !== 'keep', label: `add ${clip.name}` });
      store.select({ track: r.track, scene: r.slot });
      return { ok: true, text: `added ${clip.name} to ${store.project.tracks[r.track]?.name ?? 'the track'} · slot ${r.slot + 1}` };
    }
    const slot = track.slots.findIndex((s) => s === null);
    if (slot < 0) throw new OpenError(`${track.name} has no empty clip slot`);
    stopped(deps);
    store.setClip(t, slot, clip);
    if (store.project.tracks[t]?.slots[slot]?.id !== clip.id) throw new OpenError(`${track.name} would not take it`);
    store.select({ track: t, scene: slot });
    return { ok: true, text: `added ${clip.name} to ${track.name} · slot ${slot + 1}` };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- pack

/** The pack's member items (`kind:pubkey:d`), looked up on relays and read from the catalogue. At most 64. */
export async function packMembers(entry: ParsedEvent, client: OpenDeps['client']): Promise<ParsedEvent[]> {
  const links = ((entry.data as { members?: { target: string }[] }).members ?? []).map((m) => m.target).filter((c) => /^\d+:[0-9a-f]{64}:/.test(c));
  const coords = [...new Set(links)].slice(0, 64);
  await Promise.all(coords.map(async (c) => { try { await drain(client.discover(byCoordinate(c))); } catch { /* listed as not found */ } }));
  const out: ParsedEvent[] = [];
  for (const c of coords) {
    const found = client.catalog.query(byCoordinate(c).filters).filter((e) => e.key === c)
      .reduce<ParsedEvent | undefined>((a, b) => !a || b.event.created_at > a.event.created_at ? b : a, undefined);
    if (found) out.push(found);
  }
  return out;
}

/** Does it carry audio to add, directly or through an index? */
export const packHasFiles = (entry: ParsedEvent) => filesOf(entry).some((f) => isAudio(f) || f.role === 'index');

/** Bytes for an index entry: the author's Blossom servers (10063), checked against its hash. */
async function indexBytes(entry: ParsedEvent, f: FileRef, deps: OpenDeps): Promise<Uint8Array | undefined> {
  const held = await heldFile(f, deps, licenseTag(entry)).catch(() => undefined);
  if (held && verifyFile(f, held)) return held;
  const servers = deps.client.catalog.query([{ kinds: [kinds.servers], authors: [entry.event.pubkey] }])
    .flatMap((s) => (s.data as { locators?: { transport: Transport; uri: string }[] }).locators ?? []);
  const { allowPrivateHints } = validateSettings(deps.client.settings ?? {});
  const policy = { allowPrivateHints, maxBytes: MAX_SAMPLE_BYTES };
  const providers = deps.providers ?? { blossom: httpBytes, https: httpBytes };
  const signal = deps.signal ?? new AbortController().signal;
  for (const s of servers) {
    const provider = providers[s.transport];
    if (!provider || s.transport !== 'blossom') continue;
    try {
      const b = await provider({ ...s, uri: `${s.uri}/${f.x}`, x: f.x, size: f.size, path: filePath(f), publisher: entry.event.pubkey }, signal, policy);
      if (b && verifyFile(f, b)) return new Uint8Array(b);
    } catch { /* next server */ }
  }
  return undefined;
}

/** Every audio file of a pack (on the event and in its index) into the sample store. All fetched and checked first. */
export async function addPackSamples(entry: ParsedEvent, deps: OpenDeps): Promise<Outcome> {
  try {
    if (entry.event.kind !== kinds.pack) throw new OpenError('not a pack');
    const got = await fetchFiles(entry, deps, (f) => isAudio(f) || f.role === 'index');
    const wavs: { file: FileRef; bytes: Uint8Array }[] = [];
    const extra: FileRef[] = [];
    for (const { file, bytes } of got.values()) {
      if (file.role === 'index') {
        try { extra.push(...readPackIndex(file, bytes).filter(isAudio)); } catch (e) { throw new OpenError(`its index is invalid: ${e instanceof Error ? e.message : String(e)}`); }
      } else wavs.push({ file, bytes });
    }
    const todo = [...new Map(extra.filter((f) => !got.has(f.x)).map((f) => [f.x, f])).values()];
    if (wavs.length + todo.length > MAX_PACK_SAMPLES) throw new OpenError(`it has ${wavs.length + todo.length} samples: at most ${MAX_PACK_SAMPLES}`);
    const big = todo.find((f) => f.size > MAX_SAMPLE_BYTES);
    if (big) throw new OpenError(`${filePath(big)} is too big to add`);
    if (todo.reduce((n, f) => n + f.size, 0) > MAX_SONG_BYTES) throw new OpenError('its samples are too big to add together');
    const missing: string[] = [];
    for (const f of todo) {
      deps.progress?.(`fetching ${plural(todo.length, 'indexed file')} · ${wavs.length} verified`);
      const b = await indexBytes(entry, f, deps);
      if (b) wavs.push({ file: f, bytes: b }); else missing.push(filePath(f));
      if (deps.signal?.aborted) throw new OpenError('stopped');
    }
    if (missing.length) throw new OpenError(`could not fetch ${missing.length === 1 ? missing[0] : `${missing.length} files: ${missing.slice(0, 3).join(', ')}`}: no server had bytes matching the published hash`);
    if (!wavs.length) throw new OpenError('it has no samples');
    const decoded: { name: string; pcm: Float32Array }[] = [];
    for (const { file, bytes } of wavs) decoded.push({ name: filePath(file).split('/').pop()!.replace(/\.[a-z0-9]{1,5}$/i, ''), pcm: await decodeSample(file, bytes, deps) });
    stopped(deps);
    let added = 0;
    for (const d of decoded) {
      try { await put(deps, d.pcm, d.name); added++; }
      catch (e) { return { ok: false, text: `added ${added} of ${decoded.length} samples: ${e instanceof Error ? e.message : String(e)}` }; }
    }
    return { ok: true, text: `added ${plural(added, 'sample')} from ${title(entry)} to your samples` };
  } catch (e) { return fail(e); }
}
