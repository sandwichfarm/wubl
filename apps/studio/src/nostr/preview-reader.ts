/**
 * DISCOVER asks for previews of visible revisions, never the whole feed. Work stays in the account's worker:
 * signatures and file hashes are checked as for OPEN, and a publisher's waveform is only a display hint.
 */
import { MAX_BPM, MAX_CLIP_BARS, MAX_SAMPLE_FRAMES, MIN_BPM, SAMPLE_RATE, type Note } from '@wubl/engine';
import { audioFormat, kinds, pcmHash, readTreeRef, type Clip, type FileRef, type ParsedEvent, type WaveformSource } from '@wubl/nostr';
import { evictSample, getSample } from '../samples.ts';
import { clipFrom, decodeSample, fetchFiles, itemMeter, OpenError, readClipData, type OpenDeps } from './open.ts';
import { readActivity, readWaveform, waveform, type Activity } from './preview-hints.ts';
import { boundedWav } from './preview-wav.ts';

export interface SongPreview {
  kind: 'song';
  bpm?: number; sig?: string; key?: string; bars?: number; duration?: number;
  tracks?: number; clips?: number; modules?: number; samples?: number; files: number; bytes: number;
  /** Files and bytes cover only the visible file tags when a tree omits its totals. */
  partial?: boolean;
  activity?: Activity;
}
export interface NotePreview {
  kind: 'notes'; lengthTicks: number; notes: Note[]; bpm?: number; sig?: string; bars?: number;
}
export interface AudioPreview {
  kind: 'audio'; source: 'publisher' | 'local' | 'none'; peaks?: Uint8Array;
  duration?: number; bytes: number; key?: string; bpm?: number; reason?: string;
}
export type Preview = SongPreview | NotePreview | AudioPreview;

/** A decoder for formats other than Studio's float WAV. Only decodeAudioData needs the browser.
 * The worker transfers the encoded bytes and interleaves the native channels it gets back. */
export type PreviewDecoder = (bytes: Uint8Array, name: string, maxFrames: number) => Promise<Float32Array[]>;
type PreviewDeps = Pick<OpenDeps, 'client' | 'providers' | 'getSample' | 'signal'> & { decodeAudio?: PreviewDecoder };

async function interleave(decode: PreviewDecoder, bytes: Uint8Array, name: string, maxFrames: number, signal: AbortSignal) {
  const [left, right = left] = await decode(bytes, name, maxFrames);
  signal.throwIfAborted();
  if (!left || !right || left.length !== right.length || left.length > MAX_SAMPLE_FRAMES) throw new OpenError('invalid audio channels');
  if (left.length > maxFrames) throw new OpenError(PLAY_TO_LOAD);
  const out = new Float32Array(left.length * 2);
  for (let i = 0; i < left.length; i++) { out[2 * i] = left[i]!; out[2 * i + 1] = right[i]!; }
  return out;
}

type Item = Extract<ParsedEvent['data'], { family: 'item' }>;
type Release = Extract<ParsedEvent['data'], { family: 'release' }>;
type Audio = { kind: 'audio'; file: FileRef; region?: Clip['audio']; info: Pick<AudioPreview, 'duration' | 'bytes' | 'bpm' | 'key'> };

const facet = (d: Item, name: string) => d.facets.find(f => f.startsWith(name + ':'))?.slice(name.length + 1);
function count(d: Item, name: string, max = 999999) {
  const v = facet(d, name);
  if (v && /^\d+$/.test(v) && Number(v) <= max) return Number(v);
}
function tempo(d: Item, bpm?: number) {
  if (bpm && bpm >= MIN_BPM && bpm <= MAX_BPM) return bpm;
  const label = count(d, 'bpm', MAX_BPM);
  return label && label >= MIN_BPM ? label : undefined;
}
function signature(d: Item) {
  const meter = itemMeter(d.facets);
  if (meter) return meter.beats + '/' + meter.unit;
}

function song(e: ParsedEvent, d: Item): SongPreview {
  const links = (marker: string) => new Set(d.links.filter(l => l.marker === marker).map(l => l.target)).size;
  const audio = d.files.filter(f => f.m.startsWith('audio/') && f.role !== 'preview');
  const builtIns = new Set(d.external.filter(x => x.startsWith('wubl:device:'))).size;
  const tree = readTreeRef(e.event);
  // Older listings may hide files in a tree or module addresses in a separate index.
  const listed = !tree || tree.files === d.files.length;
  const totals = tree?.files !== undefined && tree.bytes !== undefined ? tree : undefined;
  const modules = listed && !d.files.some(f => f.path === 'addresses.json')
    ? builtIns + Math.max(links('module'), d.files.filter(f => f.path?.startsWith('modules/') && (f.m === 'text/html' || f.m === 'application/wasm')).length) : undefined;
  return {
    kind: 'song', bpm: tempo(d), key: facet(d, 'key'), sig: signature(d),
    bars: count(d, 'bars'), tracks: count(d, 'tracks'), clips: count(d, 'clips'), duration: d.duration,
    modules: count(d, 'modules') ?? modules,
    samples: count(d, 'samples') ?? (listed ? Math.max(links('sample'), new Set(audio.map(f => f.x)).size) : undefined),
    files: totals?.files ?? d.files.length, bytes: totals?.bytes ?? d.files.reduce((n, f) => n + f.size, 0),
    partial: !listed && !totals,
    activity: readActivity(e.event.tags),
  };
}

const fileDuration = (f: FileRef) => f.dur ?? (f.frames && f.rate ? f.frames / f.rate : undefined);
function audio(d: Item, region?: Clip['audio']): Audio {
  const file = region ? d.files.find(f => f.role === 'sample' && f.pcm === pcmHash(region.sample))
    : d.files.find(f => f.m.startsWith('audio/') && f.role !== 'preview');
  if (!file) throw new OpenError('its audio file is not listed');
  const seconds = fileDuration(file) ?? d.traits?.seconds ?? d.duration;
  const duration = region?.frames ? region.frames / SAMPLE_RATE : seconds && seconds - (region?.start ?? 0) / SAMPLE_RATE;
  return { kind: 'audio', file, region, info: {
    bytes: file.size, duration: duration && duration > 0 && duration <= MAX_SAMPLE_FRAMES / SAMPLE_RATE ? duration : undefined,
    // Audio previews play the source region at its recorded rate, even when the song uses a different tempo.
    bpm: region?.bpm ?? tempo(d), key: facet(d, 'key'),
  } };
}

/** A mix (kind 36787) plays its most dependable rendition: WAV decodes everywhere, then the widely supported encodings. */
const DECODABLE = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'webm'];
const TOO_LONG = 'Over 10 minutes: too long to play here';
function track(d: Release): Audio {
  const rank = (f: FileRef) => DECODABLE.indexOf(audioFormat(f.m));
  const file = d.files.filter(f => rank(f) >= 0).sort((a, b) => rank(a) - rank(b))[0];
  if (!file) throw new OpenError('it has no audio this browser can play');
  if (d.duration && d.duration > MAX_SAMPLE_FRAMES / SAMPLE_RATE) throw new OpenError(TOO_LONG);
  return { kind: 'audio', file, info: { bytes: file.size, duration: d.duration, key: d.facets.find(f => f.startsWith('key:'))?.slice(4) } };
}

const gain = (region: Clip['audio']) => 10 ** ((region?.gain ?? 0) / 20);
function shape(peaks: Uint8Array, region: Clip['audio']) {
  if (region?.reverse) peaks.reverse();
  if (region?.gain) {
    const scale = gain(region);
    for (let i = 0; i < peaks.length; i++) peaks[i] = Math.min(255, Math.round(peaks[i]! * scale));
  }
  return peaks;
}

/** A file hint covers the whole sample. Only show the clip's part when we can locate it. */
function hinted(e: ParsedEvent, { file, region }: Audio) {
  // Every rendition of a mix is the same audio. Its publisher hints the main file, which may not be the one we decode.
  const peaks = readWaveform(e.event.tags, e.data.family === 'release' ? e.data.files[0]?.x ?? file.x : file.x);
  if (!peaks || !region) return peaks;
  const start = region.start ?? 0;
  if (!start && !region.frames) return shape(peaks, region);
  const frames = Math.round((fileDuration(file) ?? 0) * SAMPLE_RATE), end = region.frames ? start + region.frames : frames;
  if (frames > MAX_SAMPLE_FRAMES || start >= end || end > frames) return;
  return shape(peaks.slice(Math.floor(peaks.length * start / frames), Math.ceil(peaks.length * end / frames)), region);
}

function measured(a: Audio, pcm: Float32Array): AudioPreview {
  return { kind: 'audio', source: 'local', ...a.info, duration: pcm.length / (2 * SAMPLE_RATE),
    peaks: waveform(pcm, gain(a.region), a.region?.reverse) };
}

/** A fresh array, transferable without detaching the cache. Web Audio can copy each channel directly. */
function planar(pcm: Float32Array, region: Clip['audio']): Float32Array {
  const frames = pcm.length / 2, out = new Float32Array(pcm.length), scale = gain(region);
  const safe = (x: number) => Number.isFinite(x) ? Math.min(1, Math.max(-1, x * scale)) : 0;
  for (let i = 0; i < frames; i++) {
    const j = (region?.reverse ? frames - 1 - i : i) * 2;
    out[i] = safe(pcm[j]!);
    out[frames + i] = safe(pcm[j + 1]!);
  }
  return out;
}

// Large recordings wait for Play. Keep a small, byte-bounded LRU of the *verified* PCM, only while DISCOVER is open.
const AUTO_LIMIT = 8 * 1024 * 1024, CACHE_LIMIT = 32 * 1024 * 1024, CACHE_FILES = 64;
const PLAY_TO_LOAD = 'Press Play to load this waveform';
// Reusing bytes with a different PCM claim would bypass the check on that claim.
const identity = (f: FileRef) => f.x + ':' + f.size + ':' + (f.pcm ?? '');
type Read<T> = { origin: string; stop: AbortController; users: number; players: number; start(): void; result: Promise<T> };

async function stored(id: string) {
  const pcm = await getSample(id);
  if (typeof window === 'undefined' && typeof indexedDB !== 'undefined') evictSample(id);
  return pcm;
}

export class PreviewReader {
  private cache = new Map<string, Float32Array>();
  private bytes = 0;
  private active = 0;
  private waiting = new Set<() => void>();
  private clips = new Map<string, Read<Clip>>();
  private files = new Map<string, Read<Float32Array>>();
  private lifetime = new AbortController();

  constructor(private entry: (key: string) => ParsedEvent) {}

  close() {
    this.lifetime.abort();
    this.lifetime = new AbortController();
    this.cache.clear();
    this.bytes = 0;
  }

  /** Two automatic file reads at a time. Clicking Play promotes a queued read or joins one in progress.
   * Each caller can leave independently. The final one cancels the metadata subscription and byte providers. */
  private async read<T>(pool: Map<string, Read<T>>, id: string, signal: AbortSignal, play: boolean,
    get: (s: AbortSignal, playing: () => boolean) => Promise<T>, origin = id): Promise<T> {
    signal.throwIfAborted();
    let task = pool.get(id);
    if (!task) {
      const stop = new AbortController();
      let start!: () => void;
      const result = new Promise<T>((resolve, reject) => {
        const cancel = () => { this.waiting.delete(start); reject(stop.signal.reason); };
        start = () => {
          if (!this.waiting.delete(start)) return;
          stop.signal.removeEventListener('abort', cancel);
          this.active++;
          get(stop.signal, () => task!.players > 0).then(resolve, reject).finally(() => {
            if (--this.active < 2) this.waiting.values().next().value?.();
          });
        };
        this.waiting.add(start);
        stop.signal.addEventListener('abort', cancel, { once: true });
      }).finally(() => { if (pool.get(id) === task) pool.delete(id); });
      task = { origin, stop, users: 0, players: 0, start, result };
      pool.set(id, task);
    }
    task.users++;
    if (play) task.players++;
    const abort = () => {
      if (play) task.players--;
      if (--task.users === 0 && pool.get(id) === task) { pool.delete(id); task.stop.abort(); }
    };
    signal.addEventListener('abort', abort, { once: true });
    if (play || this.active < 2) task.start();
    try {
      const data = await task.result;
      signal.throwIfAborted();
      return data;
    } catch (error) {
      // Matching hashes can have different signed locations. If another event's lookup failed,
      // give this one a chance with its own sources, sharing that retry only within the event.
      if (signal.aborted || task.origin === origin) throw error;
      return this.read(pool, id + ':' + origin, signal, play, get, origin);
    } finally { signal.removeEventListener('abort', abort); }
  }

  private async inspect(e: ParsedEvent, deps: PreviewDeps, signal: AbortSignal, play: boolean): Promise<SongPreview | NotePreview | Audio> {
    signal.throwIfAborted();
    const d = e.data;
    if (d.family === 'release' && d.type === 'track') return track(d);
    if (d.family !== 'item') throw new OpenError('no preview for this item');
    if (d.type === 'song') return song(e, d);
    if (d.type === 'sample') return audio(d);
    if (d.type !== 'clip') throw new OpenError('no preview for this item');
    const raw = d.clip ?? await this.read(this.clips, e.event.id, signal, play,
      s => readClipData(e, { client: deps.client, providers: deps.providers, signal: s }));
    if (raw.audio) return audio(d, raw.audio);
    const clip = clipFrom(raw, d.title);
    // The local instrument keeps its own parameters. No locks or module-specific extensions cross the port.
    const notes = clip.notes.map(({ tick, dur, pitch, vel }) => ({ tick, dur, pitch, vel }));
    return { kind: 'notes', notes, lengthTicks: clip.lengthTicks, bpm: tempo(d, raw.bpm),
      sig: signature(d), bars: count(d, 'bars', MAX_CLIP_BARS) };
  }

  private async samples(e: ParsedEvent, a: Audio, deps: PreviewDeps, signal: AbortSignal, play: boolean) {
    const { file, region } = a, id = identity(file);
    let pcm = this.cache.get(id);
    if (pcm) { this.cache.delete(id); this.cache.set(id, pcm); }
    else pcm = await this.read(this.files, id, signal, play, async (s, playing) => {
      const cached = this.cache.get(id);
      if (cached) return cached;
      const knownSources = file.inline !== undefined || !!file.urls?.length || (e.data.family === 'item' && !!e.data.locators.length)
        || !!deps.client.catalog.query([{ kinds: [kinds.servers], authors: [e.event.pubkey] }]).length;
      const { decodeAudio, ...rest } = deps;
      const options: OpenDeps = { ...rest, knownSources, signal: s, getSample: deps.getSample ?? stored };
      const got = await fetchFiles(e, options, f => f === file);
      const bytes = got.get(file.x)!.bytes;
      if (decodeAudio) options.decodeAudio = async (buffer, name) => {
        const limit = playing() ? MAX_SAMPLE_FRAMES : AUTO_LIMIT / 8;
        // The native float-WAV path already bounds allocation by verified bytes. Only the browser
        // fallback needs a preflight, before transferring anything to its non-cancellable decoder.
        if (limit !== MAX_SAMPLE_FRAMES && !boundedWav(bytes, AUTO_LIMIT)) throw new OpenError(PLAY_TO_LOAD);
        try { return await interleave(decodeAudio, new Uint8Array(buffer), name, limit, s); }
        catch (error) {
          // A listener clicked Play during a size-limited decode. Retry the same verified bytes at the full budget.
          if (s.aborted || limit === MAX_SAMPLE_FRAMES || !playing()) throw error;
          return interleave(decodeAudio, bytes.slice(), name, MAX_SAMPLE_FRAMES, s);
        }
      };
      const data = await decodeSample(file, bytes, options);
      s.throwIfAborted();
      if (!data.length || data.length % 2 || data.length > MAX_SAMPLE_FRAMES * 2) throw new OpenError('invalid audio length');
      if (data.byteLength <= CACHE_LIMIT && !this.cache.has(id)) {
        while (this.cache.size >= CACHE_FILES || this.bytes + data.byteLength > CACHE_LIMIT) {
          const key = this.cache.keys().next().value!;
          this.bytes -= this.cache.get(key)!.byteLength;
          this.cache.delete(key);
        }
        this.cache.set(id, data);
        this.bytes += data.byteLength;
      }
      return data;
    }, e.event.id);
    const first = region?.start ?? 0, last = region?.frames ? first + region.frames : pcm.length / 2;
    if (first >= last || last > pcm.length / 2) throw new OpenError('its region runs past the end of its audio');
    return pcm.subarray(first * 2, last * 2);
  }

  private current(key: string, revision: string) {
    const e = this.entry(key);
    if (e.event.id !== revision) throw new OpenError('this result has changed');
    return e;
  }

  async preview(key: string, revision: string, mode: WaveformSource, deps: PreviewDeps): Promise<Preview> {
    const signal = deps.signal ? AbortSignal.any([deps.signal, this.lifetime.signal]) : this.lifetime.signal;
    const e = this.current(key, revision);
    signal.throwIfAborted();
    const d = e.data;
    if (mode === 'publisher' && d.family === 'item' && d.type === 'clip' && d.subtype === 'audio' && !d.clip) {
      // Without a verified region there is no way to crop the hint. Only Play should fetch clip.json here.
      return { kind: 'audio', source: 'none', bytes: d.files.find(f => f.role === 'sample')?.size ?? 0,
        reason: 'Press Play to load clip details' };
    }
    const a = await this.inspect(e, deps, signal, false);
    signal.throwIfAborted();
    this.current(key, revision);
    if (a.kind !== 'audio') return a;
    const peaks = mode !== 'local' && hinted(e, a);
    if (peaks) return { kind: 'audio', ...a.info, source: 'publisher', peaks };
    const none = (reason: string): AudioPreview => ({ kind: 'audio', ...a.info, source: 'none', reason });
    if (mode === 'publisher') return none('No publisher waveform');
    if ((a.file.size > AUTO_LIMIT || !/^audio\/(wav|wave|x-wav|vnd\.wave)$/.test(a.file.m)) && !this.cache.has(identity(a.file))) {
      return none(PLAY_TO_LOAD);
    }
    try {
      const pcm = await this.samples(e, a, deps, signal, false);
      signal.throwIfAborted();
      this.current(key, revision);
      return measured(a, pcm);
    } catch (error) {
      signal.throwIfAborted();
      this.current(key, revision);
      const reason = error instanceof Error ? error.message : 'Waveform unavailable';
      return none(reason.endsWith(PLAY_TO_LOAD) ? PLAY_TO_LOAD : reason);
    }
  }

  async audio(key: string, revision: string, deps: PreviewDeps, onWaveform?: (a: AudioPreview) => void): Promise<Float32Array> {
    const signal = deps.signal ? AbortSignal.any([deps.signal, this.lifetime.signal]) : this.lifetime.signal;
    const e = this.current(key, revision);
    const a = await this.inspect(e, deps, signal, true);
    if (a.kind !== 'audio') throw new OpenError('it carries no audio');
    const pcm = await this.samples(e, a, deps, signal, true);
    signal.throwIfAborted();
    this.current(key, revision);
    if (onWaveform) await onWaveform(measured(a, pcm));
    signal.throwIfAborted();
    this.current(key, revision);
    return planar(pcm, a.region);
  }
}
