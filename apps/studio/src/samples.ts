/**
 * The sample store (issue #25). Samples are interleaved stereo f32 PCM at
 * 48 kHz, content addressed (`sha256:<hex>` of the PCM bytes), kept in this
 * browser profile: IndexedDB `wubl-samples`, store `bytes` (key = id, value
 * { pcm, name, frames, created }), plus a small `meta` store so listing never
 * loads PCM. Sample bytes never go into the project, undo history or
 * localStorage: clips refer to a sample by id only.
 *
 * Without IndexedDB (unit tests) the store lives in memory only.
 */
import { MAX_SAMPLE_FRAMES, SAMPLE_RATE, sampleId } from '@wubl/engine';
import type { Traits } from './analysis/sample.ts';

/** What people say about a sample (never inferred): tags, licence, attribution, where it came from, a category that overrides the guess. */
export interface SampleTags {
  readonly tags?: readonly string[];
  /** e.g. own, cc0, cc-by, cc-by-sa, cc-by-nc, royalty-free, all-rights-reserved, or free text. */
  readonly license?: string;
  readonly attribution?: string;
  readonly source?: string;
  readonly category?: string;
}

export interface SampleInfo {
  readonly id: string;
  readonly name: string;
  readonly frames: number;
  readonly seconds: number;
  /** Bytes the PCM takes (frames × 2 channels × 4). */
  readonly bytes: number;
  readonly created: number;
  /** A copy the studio rendered (a time-stretch): not listed in the BROWSER, but counted in usage. */
  readonly derived?: { readonly from: string };
  /** Measured by `characterise` (absent until measured; measured again when TRAITS_VERSION changes). */
  readonly traits?: Traits;
  /** What people said about it. */
  readonly about?: SampleTags;
  /** An edit of another sample (trim, fade, normalise, pitch): listed, unlike a derived copy. */
  readonly editOf?: { readonly from: string; readonly how: string };
  /** A generated candidate not adopted yet (sound commissioning): kept out of the library until adopted. */
  readonly candidate?: { readonly commission: string; readonly candidate: string };
  /** Where a generated sound came from (sound commissioning): kept through edits. */
  readonly generated?: Provenance;
}

/** Provenance of generated audio (issue #69). Licence fields hold only what the provider stated: unknown stays unknown. */
export interface Provenance {
  readonly origin: 'generated';
  readonly provider: string;
  readonly model: string | null;
  readonly commission_id: string;
  readonly candidate_id: string;
  readonly parent_candidate: string | null;
  readonly seed: number | null;
  readonly generated_at: string;
  readonly license: string;
  readonly commercial_use: 'yes' | 'no' | 'unknown';
  readonly attribution_required: 'yes' | 'no' | 'unknown';
  readonly license_basis: string;
  readonly content_hash: string;
  /** The brief and the words sent (absent when the musician keeps prompts private). */
  readonly brief?: unknown;
  readonly prompt?: string;
  readonly processing_history: readonly { readonly op: string; readonly at: string; readonly from: string }[];
}

export type PutResult = { readonly ok: true; readonly id: string; readonly info: SampleInfo; readonly existed: boolean } | { readonly ok: false; readonly reason: string };

/** At most this many bytes of samples in this browser profile. */
export const SAMPLE_BUDGET = 256 * 1024 * 1024;
export { MAX_SAMPLE_FRAMES };

const DB = 'wubl-samples';
const BYTES = 'bytes';
const META = 'meta';
const pcmCache = new Map<string, Float32Array>();
let meta: Map<string, SampleInfo> | null = null;
const listeners = new Set<() => void>();
const hasIdb = () => typeof indexedDB !== 'undefined';

let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BYTES)) db.createObjectStore(BYTES);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}

function tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then((db) => new Promise<T | undefined>((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const req = fn(t);
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const infoOf = (id: string, name: string, frames: number, created: number, derived?: { from: string }): SampleInfo =>
  ({ id, name, frames, seconds: frames / SAMPLE_RATE, bytes: frames * 8, created, ...(derived ? { derived } : {}) });

async function loadMeta(): Promise<Map<string, SampleInfo>> {
  if (meta) return meta;
  const m = new Map<string, SampleInfo>();
  if (hasIdb()) {
    try {
      const all = await tx<SampleInfo[]>([META], 'readonly', (t) => t.objectStore(META).getAll() as IDBRequest<SampleInfo[]>);
      for (const x of all ?? []) if (x && typeof x.id === 'string') m.set(x.id, x);
    } catch (e) { console.warn('[wubl] sample store unavailable', e); }
  }
  meta ??= m;
  return meta;
}

const changed = () => { for (const l of listeners) l(); };

/** Called whenever a sample is added or deleted. */
export function onSamplesChanged(cb: () => void): () => void { listeners.add(cb); return () => listeners.delete(cb); }

/** Every stored sample (derived copies included; filter on `derived` for the BROWSER), newest first. */
export async function listSamples(): Promise<SampleInfo[]> {
  return [...(await loadMeta()).values()].sort((a, b) => b.created - a.created || a.name.localeCompare(b.name));
}

/** Bytes used by all samples. */
export async function sampleUsage(): Promise<{ used: number; budget: number }> {
  let used = 0;
  for (const x of (await loadMeta()).values()) used += x.bytes;
  return { used, budget: SAMPLE_BUDGET };
}

export async function sampleInfo(id: string): Promise<SampleInfo | null> { return (await loadMeta()).get(id) ?? null; }

/**
 * Store interleaved stereo 48 kHz PCM under its content address. Storing the
 * same bytes again is a no-op that returns the same id. Refused over ten
 * minutes or over the budget.
 */
export async function putSample(pcm: Float32Array, name: string, opts: { derived?: { from: string }; id?: string; editOf?: { from: string; how: string }; about?: SampleTags; candidate?: { commission: string; candidate: string }; generated?: Provenance } = {}): Promise<PutResult> {
  const frames = pcm.length >> 1;
  if (frames < 1 || pcm.length !== frames * 2) return { ok: false, reason: 'empty sample' };
  if (frames > MAX_SAMPLE_FRAMES) return { ok: false, reason: `sample is ${(frames / SAMPLE_RATE / 60).toFixed(1)} min: at most 10 min` };
  const id = opts.id ?? (await sampleId(pcm));
  const m = await loadMeta();
  const have = m.get(id);
  if (have) { pcmCache.set(id, pcm); return { ok: true, id, info: have, existed: true }; }
  const { used } = await sampleUsage();
  if (used + frames * 8 > SAMPLE_BUDGET) return { ok: false, reason: `sample store full: ${mb(used)} of ${mb(SAMPLE_BUDGET)} used, this needs ${mb(frames * 8)}. Delete unused samples` };
  const info: SampleInfo = { ...infoOf(id, name.slice(0, 64) || 'sample', frames, Date.now(), opts.derived), ...(opts.editOf ? { editOf: opts.editOf } : {}), ...(opts.about ? { about: opts.about } : {}), ...(opts.candidate ? { candidate: opts.candidate } : {}), ...(opts.generated ? { generated: opts.generated } : {}) };
  pcmCache.set(id, pcm);
  m.set(id, info);
  if (hasIdb()) {
    try {
      await tx([BYTES, META], 'readwrite', (t) => {
        t.objectStore(BYTES).put({ pcm, name: info.name, frames, created: info.created }, id);
        t.objectStore(META).put(info, id);
      });
    } catch (e) {
      console.warn('[wubl] could not keep sample', e);
      m.delete(id);
      pcmCache.delete(id);
      return { ok: false, reason: `could not store the sample: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  changed();
  return { ok: true, id, info, existed: false };
}

/**
 * Change a stored sample's metadata (traits, what people said, its name). Only the small `meta` record is written,
 * never the PCM. Returns the new info, or null when there is no such sample.
 */
export async function updateSampleInfo(id: string, patch: { traits?: Traits; about?: SampleTags | null; name?: string; candidate?: null; generated?: Provenance }, opts: { quiet?: boolean } = {}): Promise<SampleInfo | null> {
  const m = await loadMeta();
  const have = m.get(id);
  if (!have) return null;
  const { about: _a, candidate: _c, ...rest } = have;
  const about = patch.about === null ? undefined : patch.about ?? have.about;
  const candidate = patch.candidate === null ? undefined : have.candidate;
  const info: SampleInfo = { ...rest, ...(patch.traits ? { traits: patch.traits } : {}), ...(patch.name ? { name: patch.name.slice(0, 64) } : {}), ...(about ? { about } : {}), ...(candidate ? { candidate } : {}), ...(patch.generated ? { generated: patch.generated } : {}) };
  m.set(id, info);
  if (hasIdb()) {
    try { await tx([META], 'readwrite', (t) => { t.objectStore(META).put(info, id); }); } catch (e) { console.warn('[wubl] could not update sample info', e); }
  }
  if (!opts.quiet) changed();
  return info;
}

/** The PCM of a sample, or null when it is not in this profile. Shared: treat it as read-only. */
export async function getSample(id: string): Promise<Float32Array | null> {
  const hit = pcmCache.get(id);
  if (hit) return hit;
  if (!hasIdb()) return null;
  try {
    const v = await tx<{ pcm?: unknown }>([BYTES], 'readonly', (t) => t.objectStore(BYTES).get(id) as IDBRequest<{ pcm?: unknown }>);
    if (v && v.pcm instanceof Float32Array) { pcmCache.set(id, v.pcm); return v.pcm; }
  } catch { /* no store yet */ }
  return null;
}

/** Forget a sample (the caller checks it is unused). */
export async function deleteSampleBytes(id: string): Promise<void> {
  const m = await loadMeta();
  pcmCache.delete(id);
  const had = m.delete(id);
  if (hasIdb()) {
    try { await tx([BYTES, META], 'readwrite', (t) => { t.objectStore(BYTES).delete(id); t.objectStore(META).delete(id); }); } catch (e) { console.warn('[wubl] could not delete sample', e); }
  }
  if (had) changed();
}

/** Drop decoded PCM from memory (it stays in IndexedDB). */
export function evictSample(id: string): void { pcmCache.delete(id); }

export const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** Native decoder for formats other than our own WAV. Consumes the buffer. A worker can process the channels. */
export async function decodeChannels(bytes: ArrayBuffer, name: string, maxFrames = MAX_SAMPLE_FRAMES): Promise<Float32Array[]> {
  const ctx = new OfflineAudioContext(2, 1, SAMPLE_RATE);
  let buf: AudioBuffer;
  try {
    buf = await ctx.decodeAudioData(bytes);
  } catch {
    throw new Error(`${name}: not an audio file this browser can decode`);
  }
  const frames = buf.length;
  if (frames > MAX_SAMPLE_FRAMES) throw new Error(`${name} is ${(frames / SAMPLE_RATE / 60).toFixed(1)} min: at most 10 min`);
  if (frames > maxFrames) throw new Error('Press Play to load this waveform');
  return Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i));
}

/** Interleaved stereo at 48 kHz. A mono file is duplicated to both channels. */
export async function decodeAudioFile(bytes: ArrayBuffer, name = 'file'): Promise<Float32Array> {
  const channels = await decodeChannels(bytes.slice(0), name);
  const l = channels[0]!, r = channels[1] ?? l, frames = l.length;
  const out = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { out[i * 2] = l[i]!; out[i * 2 + 1] = r[i]!; }
  return out;
}

/** Mono of a region of interleaved stereo PCM. */
export function regionMono(pcm: Float32Array, start: number, frames: number): Float32Array {
  const n = Math.max(0, Math.min(frames, (pcm.length >> 1) - start));
  const m = new Float32Array(n);
  for (let i = 0; i < n; i++) m[i] = (pcm[(start + i) * 2]! + pcm[(start + i) * 2 + 1]!) * 0.5;
  return m;
}

/** Only for tests: forget everything in memory. */
export function resetSampleMemory(): void { pcmCache.clear(); meta = null; }
