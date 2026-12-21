/**
 * Zaps (NIP-57) as FEED asks for them: an invoice from the author's lightning address, and the receipt that says it was
 * paid. Nothing here runs before the zap dialog asks. The zap request (kind 9734) goes to the LNURL callback only, never
 * to a relay. Lightning addresses and pay endpoints are untrusted: https only, and local or private hosts (and http) only
 * when the session allows private hints, as tests and local setups do.
 */
import { hash, isPrivateHost, matchesProvider, type ReceiptClaim } from '@wubl/nostr';
import { encodeBytes } from 'nostr-tools/nip19';

export type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
/** What a pay endpoint promised, checked. */
export interface PayInfo { callback: string; nostrPubkey: string; minSendable: number; maxSendable: number }
/** A zap request sent to a callback, kept so its receipt can be checked. */
export interface PendingZap { requestId: string; request: string; amountMsat: number; lnurl: string; recipient: string; invoice: string; nostrPubkey: string }

type Result<T> = { ok: true; value: T } | { ok: false; text: string };
const fail = (text: string): { ok: false; text: string } => ({ ok: false, text });

/** An endpoint URL anyone may be sent to: https on a public host, or anything web when private hints are allowed. */
function usable(url: string, allowPrivate: boolean): string | undefined {
  let u: URL;
  try { u = new URL(url); } catch { return undefined; }
  if (u.username || u.password || (u.protocol !== 'https:' && u.protocol !== 'http:')) return undefined;
  if (allowPrivate) return u.href;
  return u.protocol === 'https:' && !isPrivateHost(u.hostname) ? u.href : undefined;
}

/** LUD-16: `name@domain` is `https://domain/.well-known/lnurlp/name` (http for a private host, only when allowed). */
export function lnurlpUrl(address: string, allowPrivate: boolean): Result<string> {
  const m = /^([a-z0-9._+-]{1,64})@([a-z0-9.-]{1,253}(?::\d{1,5})?)$/i.exec(address.trim());
  if (!m) return fail('not a lightning address');
  const name = m[1]!, domain = m[2]!;
  const scheme = isPrivateHost(domain) ? 'http' : 'https';
  const url = usable(`${scheme}://${domain.toLowerCase()}/.well-known/lnurlp/${name.toLowerCase()}`, allowPrivate);
  return url ? { ok: true, value: url } : fail('that lightning address is on a private host');
}

/** The bech32 LNURL of an endpoint, as the zap request's `lnurl` tag and the callback's `lnurl` parameter carry it. */
export const lnurlOf = (url: string) => encodeBytes('lnurl', new TextEncoder().encode(url));

/** LUD-06 pay info that can take a zap (NIP-57 `allowsNostr` and a provider key) of this many millisats. */
export function payInfo(raw: unknown, amountMsat: number, allowPrivate: boolean): Result<PayInfo> {
  if (!raw || typeof raw !== 'object') return fail('the lightning address did not answer');
  const o = raw as Record<string, unknown>;
  if (o.status === 'ERROR') return fail(String(o.reason ?? 'the lightning address refused').slice(0, 120));
  const callback = typeof o.callback === 'string' ? usable(o.callback, allowPrivate) : undefined;
  const min = Number(o.minSendable), max = Number(o.maxSendable);
  if (o.tag !== 'payRequest' || !callback) return fail('the lightning address is not a pay endpoint');
  if (o.allowsNostr !== true || typeof o.nostrPubkey !== 'string' || !/^[0-9a-f]{64}$/.test(o.nostrPubkey)) return fail('the lightning address does not take zaps');
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || amountMsat < min || amountMsat > max) {
    return fail(`it takes ${Math.ceil(min / 1000)} to ${Math.floor(max / 1000)} sats`);
  }
  return { ok: true, value: { callback, nostrPubkey: o.nostrPubkey, minSendable: min, maxSendable: max } };
}

/** The callback with the amount, the signed zap request (the exact JSON whose hash the invoice must commit to) and the LNURL. */
export function callbackUrl(callback: string, amountMsat: number, request: string, lnurl: string): string {
  const u = new URL(callback);
  const extra = `amount=${amountMsat}&nostr=${encodeURIComponent(request)}&lnurl=${encodeURIComponent(lnurl)}`;
  return `${u.origin}${u.pathname}?${u.search ? u.search.slice(1) + '&' : ''}${extra}`;
}

/**
 * PAID only for a receipt from the provider the pay endpoint named, for this request, whose invoice is the one the
 * callback gave: then its amount and description hash are the ones asked for. Settlement itself stays unproven.
 */
export function paidBy(claim: ReceiptClaim, z: PendingZap): boolean {
  if (claim.requestId !== z.requestId) return false;
  const verify = (invoice: string) => invoice === z.invoice ? { amountMsat: z.amountMsat, descriptionHash: hash(z.request) } : undefined;
  return matchesProvider(claim, { recipient: z.recipient, nostrPubkey: z.nostrPubkey, lnurl: z.lnurl }, verify);
}

async function getJson(fetch: Fetch, url: string, signal?: AbortSignal): Promise<unknown> {
  const r = await fetch(url, { ...(signal ? { signal } : {}) });
  if (!r.ok) throw new Error(`the lightning address answered ${r.status}`);
  return r.json();
}

/**
 * Ask a lightning address for a zap invoice. `sign` gets the endpoint's LNURL and returns the signed zap request as
 * JSON; it is only called once the endpoint has said it takes zaps of this amount.
 */
export async function requestInvoice(o: { address: string; amountMsat: number; allowPrivate: boolean; fetch: Fetch; signal?: AbortSignal;
  sign: (lnurl: string) => Promise<{ id: string; json: string }> }): Promise<Result<Omit<PendingZap, 'recipient'>>> {
  const at = lnurlpUrl(o.address, o.allowPrivate);
  if (!at.ok) return at;
  try {
    const info = payInfo(await getJson(o.fetch, at.value, o.signal), o.amountMsat, o.allowPrivate);
    if (!info.ok) return info;
    const lnurl = lnurlOf(at.value), request = await o.sign(lnurl);
    const answer = await getJson(o.fetch, callbackUrl(info.value.callback, o.amountMsat, request.json, lnurl), o.signal) as { pr?: unknown; status?: unknown; reason?: unknown };
    if (answer?.status === 'ERROR') return fail(String(answer.reason ?? 'no invoice').slice(0, 120));
    if (typeof answer?.pr !== 'string' || !/^ln\S{8,4000}$/i.test(answer.pr)) return fail('the lightning address sent no invoice');
    return { ok: true, value: { requestId: request.id, request: request.json, amountMsat: o.amountMsat, lnurl, invoice: answer.pr, nostrPubkey: info.value.nostrPubkey } };
  } catch (e) {
    return fail(e instanceof Error ? e.message.slice(0, 120) : 'the lightning address did not answer');
  }
}
