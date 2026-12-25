import './nostr/no-network.ts';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Blossom, stallReason, type Fetch, type XhrLike } from '../src/nostr/blossom.ts';
import { hex } from '../src/nostr/assets.ts';
import { bytes, fakeBlossom, SERVER_S } from './nostr/fakes.ts';

const body = bytes('RIFF-progress-test-body');
const sha = hex(body);

/** A scriptable XMLHttpRequest: records what was sent, lets the test fire progress / load / error. */
class FakeXhr implements XhrLike {
  static last: FakeXhr | undefined;
  method = ''; url = ''; headers: Record<string, string> = {}; sent?: Uint8Array; aborted = false;
  withCredentials = true;
  status = 0; statusText = ''; responseText = '';
  responseHeaders: Record<string, string> = {};
  upload = { onprogress: null as ((e: { loaded: number }) => void) | null, onload: null as (() => void) | null };
  onprogress: (() => void) | null = null;
  onreadystatechange: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() { FakeXhr.last = this; }
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(k: string, v: string) { this.headers[k] = v; }
  getResponseHeader(k: string) { return this.responseHeaders[k] ?? null; }
  send(b: Uint8Array) { this.sent = b; }
  abort() { this.aborted = true; this.onabort?.(); }
  progress(loaded: number) { this.upload.onprogress?.({ loaded }); }
  respond(status: number, text: string, headers: Record<string, string> = {}) {
    this.upload.onload?.();
    this.status = status; this.responseText = text; this.responseHeaders = headers;
    this.onreadystatechange?.();
    this.onload?.();
  }
}
const xhrClient = (o: { stallMs?: number } = {}) => new Blossom(undefined, { xhr: () => new FakeXhr(), ...o });

afterEach(() => { vi.useRealTimers(); FakeXhr.last = undefined; });

it('reports a synchronous upload refusal and clears its stall timer', async () => {
  vi.useFakeTimers();
  const xhr = new FakeXhr();
  xhr.send = () => { throw new Error('upload refused'); };
  const b = new Blossom(undefined, { xhr: () => xhr });
  expect(await b.upload(SERVER_S, body, sha, 'audio/wav', {})).toMatchObject({
    ok: false, status: 0, reason: 'upload refused',
  });
  expect(vi.getTimerCount()).toBe(0);
});

describe('Blossom upload over XHR', () => {
  it('reports cumulative progress, sends no cookies, and maps the descriptor', async () => {
    const seen: number[] = [];
    const p = xhrClient().upload(SERVER_S + '/', body, sha, 'audio/wav', { kind: 24242 }, undefined, n => seen.push(n));
    const x = FakeXhr.last!;
    expect(x.method).toBe('PUT');
    expect(x.url).toBe(SERVER_S + '/upload');
    expect(x.withCredentials).toBe(false);
    expect(x.headers['X-SHA-256']).toBe(sha);
    expect(x.headers.Authorization).toMatch(/^Nostr /);
    expect(x.sent).toBe(body);
    x.progress(5); x.progress(12);
    expect(seen).toEqual([5, 12]);
    x.respond(200, JSON.stringify({ url: SERVER_S + '/' + sha, sha256: sha, size: body.length }));
    const r = await p;
    expect(r).toEqual({ ok: true, descriptor: { url: SERVER_S + '/' + sha, sha256: sha, size: body.length, type: undefined, uploaded: undefined } });
    expect(seen.at(-1)).toBe(body.length);
  });

  it('keeps the status / X-Reason / 429 mapping and the sha check', async () => {
    let p = xhrClient().upload(SERVER_S, body, sha, '', {});
    FakeXhr.last!.respond(413, '', { 'X-Reason': 'too large' });
    expect(await p).toEqual({ ok: false, status: 413, reason: 'too large' });
    p = xhrClient().upload(SERVER_S, body, sha, '', {});
    FakeXhr.last!.respond(429, '');
    expect(await p).toEqual({ ok: false, status: 429, reason: 'rate-limited: too many requests' });
    p = xhrClient().upload(SERVER_S, body, sha, '', {});
    FakeXhr.last!.respond(200, JSON.stringify({ url: 'x', sha256: 'f'.repeat(64) }));
    expect(await p).toMatchObject({ ok: false, reason: 'server returned a different blob' });
    p = xhrClient().upload(SERVER_S, body, sha, '', {});
    FakeXhr.last!.onerror!();
    expect(await p).toEqual({ ok: false, status: 0, reason: 'network error' });
  });

  it('times out when progress stops, and also while waiting for the response after the body is sent', async () => {
    vi.useFakeTimers();
    const client = xhrClient({ stallMs: 1000 });
    const p = client.upload(SERVER_S, body, sha, '', {});
    const x = FakeXhr.last!;
    await vi.advanceTimersByTimeAsync(900); x.progress(4);
    await vi.advanceTimersByTimeAsync(900); x.progress(8);
    // Body fully sent; the server never answers.
    await vi.advanceTimersByTimeAsync(900); x.upload.onload!();
    await vi.advanceTimersByTimeAsync(999);
    expect(x.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(x.aborted).toBe(true);
    const r = await p;
    expect(r).toEqual({ ok: false, status: 0, reason: stallReason(1000) });
    expect(r.ok === false && r.reason).toMatch(/timed out/);
  });

  it('aborts the request on the signal and rejects', async () => {
    const ac = new AbortController();
    const p = xhrClient().upload(SERVER_S, body, sha, '', {}, ac.signal);
    const x = FakeXhr.last!;
    ac.abort(new DOMException('Cancelled', 'AbortError'));
    await expect(p).rejects.toThrow('Cancelled');
    expect(x.aborted).toBe(true);
    // Already aborted: nothing is opened.
    FakeXhr.last = undefined;
    await expect(xhrClient().upload(SERVER_S, body, sha, '', {}, ac.signal)).rejects.toThrow('Cancelled');
    expect(FakeXhr.last).toBeUndefined();
  });

  it('an injected fetch stays the transport (no global XHR bypass)', async () => {
    const g = globalThis as { XMLHttpRequest?: unknown };
    const had = 'XMLHttpRequest' in g, prev = g.XMLHttpRequest;
    g.XMLHttpRequest = FakeXhr;
    try {
      const fake = fakeBlossom();
      FakeXhr.last = undefined;
      const r = await new Blossom(fake.fetch).upload(SERVER_S, body, sha, '', {});
      expect(r.ok).toBe(true);
      expect(FakeXhr.last).toBeUndefined();
      expect(fake.puts).toHaveLength(1);
    } finally { if (had) g.XMLHttpRequest = prev; else delete g.XMLHttpRequest; }
  });
});

describe('Blossom fetch fallback', () => {
  const never: Fetch = (_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));

  it('a fetch that never resolves ends with the timeout reason', async () => {
    const r = await new Blossom(never, { stallMs: 20 }).upload(SERVER_S, new Uint8Array(0), hex(new Uint8Array(0)), '', {});
    expect(r).toEqual({ ok: false, status: 0, reason: stallReason(20) });
  });

  it('times out even when the fetch ignores its signal', async () => {
    const deaf: Fetch = () => new Promise(() => {});
    const r = await new Blossom(deaf, { stallMs: 20 }).upload(SERVER_S, new Uint8Array(0), hex(new Uint8Array(0)), '', {});
    expect(r).toMatchObject({ ok: false, reason: stallReason(20) });
  });

  it('STOP still rejects instead of reporting a timeout', async () => {
    const ac = new AbortController();
    const p = new Blossom(never, { stallMs: 10_000 }).upload(SERVER_S, body, sha, '', {}, ac.signal);
    ac.abort(new DOMException('Cancelled', 'AbortError'));
    await expect(p).rejects.toThrow('Cancelled');
  });

  it('reports the whole body as progress once the server accepted it', async () => {
    const fake = fakeBlossom();
    const seen: number[] = [];
    const r = await new Blossom(fake.fetch).upload(SERVER_S, body, sha, 'audio/wav', {}, undefined, n => seen.push(n));
    expect(r.ok).toBe(true);
    expect(seen).toEqual([body.length]);
    expect(fake.requests[0]!.init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it('a hanging HEAD counts as "not there" after its own timeout; STOP still throws', async () => {
    const fake = fakeBlossom({ hang: (_, m) => m === 'HEAD' });
    const client = new Blossom(fake.fetch, { hasTimeoutMs: 20 });
    expect(await client.has(SERVER_S, sha)).toBe(false);
    const ac = new AbortController();
    const p = new Blossom(fake.fetch, { hasTimeoutMs: 10_000 }).has(SERVER_S, sha, ac.signal);
    ac.abort(new DOMException('Cancelled', 'AbortError'));
    await expect(p).rejects.toThrow('Cancelled');
  });
});

describe('referrer', () => {
  it('the studio page sets no-referrer (XHR uploads inherit it; XHR has no per-request policy)', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toMatch(/<meta name="referrer" content="no-referrer">/);
  });
});
