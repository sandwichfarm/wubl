export interface BlobDescriptor { url: string; sha256: string; size: number; type?: string; uploaded?: number }
export type UploadResult = { ok: true; descriptor: BlobDescriptor } | { ok: false; status: number; reason: string };
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
/** Cumulative bytes of the body sent so far. */
export type UploadProgress = (sentBytes: number) => void;

export interface BlossomClient {
  has(server: string, sha: string, signal?: AbortSignal): Promise<boolean>;
  upload(server: string, bytes: Uint8Array, sha: string, mime: string, permit: object, signal?: AbortSignal, onProgress?: UploadProgress): Promise<UploadResult>;
}

/** The parts of XMLHttpRequest the upload uses (tests pass a fake). */
export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  getResponseHeader(name: string): string | null;
  send(body: Uint8Array): void;
  abort(): void;
  withCredentials: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly responseText: string;
  readonly upload: { onprogress: ((e: { loaded: number }) => void) | null; onload: (() => void) | null };
  onprogress: (() => void) | null;
  onreadystatechange: (() => void) | null;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}

export interface BlossomOptions {
  /** XHR factory for uploads with progress. Default: the global XMLHttpRequest, unless a fetch was injected; null = fetch only. */
  xhr?: (() => XhrLike) | null;
  /** Abort an upload after this long without progress (or, once the body is sent, without a response). Default 30 s. */
  stallMs?: number;
  /** Give up on a HEAD after this long and treat the blob as not there. Default 10 s. */
  hasTimeoutMs?: number;
}

const DEFAULT_STALL_MS = 30_000;
const DEFAULT_HAS_TIMEOUT_MS = 10_000;
/** fetch() has no upload progress: its deadline also allows the body to go out at this many bytes per second. */
const FETCH_FLOOR_BYTES_PER_SECOND = 50_000;

const base = (server: string) => server.replace(/\/+$/, '');

export function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The cell reason for a stalled upload. The Progress window shows any reason matching /timed out/ as TIMEOUT. */
export const stallReason = (ms: number) => 'timed out: no progress for ' + Math.round(ms / 1000) + ' s';

const abortError = (signal: AbortSignal) => signal.reason ?? new DOMException('Aborted', 'AbortError');

/**
 * Minimal Blossom client (BUD-01/02/11). Never sends cookies or a referrer.
 *
 * Uploads go through XMLHttpRequest when there is one, for `upload.onprogress`; fetch is the fallback (Node, tests).
 * XHR has no per-request referrerPolicy: it uses the document's. The studio page sets
 * `<meta name="referrer" content="no-referrer">` (apps/studio/index.html, the same file the desktop app serves), so
 * XHR uploads send no referrer either. A page that embeds this client without that policy would send its origin.
 */
export class Blossom implements BlossomClient {
  private readonly fetch: Fetch;
  private readonly xhr: (() => XhrLike) | null;
  private readonly stallMs: number;
  private readonly hasTimeoutMs: number;

  constructor(fetchImpl?: Fetch, options: BlossomOptions = {}) {
    this.fetch = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    const globalXhr = typeof XMLHttpRequest === 'function' ? () => new XMLHttpRequest() as unknown as XhrLike : null;
    // An injected fetch is the transport (tests' in-memory servers): never bypass it with the global XHR.
    this.xhr = options.xhr !== undefined ? options.xhr : fetchImpl ? null : globalXhr;
    this.stallMs = options.stallMs ?? DEFAULT_STALL_MS;
    this.hasTimeoutMs = options.hasTimeoutMs ?? DEFAULT_HAS_TIMEOUT_MS;
  }

  /**
   * A HEAD that hangs is treated as "not there" (like any network error): the upload that follows has its own stall
   * timeout, so a dead server still ends failed, and a slow-to-HEAD server that accepts uploads still gets the file.
   */
  async has(server: string, sha: string, signal?: AbortSignal) {
    const own = new AbortController();
    const relay = () => own.abort(signal ? abortError(signal) : undefined);
    if (signal?.aborted) throw abortError(signal);
    signal?.addEventListener('abort', relay, { once: true });
    const timer = setTimeout(() => own.abort(new DOMException('HEAD timed out', 'TimeoutError')), this.hasTimeoutMs);
    try {
      const res = await this.fetch(base(server) + '/' + sha, { method: 'HEAD', credentials: 'omit', referrerPolicy: 'no-referrer', signal: own.signal });
      return res.status === 200;
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      return false;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', relay);
    }
  }

  async upload(server: string, bytes: Uint8Array, sha: string, mime: string, permit: object, signal?: AbortSignal, onProgress?: UploadProgress): Promise<UploadResult> {
    if (signal?.aborted) throw abortError(signal);
    const url = base(server) + '/upload';
    const headers: Record<string, string> = { Authorization: 'Nostr ' + base64url(JSON.stringify(permit)), 'X-SHA-256': sha, 'Content-Type': mime || 'application/octet-stream' };
    if (this.xhr) return this.viaXhr(this.xhr(), url, headers, bytes, sha, signal, onProgress);
    return this.viaFetch(url, headers, bytes, sha, signal, onProgress);
  }

  /** XHR: the stall clock restarts on every progress event and keeps running after the body is sent, until the response. */
  private viaXhr(xhr: XhrLike, url: string, headers: Record<string, string>, bytes: Uint8Array, sha: string, signal: AbortSignal | undefined, onProgress?: UploadProgress) {
    return new Promise<UploadResult>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        xhr.upload.onprogress = xhr.upload.onload = null;
        xhr.onprogress = xhr.onreadystatechange = xhr.onload = xhr.onerror = xhr.onabort = null;
        fn();
      };
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(() => { xhr.abort(); resolve({ ok: false, status: 0, reason: stallReason(this.stallMs) }); }), this.stallMs);
      };
      const onAbort = () => finish(() => { xhr.abort(); reject(abortError(signal!)); });
      signal?.addEventListener('abort', onAbort, { once: true });

      xhr.upload.onprogress = e => { arm(); onProgress?.(e.loaded); };
      xhr.upload.onload = () => { arm(); onProgress?.(bytes.byteLength); };
      // Response headers / body arriving also count as progress.
      xhr.onreadystatechange = () => { if (!done) arm(); };
      xhr.onprogress = () => { if (!done) arm(); };
      xhr.onerror = () => finish(() => resolve({ ok: false, status: 0, reason: 'network error' }));
      xhr.onabort = () => finish(() => signal?.aborted ? reject(abortError(signal)) : resolve({ ok: false, status: 0, reason: 'upload aborted' }));
      xhr.onload = () => finish(() => {
        let json: unknown;
        try { json = JSON.parse(xhr.responseText); } catch { json = undefined; }
        resolve(interpret(xhr.status, xhr.statusText, xhr.getResponseHeader('X-Reason') ?? '', json, sha, bytes.length));
      });

      try {
        xhr.open('PUT', url);
        xhr.withCredentials = false;
        for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
        arm();
        xhr.send(bytes);
      } catch (error) {
        finish(() => resolve({ ok: false, status: 0, reason: error instanceof Error ? error.message : 'network error' }));
      }
    });
  }

  /**
   * fetch has no upload progress, so the stall timeout here is a deadline for the whole request: `stallMs` plus time
   * for the body at a slow floor rate. Progress is reported once, when the server has answered.
   */
  private async viaFetch(url: string, headers: Record<string, string>, bytes: Uint8Array, sha: string, signal: AbortSignal | undefined, onProgress?: UploadProgress): Promise<UploadResult> {
    const own = new AbortController();
    let timedOut = false;
    const relay = () => own.abort(abortError(signal!));
    signal?.addEventListener('abort', relay, { once: true });
    const deadline = this.stallMs + Math.ceil(bytes.byteLength * 1000 / FETCH_FLOOR_BYTES_PER_SECOND);
    const timer = setTimeout(() => { timedOut = true; own.abort(new DOMException('Upload timed out', 'TimeoutError')); }, deadline);
    // A fetch implementation that ignores its signal must still give way to the timeout and to STOP.
    const gate = new Promise<never>((_, reject) => own.signal.addEventListener('abort', () => reject(own.signal.reason), { once: true }));
    gate.catch(() => {});
    try {
      let res: Response;
      try {
        res = await Promise.race([this.fetch(url, {
          method: 'PUT', credentials: 'omit', referrerPolicy: 'no-referrer', signal: own.signal, headers, body: bytes as BodyInit,
        }), gate]);
      } catch (error) {
        if (signal?.aborted) throw abortError(signal);
        if (timedOut) return { ok: false, status: 0, reason: stallReason(this.stallMs) };
        return { ok: false, status: 0, reason: error instanceof Error ? error.message : 'network error' };
      }
      let json: unknown;
      if (res.ok) {
        try { json = await Promise.race([res.json(), gate]); } catch {
          if (signal?.aborted) throw abortError(signal);
          if (timedOut) return { ok: false, status: 0, reason: stallReason(this.stallMs) };
          json = undefined;
        }
      }
      const result = interpret(res.status, res.statusText, res.headers.get('X-Reason') ?? '', json, sha, bytes.length);
      if (result.ok) onProgress?.(bytes.byteLength);
      return result;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', relay);
    }
  }
}

/** Status / X-Reason / descriptor → result. 429 always reads as `rate-limited:` so the pacer backs off. */
function interpret(status: number, statusText: string, header: string, json: unknown, sha: string, size: number): UploadResult {
  if (status < 200 || status > 299) {
    const reason = status === 429 && !header.startsWith('rate-limited:') ? 'rate-limited: ' + (header || 'too many requests') : header || statusText || 'upload refused';
    return { ok: false, status, reason };
  }
  const d = json as Partial<BlobDescriptor> | undefined;
  if (!d || typeof d !== 'object' || d.sha256 !== sha || typeof d.url !== 'string') return { ok: false, status, reason: 'server returned a different blob' };
  return { ok: true, descriptor: { url: d.url, sha256: d.sha256, size: Number(d.size ?? size), type: d.type, uploaded: d.uploaded } };
}
