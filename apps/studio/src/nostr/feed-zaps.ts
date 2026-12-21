/**
 * FEED's zap calls (feed-calls.ts spreads them in): an invoice for a card's author, then its receipt. The zap request
 * goes to the LNURL callback only (zap.ts), never to a relay; signed out, a key made for it signs it and is forgotten.
 */
import { kinds, zapRequest, type NostrClient, type NostrEvent, type ParsedEvent, type UnsignedEvent } from '@wubl/nostr';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { Subscription } from 'rxjs';
import type { Directory } from './discover.ts';
import { until } from './paced.ts';
import { paidBy, requestInvoice, type Fetch, type PendingZap } from './zap.ts';

export type Sign = (e: UnsignedEvent) => Promise<NostrEvent>;
/** What `watchZap` needs back from `zapInvoice`. */
export interface ZapTicket { invoice: string; nostrPubkey: string; requestId: string }
export type ZapInvoice = ({ ok: true; sats: number } & ZapTicket) | { ok: false; text: string };

const MAX_SATS = 10_000_000, MAX_PENDING = 20, MAX_NOTE = 280, WATCH_BACK_S = 600;

export interface ZapOptions {
  client: NostrClient;
  owner: string | null;
  dir: Pick<Directory, 'lightning' | 'label'>;
  /** The event a card's zaps go to. */
  target: (key: string) => ParsedEvent | undefined;
  fetch: Fetch;
}

export function feedZaps(o: ZapOptions) {
  const { client, owner, dir } = o;
  const pending = new Map<string, PendingZap & { key: string; relays: string[] }>();
  const watching = new Set<() => void>();
  /** Where the receipt should go: the account's read relays, else the session's relays. */
  const zapRelays = () => {
    const list = owner ? client.catalog.query([{ kinds: [kinds.relays], authors: [owner] }]).sort((a, b) => b.event.created_at - a.event.created_at)[0] : undefined;
    const read = list?.data.family === 'relays' ? list.data.read : [];
    return (read.length ? read : client.settings.relays).slice(0, 8);
  };
  const signRequest = async (unsigned: (pubkey: string) => UnsignedEvent, sign: Sign | null) => {
    if (sign && owner) return sign(unsigned(owner));
    const sk = generateSecretKey();
    return finalizeEvent(unsigned(getPublicKey(sk)), sk);
  };

  const calls = {
    /** An invoice for `sats` to the card's author. Only the zap dialog calls this: no lightning address is read before. */
    async zapInvoice(key: string, sats: number, note: string, sign: Sign | null): Promise<ZapInvoice> {
      const t = o.target(key);
      if (!t) return { ok: false, text: 'it is no longer listed' };
      const recipient = t.event.pubkey, address = dir.lightning(recipient);
      if (!address) return { ok: false, text: `${dir.label(recipient)} has no lightning address` };
      if (!Number.isSafeInteger(sats) || sats < 1 || sats > MAX_SATS) return { ok: false, text: 'choose an amount in sats' };
      const amountMsat = sats * 1000, relays = zapRelays(), comment = note.trim().slice(0, MAX_NOTE);
      const r = await requestInvoice({ address, amountMsat, allowPrivate: client.settings.allowPrivateHints, fetch: o.fetch,
        sign: async (lnurl) => {
          const signed = await signRequest((pk) => zapRequest(pk, t.event, { amountMsat, relays, lnurl, ...(comment ? { comment } : {}) }), sign);
          return { id: signed.id, json: JSON.stringify(signed) };
        } });
      if (!r.ok) return r;
      pending.set(r.value.requestId, { ...r.value, key, recipient, relays });
      for (const k of [...pending.keys()].slice(0, Math.max(0, pending.size - MAX_PENDING))) pending.delete(k);
      return { ok: true, sats, invoice: r.value.invoice, nostrPubkey: r.value.nostrPubkey, requestId: r.value.requestId };
    },
    /**
     * Wait for the receipt of an invoice `zapInvoice` gave for this card: `onPaid` once a receipt from that provider
     * matches it. It ends then, on `signal` (the dialog closed, the invoice expired) or when FEED closes.
     */
    watchZap(key: string, ticket: ZapTicket, onPaid: (paid: { sats: number }) => unknown, signal?: AbortSignal): Promise<void> {
      const z = pending.get(ticket.requestId);
      if (signal?.aborted || !z || z.key !== key || z.invoice !== ticket.invoice || z.nostrPubkey !== ticket.nostrPubkey) return Promise.resolve();
      const { ended, end } = until();
      // A receipt already in the catalogue arrives during `subscribe`: the subscription is held from the start.
      const held = new Subscription();
      const stop = () => { held.unsubscribe(); watching.delete(stop); end(); };
      watching.add(stop);
      signal?.addEventListener('abort', stop, { once: true });
      const since = Math.floor(Date.now() / 1000) - WATCH_BACK_S;
      held.add(client.discover({ filters: [{ kinds: [kinds.receipt], '#p': [z.recipient], since }], hints: z.relays }, { live: true }).subscribe({
        next: (c) => {
          if (held.closed || c.type === 'relay' || c.type === 'remove') return;
          const d = c.row.entry.data;
          if (d.family === 'social' && d.type === 'receipt' && paidBy(d, z)) { void onPaid({ sats: z.amountMsat / 1000 }); stop(); }
        },
        error: () => stop(),
      }));
      return ended;
    },
  };
  const stop = () => { for (const s of [...watching]) s(); pending.clear(); };
  return { calls, stop };
}
