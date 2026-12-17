export interface BlobDescriptor { url: string; sha256: string; size: number; type?: string; uploaded?: number }
export type UploadResult = { ok: true; descriptor: BlobDescriptor } | { ok: false; status: number; reason: string };
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface BlossomClient {
  has(server: string, sha: string, signal?: AbortSignal): Promise<boolean>;
  upload(server: string, bytes: Uint8Array, sha: string, mime: string, permit: object, signal?: AbortSignal): Promise<UploadResult>;
}

const base = (server: string) => server.replace(/\/+$/, '');

export function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Minimal Blossom client (BUD-01/02/11). Never sends cookies or a referrer. */
export class Blossom implements BlossomClient {
  private readonly fetch: Fetch;
  constructor(fetchImpl: Fetch = (input, init) => globalThis.fetch(input, init)) { this.fetch = fetchImpl; }

  async has(server: string, sha: string, signal?: AbortSignal) {
    try {
      const res = await this.fetch(base(server) + '/' + sha, { method: 'HEAD', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
      return res.status === 200;
    } catch (error) {
      if (signal?.aborted) throw error;
      return false;
    }
  }

  async upload(server: string, bytes: Uint8Array, sha: string, mime: string, permit: object, signal?: AbortSignal): Promise<UploadResult> {
    let res: Response;
    try {
      res = await this.fetch(base(server) + '/upload', {
        method: 'PUT', credentials: 'omit', referrerPolicy: 'no-referrer', signal,
        headers: { Authorization: 'Nostr ' + base64url(JSON.stringify(permit)), 'X-SHA-256': sha, 'Content-Type': mime || 'application/octet-stream' },
        body: bytes as BodyInit,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      return { ok: false, status: 0, reason: error instanceof Error ? error.message : 'network error' };
    }
    const header = res.headers.get('X-Reason') ?? '';
    if (!res.ok) {
      const reason = res.status === 429 && !header.startsWith('rate-limited:') ? 'rate-limited: ' + (header || 'too many requests') : header || res.statusText || 'upload refused';
      return { ok: false, status: res.status, reason };
    }
    let descriptor: unknown;
    try { descriptor = await res.json(); } catch { descriptor = undefined; }
    const d = descriptor as Partial<BlobDescriptor> | undefined;
    if (!d || d.sha256 !== sha || typeof d.url !== 'string') return { ok: false, status: res.status, reason: 'server returned a different blob' };
    return { ok: true, descriptor: { url: d.url, sha256: d.sha256, size: Number(d.size ?? bytes.length), type: d.type, uploaded: d.uploaded } };
  }
}
