/** Only visible rows ask the account worker for previews. The list also mounts rows outside the viewport for smooth scrolling. */
import { SvelteMap } from 'svelte/reactivity';
import type { WaveformSource } from '@wubl/nostr';
import type { SocialSession } from './social-client.ts';
import type { RowView } from './social.ts';
import type { AudioPreview, Preview, PreviewDecoder } from './preview-reader.ts';
import { transferViews } from './port.ts';

/** A DISCOVER row, or any other view of a signed item: a mix (kind 36787) plays without a DISCOVER group. */
export type Target = Pick<RowView, 'key' | 'revision'> & Partial<Pick<RowView, 'group' | 'subtype' | 'kind'>>;
type Reader = Pick<SocialSession, 'preview'>;
export type Thumbnail = Preview | { kind: 'error'; message: string };

// The kind number alone keeps @wubl/nostr's parsers out of the main thread.
const MIX = 36787;
export const hasAudio = (r: Target) => r.kind === MIX || r.group === 'samples' || (r.group === 'clips' && r.subtype === 'audio');
export const playable = (r: Target) => r.kind === MIX || r.group === 'clips' || r.group === 'samples';
export const hasPreview = (r: Target) => playable(r) || r.group === 'songs';

export const ROW = 54;
export function visibleRows<T>(rows: readonly T[], scroll: number, height: number): T[] {
  if (!(height > 0 && scroll + height > 0)) return [];
  return rows.slice(Math.max(0, Math.floor(scroll / ROW)), Math.ceil((scroll + height) / ROW));
}

// Only for formats the worker's WAV decoder doesn't handle. The browser decodes at the studio's sample rate.
export const decodeAudio: PreviewDecoder = async (bytes, name, maxFrames) => {
  const buffer = bytes.buffer instanceof ArrayBuffer && bytes.buffer.byteLength === bytes.byteLength
    ? bytes.buffer : bytes.slice().buffer;
  const { decodeChannels } = await import('../samples.ts');
  return transferViews(await decodeChannels(buffer, name, maxFrames));
};

type Read = { abort: AbortController; audio: boolean; result: Promise<Thumbnail | undefined> };
const CACHE = 64;
const DWELL_MS = 80;

export class PreviewWindow {
  // A relay can replace an item without changing its coordinate. Cache by signed event id.
  readonly values = new SvelteMap<string, Thumbnail>();
  private session: Reader | null = null;
  private source: WaveformSource = 'auto';
  private visible = new Map<string, Target>();
  private pending = new Map<string, Read>();
  private timer?: ReturnType<typeof setTimeout>;

  update(session: Reader | null, source: WaveformSource, rows: Target[]): void {
    if (session !== this.session) {
      this.clear();
      this.session = session;
    }
    if (!session) return;
    const changed = source !== this.source;
    if (changed) {
      this.source = source;
      for (const [id, data] of this.values) {
        if (data.kind === 'audio' || data.kind === 'error') this.values.delete(id);
      }
    }
    const next = new Map(rows.filter(hasPreview).map(r => [r.revision, r]));
    if (!changed && next.size === this.visible.size && [...next.keys()].every(id => this.visible.has(id))) return;
    this.visible = next;
    for (const [id, read] of this.pending) {
      if (!next.has(id) || (changed && read.audio)) { read.abort.abort(); this.pending.delete(id); }
    }
    // A scroll through many screens or a burst of relay updates starts work only where it settles.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      for (const r of this.visible.values()) if (!this.values.has(r.revision)) void this.request(r);
    }, DWELL_MS);
  }

  /** A play button can ask immediately, including while its row is still within the dwell time. */
  async request(row: Target): Promise<Thumbnail | undefined> {
    const id = row.revision, session = this.session;
    if (!session) return;
    const hit = this.values.get(id);
    if (hit && hit.kind !== 'error') return hit;
    const current = this.pending.get(id);
    if (current) return current.result;
    const abort = new AbortController();
    const result = session.preview(row.key, id, this.source, { signal: abort.signal, decodeAudio })
      .catch((e: unknown): Thumbnail => ({ kind: 'error', message: e instanceof Error ? e.message : 'Preview unavailable' }))
      .then(data => {
        if (abort.signal.aborted) return;
        this.pending.delete(id);
        this.put(id, data);
        return data;
      });
    this.pending.set(id, { abort, audio: hasAudio(row), result });
    return result;
  }

  /** Once the listener has fetched the audio, show its actual peaks even if the automatic read had to skip it. */
  measured(row: Target, data: AudioPreview): void {
    const id = row.revision;
    if (this.source === 'publisher') return;
    this.pending.get(id)?.abort.abort();
    this.pending.delete(id);
    this.put(id, data);
  }

  private put(id: string, data: Thumbnail): void {
    this.values.set(id, data);
    if (this.values.size > CACHE) {
      for (const key of this.values.keys()) {
        if (!this.visible.has(key)) this.values.delete(key);
        if (this.values.size <= CACHE) break;
      }
    }
  }

  clear(): void {
    clearTimeout(this.timer);
    for (const read of this.pending.values()) read.abort.abort();
    this.pending.clear();
    this.visible.clear();
    this.values.clear();
    this.session = null;
  }
}
