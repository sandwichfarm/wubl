/**
 * Resolve a device published as a NIP-5D napplet (`naddr1…` / `nevent1…`).
 * This is the only nostr wubl does: find the manifest on relays, fetch its
 * blobs from the manifest's own servers, and let kehto verify the signature
 * and every blob hash. Relays and blob servers are accelerators, never identity.
 */
import { resolveNapplet } from '@kehto/nip/5d';
import { nip19, type Event as NostrEvent, type Filter } from 'nostr-tools';

export const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.nostr.band'];

export interface ResolvedDevice {
  readonly address: string;
  readonly title: string;
  readonly html: string;
  readonly hash: string;
}

export function isNappletAddress(s: string): boolean {
  return /^(nostr:)?(naddr1|nevent1)[0-9a-z]+$/.test(s.trim());
}

function filterFor(address: string): { filter: Filter; relays: string[] } {
  const decoded = nip19.decode(address.trim().replace(/^nostr:/, ''));
  if (decoded.type === 'naddr') {
    const d = decoded.data;
    return { filter: { kinds: [d.kind], authors: [d.pubkey], '#d': [d.identifier], limit: 1 }, relays: d.relays ?? [] };
  }
  if (decoded.type === 'nevent') {
    const d = decoded.data;
    return { filter: { ids: [d.id], limit: 1 }, relays: d.relays ?? [] };
  }
  throw new Error('not a napplet address (naddr1… or nevent1…)');
}

/** Ask several relays at once; resolve with the newest matching event. */
function fetchEvent(filter: Filter, relays: readonly string[], timeoutMs: number): Promise<NostrEvent> {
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
      ws.onopen = () => ws.send(JSON.stringify(['REQ', sub, filter]));
      ws.onmessage = (m) => {
        let msg: unknown;
        try { msg = JSON.parse(String(m.data)); } catch { return; }
        if (!Array.isArray(msg)) return;
        if (msg[0] === 'EVENT' && msg[1] === sub) {
          const ev = msg[2] as NostrEvent;
          if (!best || ev.created_at > best.created_at) best = ev;
        } else if (msg[0] === 'EOSE' && msg[1] === sub) {
          ws.close();
          if (--open === 0 || (best && 'ids' in filter)) finish();
        }
      };
      ws.onerror = () => { if (--open === 0) finish(); };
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
  const event = await fetchEvent(filter, [...new Set([...relays, ...(opts.relays ?? DEFAULT_RELAYS)])], opts.timeoutMs ?? 8000);
  const resolved = await resolveNapplet({ event: event as never, fetchBlob: (sha, servers) => fetchBlob(sha, servers) });
  const title = (resolved.manifest as { title?: string }).title || resolved.dTag || 'device';
  return { address: address.trim(), title, html: resolved.indexHtml, hash: resolved.artifactHash };
}
