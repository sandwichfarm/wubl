import {
  createReplaceableAddress, isAddressableKind, isReplaceable, normalizeRelayUrl,
  parseReplaceableAddress, verifyEvent, type NostrEvent, type UnsignedEvent,
} from 'applesauce-core/helpers';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Nostr } from 'nostr-wasm';
import { check_clock, check_header, Clock, fits_envelope, fits_without_encoding, Header } from './generated/community.js';

export type { NostrEvent, UnsignedEvent, Filter } from 'applesauce-core/helpers';
export const kinds = {
  module: 33570, preset: 33571, song: 33572, stems: 33573, clip: 33574,
  sample: 33575, pack: 33576, asset: 33577, availability: 33578,
  storage: 11570, manifest: 35129, wasm: 1063, track: 36787, album: 34139,
  profile: 0, quote: 1, follows: 3, deletion: 5, reaction: 7, repost: 16, externalReaction: 17,
  comment: 1111, zapRequest: 9734, receipt: 9735, label: 1985, report: 1984,
  bookmarks: 10003, interests: 10015, crate: 30004, relaySet: 30002, relays: 10002,
  searchRelays: 10007, servers: 10063, preferences: 30078, draft: 31234,
  auth: 22242, upload: 24242, handler: 31990, recommendation: 31989, torrent: 2003,
  repository: 30617, state: 30618, patch: 1617, pullRequest: 1618,
} as const;
export type KindName = keyof typeof kinds;
export const itemTypes = ['module', 'preset', 'song', 'stems', 'clip', 'sample', 'pack', 'asset'] as const;
export type ItemType = typeof itemTypes[number];
export const itemKinds: number[] = [...itemTypes.map(t => kinds[t]), kinds.track, kinds.album, kinds.manifest];
Object.freeze(itemKinds);
export const limit = { event: 65536, inline: 32768, files: 150, availability: 500, batch: 100 } as const;

export class InvalidEvent extends Error {}
export function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new InvalidEvent(reason);
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const utf8 = (text: string) => new TextEncoder().encode(text);
export const hash = (data: Uint8Array | string) => bytesToHex(sha256(typeof data === 'string' ? utf8(data) : data));
export const isHash = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
export const isUInt = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
export const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
export const distinct = <T>(values: Iterable<T>) => Array.from(new Set(values));
export const tag = (e: Pick<UnsignedEvent, 'tags'>, name: string) => e.tags.find(t => t[0] === name)?.[1];
export const tags = (e: Pick<UnsignedEvent, 'tags'>, name: string) => e.tags.filter(t => t[0] === name);
export const values = (e: Pick<UnsignedEvent, 'tags'>, name: string) => tags(e, name).flatMap(t => t[1] ? [t[1]] : []);
export function one(e: Pick<UnsignedEvent, 'tags'>, name: string): string {
  const matches = tags(e, name);
  const value = matches[0]?.[1];
  check(matches.length === 1 && value && value.trim(), 'Expected one ' + name);
  return value;
}
export function uint(s: string | undefined, field: string): number {
  check(s !== undefined && /^\d+$/.test(s) && isUInt(Number(s)), 'Invalid ' + field);
  return Number(s);
}
export function address(value: string) {
  const p = parseReplaceableAddress(value);
  check(p && isHash(p.pubkey) && isReplaceable(p.kind) && (isAddressableKind(p.kind) || !p.identifier)
    && value === createReplaceableAddress(p.kind, p.pubkey, p.identifier), 'Invalid coordinate');
  return p;
}
export function coordinate(e: UnsignedEvent): string {
  check(isReplaceable(e.kind), 'No coordinate for this kind');
  return createReplaceableAddress(e.kind, e.pubkey, isAddressableKind(e.kind) ? tag(e, 'd') ?? '' : '');
}
export const releaseId = (coordinate: string) => hash(coordinate).slice(0, 12);
export function relayUrl(input: string): string | undefined {
  try {
    if (input.length > 2048 || !/^wss?:\/\//i.test(input)) return;
    const u = new URL(input);
    if (!u.username && !u.password && !u.hash) return normalizeRelayUrl(input);
  } catch { /* Discard a malformed hint independently. */ }
}
export function webUrl(input: string, origin = false): string | undefined {
  try {
    if (input.length > 4096 || /[\s\\]/.test(input) || !/^https?:\/\//i.test(input)) return;
    const u = new URL(input);
    if (u.username || u.password || u.hash || (origin && (u.pathname !== '/' || u.search))) return;
    return origin ? u.origin : u.href;
  } catch { /* One bad URL does not invalidate other locations. */ }
}

export function unsigned(pubkey: string, kind: number, tags: string[][], content = '', created_at = nowSeconds()): UnsignedEvent {
  return copyUnsigned({ pubkey, kind, tags, content, created_at });
}

/** Read the wire fields once. In particular never inherit a toJSON, a verification memo or a cached address. */
export function copyUnsigned(raw: unknown): UnsignedEvent {
  check(isRecord(raw), 'Expected an event');
  const { pubkey, kind, created_at, content, tags: input } = raw;
  check(isHash(pubkey) && typeof kind === 'number' && typeof created_at === 'number'
    && typeof content === 'string' && Array.isArray(input), 'Malformed event');
  const header = check_header(kind, created_at, content.length, input.length);
  check(header !== Header.Malformed && !/[\uD800-\uDFFF]/u.test(content), 'Malformed event');
  check(header !== Header.TooManyTags, 'Too many tags');
  let budget = limit.event - content.length;
  const copied: string[][] = [];
  for (const t of input) {
    check(Array.isArray(t) && t.length > 0 && t.length <= budget / 2, 'Malformed tag');
    const parts: string[] = [];
    for (const entry of t) {
      check(typeof entry === 'string' && (budget -= entry.length + 2) > 0 && !/[\uD800-\uDFFF]/u.test(entry), 'Invalid or oversized tag');
      parts.push(entry);
    }
    copied.push(parts);
  }
  const event = { pubkey, kind, tags: copied, content, created_at };
  if (!fits_without_encoding(limit.event - budget, copied.length)) {
    const signed = JSON.stringify({ ...event, id: '0'.repeat(64), sig: '0'.repeat(128) });
    check(fits_envelope(utf8(signed).length), 'Event exceeds 64 KiB');
  }
  return event;
}

const clockErrors = {
  [Clock.Future]: 'Event is too far in the future',
  [Clock.StaleAuthentication]: 'Stale authentication',
  [Clock.ExpectedOneExpiration]: 'Expected one expiration',
  [Clock.InvalidExpiration]: 'Invalid expiration',
  [Clock.Expired]: 'Expired event',
};

export function checkTime(e: UnsignedEvent, now: number): void {
  let expires: string | undefined;
  for (const tag of e.tags) if (tag[0] === 'expiration') {
    if (expires !== undefined) { expires = ''; break; }
    expires = tag[1]?.trim() ? tag[1] : '';
  }
  const verdict = check_clock(e.kind, e.created_at, now, expires);
  if (verdict !== Clock.Valid) throw new InvalidEvent(clockErrors[verdict]);
}

let accelerator: Nostr | undefined;
let loading: Promise<boolean> | undefined;

/** Load the packaged libsecp256k1 verifier once. A browser without WASM keeps using the v7 verifier. */
export function warmupVerification(): Promise<boolean> {
  return loading ??= import('nostr-wasm/gzipped').then(m => m.initNostrWasm()).then(wasm => {
    accelerator = wasm;
    return true;
  }).catch(() => false);
}

/** NIP-01 id and signature are always checked on the same plain object. */
export function verifyEnvelope(raw: unknown, now = nowSeconds()): NostrEvent {
  check(isRecord(raw), 'Expected an event');
  const { id, sig } = raw;
  check(isHash(id) && typeof sig === 'string' && /^[a-f0-9]{128}$/.test(sig), 'Malformed id or signature');
  const event = { ...copyUnsigned(raw), id, sig };
  checkTime(event, now);
  if (accelerator) {
    // Both paths check the canonical event hash and BIP-340 signature. Never retry a failed verification.
    try { accelerator.verifyEvent(event); }
    catch { throw new InvalidEvent('Invalid event id or signature'); }
  } else check(verifyEvent(event), 'Invalid event id or signature');
  return event;
}
