import {
  EMPTY, Subject, TimeoutError, catchError, defaultIfEmpty, defer, finalize, from, fromEvent, map,
  merge, mergeMap, of, startWith, switchMap, take, takeUntil, throwError, timer, type Observable,
} from 'rxjs';
import { hexToBytes } from '@noble/hashes/utils.js';
import type { Catalog } from './catalog.ts';
import { filePath, inlineBytes, verifyFile, type FileRef, type Locator, type Transport } from './files.ts';
import { parseEvent, type ParsedEvent } from './parse.ts';
import { isPrivateHost } from './preferences.ts';
import { availabilityFor } from './queries.ts';
import { validateSettings, type NostrSettings } from './settings.ts';
import { check, isHash, isUInt, webUrl } from './wire.ts';

export interface FileLocation extends Locator {
  x: string;
  size: number;
  /** Path inside this provider's container. The destination path comes from the item. */
  path: string;
  publisher: string;
}
export interface FilePlan {
  file: FileRef;
  path: string;
  /** Other destinations for these exact bytes. One read satisfies all of them. */
  aliases: string[];
  locations: FileLocation[];
}
export interface PlanOptions {
  catalog?: Catalog;
  reader?: string;
  trust?: (pubkey: string) => number;
  settings?: Partial<NostrSettings>;
  /** Select only these files from the signed item. Unselected files never reach a provider. */
  hashes?: ReadonlySet<string>;
  /** Also try a single-block CID for files up to 256 KiB. */
  deriveCid?: boolean;
}

/** CIDv1, raw codec, SHA2-256. A derived CID is only a locator. */
export function rawCid(x: string): string {
  check(isHash(x), 'Invalid file hash');
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0, value = 0, result = 'b';
  for (const byte of [1, 0x55, 0x12, 0x20, ...hexToBytes(x)]) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += alphabet[(value >>> bits) & 31];
    }
  }
  return result + alphabet[(value << (5 - bits)) & 31];
}

function allowed(url: string, privateHints: boolean) {
  return !!webUrl(url) && (privateHints || !isPrivateHost(new URL(url).hostname));
}

/** Read the verified winners for #x, #a and the two server lists once per item. */
export function planFiles(target: ParsedEvent, options: PlanOptions = {}): FilePlan[] {
  const item = parseEvent(target.event);
  const { event, data } = item;
  check(data.family === 'item' || data.family === 'release', 'Expected a file-bearing item');
  const { catalog, reader, trust = () => 0 } = options;
  const { transports, allowPrivateHints } = validateSettings(options.settings ?? {});
  const hints = catalog?.query(availabilityFor(item, reader).filters) ?? [];
  const score = (pk: string) => pk === event.pubkey ? 2 : trust(pk);
  hints.sort((a, b) => score(b.event.pubkey) - score(a.event.pubkey));
  // Filter shared endpoints once. One repeated private server must not trigger URL parsing for every file.
  const allowedUrls = new Map<string, boolean>();
  const usable = ({ transport, uri }: Locator) => {
    if (!transports.includes(transport)) return false;
    if (!/^https?:/i.test(uri)) return true;
    if (!allowedUrls.has(uri)) allowedUrls.set(uri, allowed(uri, allowPrivateHints));
    return allowedUrls.get(uri);
  };
  const unique = (list: Locator[]) => [...new Map(list.filter(usable).map(l => [l.transport + ':' + l.uri, l])).values()];
  const origins = unique(data.locators);
  const servers = (pk: string) => hints.flatMap(h => h.data.family === 'servers' && h.event.pubkey === pk ? unique(h.data.locators) : []);
  const authorServers = servers(event.pubkey);
  const readerServers = reader && reader !== event.pubkey ? servers(reader) : [];
  const mirrors = hints.flatMap(h => h.data.family === 'availability' ? [{
    publisher: h.event.pubkey, hashes: new Set(h.data.hashes), files: h.data.files, locators: unique(h.data.locators),
  }] : []);

  const groups = new Map<string, FileRef[]>();
  for (const f of data.files) {
    if (options.hashes && !options.hashes.has(f.x)) continue;
    const key = f.x + ':' + f.size;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(f);
  }
  return [...groups.values()].map(group => {
    const file = group[0]!;
    const path = filePath(file);
    const paths = [...new Set(group.map(filePath))];
    const locations = new Map<string, FileLocation>();
    // Keep an untrusted, prolific mirror from exhausting the budget for every transport.
    const counts = new Map<Transport, number>();
    function add(locator: Locator, publisher: string, containerPath = path, direct = false) {
      const { transport } = locator;
      if ((direct && !usable(locator)) || (counts.get(transport) ?? 0) >= 32) return;
      let uri = locator.uri;
      if (transport === 'blossom') uri += '/' + file.x;
      if (!direct && (transport === 'https' || transport === 'ipfs')) {
        const encoded = containerPath.split('/').map(encodeURIComponent).join('/');
        uri += (transport === 'ipfs' ? '/' : '') + encoded;
      }
      if (uri.length > 4096) return;
      const key = JSON.stringify([transport, uri, transport === 'bittorrent' || transport === 'usenet' ? containerPath : '']);
      if (locations.has(key)) return;
      counts.set(transport, (counts.get(transport) ?? 0) + 1);
      locations.set(key, { ...locator, uri, publisher, path: containerPath, x: file.x, size: file.size });
    }

    for (const ref of group) {
      for (const uri of ref.urls ?? []) add({ transport: 'https', uri }, event.pubkey, filePath(ref), true);
      if (ref.cid) add({ transport: 'ipfs', uri: 'ipfs://' + ref.cid }, event.pubkey, filePath(ref), true);
    }
    for (const l of origins) for (const entry of paths) add(l, event.pubkey, entry);
    for (const server of authorServers) add(server, event.pubkey);
    for (const hint of mirrors) {
      if (!hint.hashes.has(file.x)) continue;
      const overrides = hint.files.filter(f => f.x === file.x && f.path).map(filePath);
      for (const l of hint.locators) for (const entry of overrides.length ? overrides : paths) add(l, hint.publisher, entry);
    }
    for (const server of readerServers) add(server, reader!);
    if (options.deriveCid && file.size <= 256 * 1024) add({ transport: 'ipfs', uri: 'ipfs://' + rawCid(file.x) }, event.pubkey, path, true);
    const rank = (l: Locator) => transports.indexOf(l.transport);
    return { file, path, aliases: paths.slice(1), locations: [...locations.values()].sort((a, b) => rank(a) - rank(b)) };
  });
}

type Bytes = Uint8Array | undefined;
/** `atMost`: the size is a limit, not a promise (a hashtree manifest). The caller's hash check decides. */
type Policy = Readonly<{ allowPrivateHints: boolean; maxBytes: number; atMost?: boolean }>;
/** Call whenever bytes (or response headers) arrive. A read that stays silent for `stallMs` is given up. */
export type Progress = () => void;
export type ByteProvider = (location: Readonly<FileLocation>, signal: AbortSignal, policy: Policy, progress?: Progress) => Bytes | Promise<Bytes>;
export interface ResolutionOptions extends PlanOptions {
  local?: (x: string, signal: AbortSignal) => Bytes | Promise<Bytes>;
  providers?: Partial<Record<Transport, ByteProvider>>;
  signal?: AbortSignal;
  concurrency?: number;
  maxBytes?: number;
  /** Start a second read of a small file after this long. */
  hedgeMs?: number;
  /** Start a second read of a big file only after the first has been silent this long: two whole copies are expensive. */
  bigHedgeMs?: number;
  /** Give up on one read after this long without progress, and try the next location. */
  stallMs?: number;
}

const BIG_FILE = 1024 * 1024;
/** The slowest steady read worth keeping. It bounds a server that drips bytes to look alive. */
const FLOOR_BYTES_PER_SECOND = 4096;

export type FileResult = { x: string; path: string; aliases: string[] } & (
  | { status: 'verified'; bytes: Uint8Array; source: 'local' | 'inline' | FileLocation }
  | { status: 'missing'; reason: 'unavailable' | 'timeout' | 'size-limit' }
);

/** Optional provider for Blossom GET and direct HTTP(S). Native fetchers must apply DNS policy at connection time. */
export const httpBytes: ByteProvider = async ({ transport, uri, size }, signal, { maxBytes, allowPrivateHints, atMost }, progress) => {
  if (signal.aborted || (transport !== 'https' && transport !== 'blossom') || !isUInt(size) || size > maxBytes || !allowed(uri, allowPrivateHints)) return;
  const response = await fetch(uri, { signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  progress?.();
  const reader = response.body?.getReader();
  if (!reader) return;
  let done = false;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const declared = response.headers.get('content-length');
    if (!response.ok || (declared !== null && Number(declared) > size)) return;
    const bytes = new Uint8Array(size);
    let offset = 0;
    while (!signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) {
        done = true;
        if (signal.aborted || (offset !== size && !atMost)) return;
        return offset === size ? bytes : bytes.slice(0, offset);
      }
      if (offset + chunk.value.byteLength > size) return;
      bytes.set(chunk.value, offset);
      offset += chunk.value.byteLength;
      if (chunk.value.byteLength) progress?.();
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!done) cancel();
    reader.releaseLock();
  }
};

/** Emits once, after `ms` without a beat. */
const silence = (beats: Observable<void>, ms: number) => beats.pipe(startWith(undefined), switchMap(() => timer(ms)), take(1));

function resolvePlan(plan: FilePlan, options: ResolutionOptions, policy: Policy, timeoutMs: number): Observable<FileResult> {
  const { file, path } = plan;
  const base = { x: file.x, path, aliases: plan.aliases };
  const missing = (reason: 'unavailable' | 'timeout' | 'size-limit'): FileResult => ({ ...base, status: 'missing', reason });
  if (file.size > policy.maxBytes) return of(missing('size-limit'));
  const inline = inlineBytes(file);
  if (inline && verifyFile(file, inline)) return of({ ...base, status: 'verified', source: 'inline', bytes: inline });

  const candidates: { source: 'local' | FileLocation; read: (signal: AbortSignal, progress: Progress) => Bytes | Promise<Bytes> }[] = [];
  if (options.local) candidates.push({ source: 'local', read: signal => options.local!(file.x, signal) });
  for (const location of plan.locations) {
    const provider = options.providers?.[location.transport];
    if (provider) candidates.push({ source: location, read: (signal, progress) => provider(Object.freeze(location), signal, policy, progress) });
  }
  if (!candidates.length) return of(missing('unavailable'));

  // Two workers share a priority queue. A fast miss falls through immediately. A stalled provider gets
  // a head start, then a second worker can make progress without waiting for it to be given up.
  // Time limits count silence, not transfer time: a long recording may take minutes, however many servers are listed.
  const drained = new Subject<void>();
  const activity = new Subject<void>();
  const stallMs = Math.min(options.stallMs ?? 15_000, timeoutMs);
  const longestMs = timeoutMs + Math.ceil(file.size * 1000 / FLOOR_BYTES_PER_SECOND);
  let timedOut = false;
  function next(): Observable<FileResult> {
    return defer(() => {
      const candidate = candidates.shift();
      if (!candidate) return EMPTY;
      if (!candidates.length) drained.next();
      const controller = new AbortController();
      const beats = new Subject<void>();
      const progress = () => { if (!controller.signal.aborted) { beats.next(); activity.next(); } };
      const givenUp = merge(silence(beats, stallMs), timer(longestMs)).pipe(mergeMap(() => throwError(() => new TimeoutError())));
      return merge(defer(async () => candidate.read(controller.signal, progress)), givenUp).pipe(
        take(1),
        map(bytes => {
          if (!(bytes instanceof Uint8Array) || bytes.byteLength !== file.size) return;
          // A provider can retain or reuse its buffer. Check the exact copy delivered to the consumer.
          const copy = new Uint8Array(bytes);
          if (verifyFile(file, copy)) return copy;
        }),
        catchError(error => {
          if (error instanceof TimeoutError) timedOut = true;
          return of(undefined);
        }),
        finalize(() => controller.abort()),
        mergeMap((bytes): Observable<FileResult> => bytes
          ? of({ ...base, status: 'verified', source: candidate.source, bytes }) : next()),
      );
    });
  }
  const half = Math.floor(stallMs / 2);
  const hedge = defer(() => file.size > BIG_FILE
    ? silence(activity, Math.min(options.bigHedgeMs ?? 5000, half)) : timer(Math.min(options.hedgeMs ?? 250, half)));
  const second = defer(() => candidates.length ? hedge.pipe(takeUntil(drained), mergeMap(next)) : EMPTY);
  const found = merge(next(), second).pipe(
    take(1), defaultIfEmpty(undefined),
    map(result => result ?? missing(timedOut ? 'timeout' : 'unavailable')),
  );
  // A long list of dead servers still ends: nothing arrived from any of them for `timeoutMs`.
  return merge(found, silence(activity, timeoutMs).pipe(map(() => missing('timeout')))).pipe(take(1));
}

/** Cold and offline by default. Per-file successes and misses arrive independently. Unsubscribe aborts active reads. */
export function resolveFiles(target: ParsedEvent, options: ResolutionOptions = {}): Observable<FileResult> {
  return defer(() => {
    if (options.signal?.aborted) return EMPTY;
    const { concurrency = 4, maxBytes = 64 * 1024 * 1024, hedgeMs = 250, bigHedgeMs = 5000, stallMs = 15_000 } = options;
    check(isUInt(concurrency) && concurrency > 0 && concurrency <= 32 && isUInt(hedgeMs) && isUInt(bigHedgeMs)
      && isUInt(stallMs) && stallMs > 0 && isUInt(maxBytes), 'Invalid resolution budget');
    const { timeoutMs, allowPrivateHints } = validateSettings(options.settings ?? {});
    const policy = Object.freeze({ allowPrivateHints, maxBytes });
    return from(planFiles(target, options)).pipe(
      mergeMap(plan => resolvePlan(plan, options, policy, timeoutMs), concurrency),
      takeUntil(options.signal ? fromEvent(options.signal, 'abort') : EMPTY),
    );
  });
}
