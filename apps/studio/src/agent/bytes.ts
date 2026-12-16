/**
 * Files an agent hands the studio or gets back: base64 both ways, and http(s) fetches by the page.
 * Shared by `sample import` (tools-audio.ts) and `project open` / `save` (tools-studio.ts).
 */
import { str, ToolError } from './args.ts';

/** Largest base64 payload: under the desktop MCP endpoint's 16 MB body cap. Bigger files go by URL. */
export const MAX_BASE64 = 15 * 1024 * 1024;
/** Largest file fetched by URL. */
export const MAX_FETCH = 128 * 1024 * 1024;

/** Decode base64 (plain, URL-safe, or a data: URL) to bytes. */
export function fromBase64(v: unknown): ArrayBuffer {
  const s = str(v, 'data', MAX_BASE64 + 256).replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 === 1) throw new ToolError('data must be the file\'s bytes as base64');
  const bin = atob(s.padEnd(Math.ceil(s.length / 4) * 4, '='));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** Bytes as plain base64. */
export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** How long `n` bytes are as base64. */
export const base64Length = (n: number): number => Math.ceil(n / 3) * 4;

/** Fetch an absolute http(s) URL (the page fetches it, so the server must allow CORS); `name` is the last path part, else `fallback`. */
export async function fetchBytes(v: unknown, fallback: string): Promise<{ bytes: ArrayBuffer; name: string }> {
  const raw = str(v, 'url', 4096).trim();
  let url: URL;
  try { url = new URL(raw); } catch { throw new ToolError('url must be an absolute http(s) URL'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ToolError('url must be an absolute http(s) URL');
  let res: Response;
  try { res = await fetch(url); } catch (e) { throw new ToolError(`could not fetch ${url.host}: ${e instanceof Error ? e.message : String(e)} (the server may not let this page read it: CORS)`); }
  if (!res.ok) throw new ToolError(`fetching the url answered HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_FETCH) throw new ToolError('that file is too big (over 128 MB)');
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > MAX_FETCH) throw new ToolError('that file is too big (over 128 MB)');
  let name = '';
  try { name = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? ''); } catch { /* a bad escape: no name */ }
  return { bytes, name: name || fallback };
}
