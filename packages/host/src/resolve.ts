/** Resolve signed Web and Wasm publications. Relays and file servers supply bytes only. */
import { artifactLimit, DeviceUnavailableError, fetchArtifact } from './artifact-fetch.ts';
import { isHash, type Verified } from './artifact-verdict.ts';
import { checkPin, checkVerdict, flowProjection, type ArtifactPin } from './protocol-selection.ts';
export { DeviceUnavailableError, type ArtifactPin };
import { verifyPublication } from './verification.ts';
import { attestPublication } from './legacy-publication.ts';
import { nip19, verifyEvent, type Event as NostrEvent, type Filter } from 'nostr-tools';

export const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.nostr.band'];

type Artifact = Extract<Verified, { projection: 'iframe' }>
  | (Extract<Verified, { projection: 'wasm' }> & { readonly wasm: Uint8Array });

export type ResolvedDevice = Artifact & {
  readonly address: string;
  readonly event: NostrEvent;
  readonly legacyProof?: object;
  /** Original verified files, including all files of a historical aggregate. */
  readonly blobs: ReadonlyMap<string, Uint8Array>;
};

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
  if (decoded.type === 'nevent') return decoded;
  if (decoded.type === 'naddr') {
    const { kind, identifier } = decoded.data;
    if (kind === 5129 || kind === 1063) throw new Error('this publication requires an immutable event address');
    if ((kind === 15129 && !identifier) || (kind === 35129 && identifier)) return decoded;
    throw new Error('invalid Web manifest coordinate');
  }
  throw new Error('not an address (naddr1… or nevent1…)');
}

function filterFor(address: string, pin?: ArtifactPin): { filter: Filter; relays?: string[] } {
  const decoded = decodeAddress(address);
  if (decoded.type === 'naddr') {
    const d = decoded.data;
    if (pin) return { filter: { ids: [pin.eventId], limit: 1 }, relays: d.relays };
    const byName = d.kind === 15129 ? {} : { '#d': [d.identifier] };
    return { filter: { kinds: [d.kind], authors: [d.pubkey], ...byName, limit: 1 }, relays: d.relays };
  }
  const d = decoded.data;
  if (pin && pin.eventId !== d.id) throw new Error('event address differs from its saved pin');
  return { filter: { ids: [d.id], limit: 1 }, relays: d.relays };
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
 * and covers the id, so a matching id means these very bytes.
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

/** Capture the checked inputs independently of the caller and the guest. */
async function verified(address: string, event: NostrEvent, pin?: ArtifactPin, copy?: DeviceCopy): Promise<ResolvedDevice> {
  assertEventMatches(address, event);
  const blobs = new Map<string, Uint8Array>();
  let unavailable: DeviceUnavailableError | undefined;
  const artifact = await verifyPublication(event, async (hash, servers) => {
    // The Rust verifier authenticates and selects the binding before its first read.
    checkPin(event, pin);
    const projection = flowProjection(event);
    const saved = copy?.blobs.get(hash);
    if (copy && !saved) throw new Error(`blob ${hash.slice(0, 12)}… is not in the copy`);
    if (saved && projection && saved.byteLength > artifactLimit(projection)) throw new RangeError('oversized module body');
    const bytes = saved ? new Uint8Array(saved) : await fetchArtifact(hash, servers, projection).catch(error => {
      if (error instanceof DeviceUnavailableError) unavailable = error;
      throw error;
    });
    blobs.set(hash, bytes);
    return bytes;
  }).catch(error => { throw unavailable ?? error; });
  checkVerdict(event, artifact);
  const source = { address: address.trim(), event, blobs };
  if (artifact.protocol === 'napplet') {
    return { ...source, ...artifact, legacyProof: attestPublication(artifact, event, blobs) };
  }
  const bytes = blobs.get(artifact.hash);
  if (!bytes) throw new Error('verified module bytes missing');
  if (artifact.projection === 'wasm') return { ...source, ...artifact, wasm: bytes.slice() };
  const html = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (html !== artifact.html) throw new Error('publication verifier changed the signed HTML');
  return { ...source, ...artifact };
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
      else reject(new DeviceUnavailableError('device not found on any relay'));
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
          if (ev && (!best || ev.created_at > best.created_at || (ev.created_at === best.created_at && ev.id < best.id))) best = ev;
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

export async function resolveDevice(address: string, opts: { relays?: readonly string[]; timeoutMs?: number; pin?: ArtifactPin } = {}): Promise<ResolvedDevice> {
  if (opts.pin && (!isHash(opts.pin.eventId) || !isHash(opts.pin.hash))) throw new Error('invalid saved pin');
  const { filter, relays } = filterFor(address, opts.pin);
  // Only a signed event the address names counts: a relay can't shadow the real one with a newer impostor.
  const accept = (raw: unknown): NostrEvent | null => {
    try { const ev = plainEvent(raw); assertEventMatches(address, ev); return (!opts.pin || ev.id === opts.pin.eventId) && verifyEvent(ev) ? ev : null; } catch { return null; }
  };
  const candidates = new Set(relays);
  for (const relay of opts.relays ?? DEFAULT_RELAYS) candidates.add(relay);
  const event = await fetchEvent(filter, [...candidates], opts.timeoutMs ?? 8000, accept);
  return verified(address, plainEvent(event), opts.pin);
}

/**
 * Verify a kept copy of a device loaded by address, with no network at all: the event must be the one the
 * address names and validly signed by its author, and every blob the manifest names must be in the copy and
 * match its hash. Throws on any failure; never returns unverified bytes.
 */
export async function verifyDevice(address: string, copy: DeviceCopy, pin?: ArtifactPin): Promise<ResolvedDevice> {
  return verified(address, plainEvent(copy.event), pin, copy);
}
