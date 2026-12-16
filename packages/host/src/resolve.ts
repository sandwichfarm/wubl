/**
 * Resolve a device published as a NIP-5D napplet (`naddr1…` / `nevent1…`).
 * This is the only nostr wubl does: find the manifest on relays, fetch its
 * blobs from the manifest's own servers, and let kehto verify the signature
 * and every blob hash. Relays and blob servers are accelerators, never identity.
 *
 * A device resolved here carries the signed manifest event and the blobs it was built from, so the studio can
 * keep a copy (a song file bundles it). `verifyDevice` checks such a copy fully offline: the event must be the
 * one the address names, signed by its author, and every blob must match the manifest's hashes.
 */
import { resolveNapplet } from '@kehto/nip/5d';
import { nip19, verifyEvent, type Event as NostrEvent, type Filter } from 'nostr-tools';

export const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.nostr.band'];

export interface ResolvedDevice {
  readonly address: string;
  readonly title: string;
  readonly html: string;
  readonly hash: string;
  /** The signed manifest event the bytes were verified against. */
  readonly event: NostrEvent;
  /** Every blob the manifest named, by sha256 (lowercase hex), as verified. */
  readonly blobs: ReadonlyMap<string, Uint8Array>;
}

/** A kept copy of a device loaded by address: the signed manifest event and its blobs by sha256. Untrusted. */
export interface DeviceCopy {
  readonly event: unknown;
  readonly blobs: ReadonlyMap<string, Uint8Array>;
}

export function isNappletAddress(s: string): boolean {
  return /^(nostr:)?(naddr1|nevent1)[0-9a-z]+$/.test(s.trim());
}

const bare = (address: string) => address.trim().replace(/^nostr:/, '');

function decodeAddress(address: string): nip19.DecodedNaddr | nip19.DecodedNevent {
  let decoded: ReturnType<typeof nip19.decode>;
  try { decoded = nip19.decode(bare(address)); } catch { throw new Error('not an address (naddr1… or nevent1…)'); }
  if (decoded.type === 'naddr' || decoded.type === 'nevent') return decoded;
  throw new Error('not an address (naddr1… or nevent1…)');
}

function filterFor(address: string): { filter: Filter; relays: string[] } {
  const decoded = decodeAddress(address);
  if (decoded.type === 'naddr') {
    const d = decoded.data;
    return { filter: { kinds: [d.kind], authors: [d.pubkey], '#d': [d.identifier], limit: 1 }, relays: d.relays ?? [] };
  }
  if (decoded.type === 'nevent') {
    const d = decoded.data;
    return { filter: { ids: [d.id], limit: 1 }, relays: d.relays ?? [] };
  }
  throw new Error('not an address (naddr1… or nevent1…)');
}

/**
 * The event as a fresh plain object with only the signed fields, each type-checked. Nothing else on the
 * object survives (nostr-tools caches a verdict on the event object itself, so a copy must never bring one).
 */
function plainEvent(raw: unknown): NostrEvent {
  const e = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const isStr = (v: unknown): v is string => typeof v === 'string';
  if (!e || !isStr(e.id) || !isStr(e.pubkey) || !isStr(e.sig) || !isStr(e.content)
    || typeof e.created_at !== 'number' || typeof e.kind !== 'number'
    || !Array.isArray(e.tags) || !e.tags.every((t) => Array.isArray(t) && t.every(isStr))) {
    throw new Error('the manifest event is malformed');
  }
  return { id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: (e.tags as string[][]).map((t) => [...t]), content: e.content, sig: e.sig };
}

/**
 * Throw unless `event` is the one `address` names: for an naddr its kind, author and `d` identifier; for an
 * nevent its id, and its author and kind when the nevent carries them. The signature is checked separately
 * (resolveNapplet), and it covers the id, so a matching id means these very bytes.
 */
export function assertEventMatches(address: string, event: Pick<NostrEvent, 'id' | 'pubkey' | 'kind' | 'tags'>): void {
  const decoded = decodeAddress(address);
  if (decoded.type === 'naddr') {
    const d = decoded.data;
    const dTag = event.tags.find((t) => t[0] === 'd')?.[1] ?? '';
    if (event.kind !== d.kind || event.pubkey !== d.pubkey || dTag !== d.identifier) throw new Error('the manifest is not the one this address names');
    return;
  }
  const d = decoded.data;
  if (event.id !== d.id || (d.author && event.pubkey !== d.author) || (d.kind !== undefined && event.kind !== d.kind)) {
    throw new Error('the manifest is not the one this address names');
  }
}

/** Run kehto's verification over `event`, recording every blob it asked for (verified bytes only are returned). */
async function verified(address: string, event: NostrEvent, getBlob: (sha256: string, servers: readonly string[]) => Promise<Uint8Array>): Promise<ResolvedDevice> {
  assertEventMatches(address, event);
  const blobs = new Map<string, Uint8Array>();
  const resolved = await resolveNapplet({
    event: event as never,
    fetchBlob: async (sha, servers) => { const b = await getBlob(sha, servers); blobs.set(sha, b); return b; },
  });
  // resolveNapplet throws on any blob that does not match its hash, so what was recorded is what it verified.
  const title = (resolved.manifest as { title?: string }).title || resolved.dTag || 'device';
  return { address: address.trim(), title, html: resolved.indexHtml, hash: resolved.artifactHash, event, blobs };
}

/** Ask several relays at once; resolve with the newest event that `accept`s (a relay's other answers are ignored). */
function fetchEvent(filter: Filter, relays: readonly string[], timeoutMs: number, accept: (ev: unknown) => NostrEvent | null): Promise<NostrEvent> {
  return new Promise((resolve, reject) => {
    let best: NostrEvent | null = null;
    let open = relays.length;
    const sockets: WebSocket[] = [];
    const finish = () => {
      clearTimeout(timer);
      for (const s of sockets) try { s.close(); } catch { /* closed */ }
      if (best) resolve(best);
      else reject(new Error('device not found on any relay'));
    };
    const timer = setTimeout(finish, timeoutMs);
    for (const url of relays) {
      let ws: WebSocket;
      try { ws = new WebSocket(url); } catch { if (--open === 0) finish(); continue; }
      sockets.push(ws);
      const sub = `wubl${Math.random().toString(36).slice(2, 8)}`;
      // A relay is done once: on EOSE, an error or a close (a refused or dropped connection must not hold the
      // whole lookup until the timeout; offline, the kept copy is tried next).
      let done = false;
      const end = () => { if (done) return; done = true; if (--open === 0) finish(); };
      ws.onopen = () => ws.send(JSON.stringify(['REQ', sub, filter]));
      ws.onmessage = (m) => {
        let msg: unknown;
        try { msg = JSON.parse(String(m.data)); } catch { return; }
        if (!Array.isArray(msg)) return;
        if (msg[0] === 'EVENT' && msg[1] === sub) {
          const ev = accept(msg[2]);
          if (ev && (!best || ev.created_at > best.created_at)) best = ev;
        } else if (msg[0] === 'EOSE' && msg[1] === sub) {
          ws.close();
          if (best && 'ids' in filter) finish();
          end();
        }
      };
      ws.onerror = end;
      ws.onclose = end;
    }
  });
}

async function fetchBlob(sha256: string, servers: readonly string[]): Promise<Uint8Array> {
  const errors: string[] = [];
  for (const s of servers) {
    try {
      const res = await fetch(`${s.replace(/\/+$/, '')}/${sha256}`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      errors.push(`${s}: ${res.status}`);
    } catch (e) { errors.push(`${s}: ${String(e)}`); }
  }
  throw new Error(`blob ${sha256.slice(0, 12)}… unavailable (${errors.join('; ') || 'no servers'})`);
}

export async function resolveDevice(address: string, opts: { relays?: readonly string[]; timeoutMs?: number } = {}): Promise<ResolvedDevice> {
  const { filter, relays } = filterFor(address);
  // Only a signed event the address names counts: a relay can't shadow the real one with a newer impostor.
  const accept = (raw: unknown): NostrEvent | null => {
    try { const ev = plainEvent(raw); assertEventMatches(address, ev); return verifyEvent(ev) ? ev : null; } catch { return null; }
  };
  const event = await fetchEvent(filter, [...new Set([...relays, ...(opts.relays ?? DEFAULT_RELAYS)])], opts.timeoutMs ?? 8000, accept);
  return verified(address, plainEvent(event), fetchBlob);
}

/**
 * Verify a kept copy of a device loaded by address, with no network at all: the event must be the one the
 * address names and validly signed by its author, and every blob the manifest names must be in the copy and
 * match its hash. Throws on any failure; never returns unverified bytes.
 */
export async function verifyDevice(address: string, copy: DeviceCopy): Promise<ResolvedDevice> {
  const event = plainEvent(copy.event);
  return verified(address, event, async (sha) => {
    const b = copy.blobs.get(sha);
    if (!b) throw new Error(`blob ${sha.slice(0, 12)}… is not in the copy`);
    return b;
  });
}
