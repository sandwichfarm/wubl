import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { kinds, parseEvent, track, zapRequest, type NostrEvent, type ReceiptClaim } from '@wubl/nostr';
import { makeZapReceipt } from 'nostr-tools/nip57';
import { callbackUrl, lnurlOf, lnurlpUrl, paidBy, payInfo, requestInvoice, type Fetch, type PendingZap } from '../src/nostr/zap.ts';
import { now, person } from './nostr/discover-fakes.ts';

const nadia = person('nadia'), joe = person('joe'), provider = person('provider'), stranger = person('stranger');
const mix = nadia.sign(track(nadia.pk, { d: 'tram', title: 'Late Tram', artist: 'nadia', duration: 92,
  audio: { x: 'a'.repeat(64), size: 10, m: 'audio/mpeg', url: `https://files.test/${'a'.repeat(64)}.mp3` } }, now));
const PAY = { tag: 'payRequest', callback: 'https://pay.example/cb/nadia', minSendable: 1000, maxSendable: 100_000_000, allowsNostr: true, nostrPubkey: provider.pk };

describe('a lightning address', () => {
  it('is an https well-known URL; a private host only when private hints are allowed, over http', () => {
    expect(lnurlpUrl('Nadia@Example.com', false)).toEqual({ ok: true, value: 'https://example.com/.well-known/lnurlp/nadia' });
    expect(lnurlpUrl('nadia@127.0.0.1:9000', false)).toMatchObject({ ok: false });
    expect(lnurlpUrl('nadia@localhost', false)).toMatchObject({ ok: false });
    expect(lnurlpUrl('nadia@127.0.0.1:9000', true)).toEqual({ ok: true, value: 'http://127.0.0.1:9000/.well-known/lnurlp/nadia' });
    expect(lnurlpUrl('not an address', true)).toMatchObject({ ok: false, text: 'not a lightning address' });
    expect(lnurlpUrl('a@b/c', true)).toMatchObject({ ok: false });
  });

  it('encodes as a bech32 LNURL (LUD-01)', () => {
    expect(lnurlOf('https://service.com/api?q=3fc3645b439ce8e7f2553a69e5267081d96dcd340693afabe04be7b0ccd178df')).toBe(
      'lnurl1dp68gurn8ghj7um9wfmxjcm99e3k7mf0v9cxj0m385ekvcenxc6r2c35xvukxefcv5mkvv34x5ekzd3ev56nyd3hxqurzepexejxxepnxscrvwfnv9nxzcn9xq6xyefhvgcxxcmyxymnserxfq5fns');
  });
});

describe('pay info', () => {
  it('takes a zap of this amount from a nostr-enabled pay endpoint', () => {
    expect(payInfo(PAY, 21000, false)).toEqual({ ok: true, value: { callback: PAY.callback, nostrPubkey: provider.pk, minSendable: 1000, maxSendable: 100_000_000 } });
  });
  it('refuses endpoints that cannot take it', () => {
    expect(payInfo({ ...PAY, allowsNostr: false }, 21000, false)).toMatchObject({ ok: false, text: 'the lightning address does not take zaps' });
    expect(payInfo({ ...PAY, nostrPubkey: 'NOPE' }, 21000, false)).toMatchObject({ ok: false });
    expect(payInfo({ ...PAY, minSendable: 50_000 }, 21000, false)).toMatchObject({ ok: false, text: 'it takes 50 to 100000 sats' });
    expect(payInfo({ ...PAY, maxSendable: 10_000 }, 21000, false)).toMatchObject({ ok: false });
    expect(payInfo({ ...PAY, tag: 'withdrawRequest' }, 21000, false)).toMatchObject({ ok: false });
    expect(payInfo({ status: 'ERROR', reason: 'no such user' }, 21000, false)).toEqual({ ok: false, text: 'no such user' });
    expect(payInfo(null, 21000, false)).toMatchObject({ ok: false });
  });
  it('holds its callback to the same host rules', () => {
    expect(payInfo({ ...PAY, callback: 'http://pay.example/cb' }, 21000, false)).toMatchObject({ ok: false });
    expect(payInfo({ ...PAY, callback: 'https://10.0.0.2/cb' }, 21000, false)).toMatchObject({ ok: false });
    expect(payInfo({ ...PAY, callback: 'http://127.0.0.1:9000/cb' }, 21000, true)).toMatchObject({ ok: true });
    expect(payInfo({ ...PAY, callback: 'javascript:alert(1)' }, 21000, true)).toMatchObject({ ok: false });
  });
});

describe('the callback', () => {
  it('carries the amount in millisats, the exact request JSON and the LNURL, after any query it had', () => {
    const json = JSON.stringify({ content: 'great tune & more', tags: [] });
    const url = callbackUrl('https://pay.example/cb?user=nadia', 21000, json, 'lnurl1xyz');
    expect(url).toBe(`https://pay.example/cb?user=nadia&amount=21000&nostr=${encodeURIComponent(json)}&lnurl=lnurl1xyz`);
    expect(url).not.toContain('+');
    expect(new URL(url).searchParams.get('nostr')).toBe(json);
  });
});

/** A fake LNURL server: pay info at the well-known URL, an invoice at the callback. */
function server(info: object = PAY, invoice = 'lnbc210n1fakeinvoice') {
  const asked: string[] = [];
  const fetch: Fetch = async (url) => {
    asked.push(url);
    const body = url.startsWith('https://pay.example/.well-known/') ? info : url.startsWith(PAY.callback) ? { pr: invoice } : undefined;
    return { ok: !!body, status: body ? 200 : 404, json: async () => body };
  };
  return { fetch, asked };
}
const signed = (lnurl: string, by = joe) => {
  const e = by.sign(zapRequest(by.pk, mix, { amountMsat: 21000, relays: ['wss://hub.test/'], lnurl, comment: 'nice' }, now));
  return { id: e.id, json: JSON.stringify(e) };
};

describe('asking for an invoice', () => {
  it('reads the pay info, signs the request only then, and sends it to the callback', async () => {
    const s = server(), order: string[] = [];
    const r = await requestInvoice({ address: 'nadia@pay.example', amountMsat: 21000, allowPrivate: false,
      fetch: async (u, i) => { order.push('fetch'); return s.fetch(u, i); }, sign: async (lnurl) => { order.push('sign'); return signed(lnurl); } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(order).toEqual(['fetch', 'sign', 'fetch']);
    expect(s.asked[0]).toBe('https://pay.example/.well-known/lnurlp/nadia');
    const cb = new URL(s.asked[1]!);
    expect(cb.searchParams.get('amount')).toBe('21000');
    expect(cb.searchParams.get('nostr')).toBe(r.value.request);
    expect(cb.searchParams.get('lnurl')).toBe(lnurlOf('https://pay.example/.well-known/lnurlp/nadia'));
    expect(r.value).toMatchObject({ invoice: 'lnbc210n1fakeinvoice', nostrPubkey: provider.pk, amountMsat: 21000, lnurl: cb.searchParams.get('lnurl') });
    expect(JSON.parse(r.value.request)).toMatchObject({ kind: kinds.zapRequest, id: r.value.requestId });
  });

  it('says why in one line, and never signs for an endpoint that cannot take zaps', async () => {
    let signs = 0;
    const sign = async (l: string) => { signs++; return signed(l); };
    const base = { address: 'nadia@pay.example', amountMsat: 21000, allowPrivate: false, sign };
    expect(await requestInvoice({ ...base, fetch: server({ ...PAY, allowsNostr: false }).fetch })).toMatchObject({ ok: false, text: 'the lightning address does not take zaps' });
    expect(await requestInvoice({ ...base, fetch: async () => { throw new Error('offline'); } })).toEqual({ ok: false, text: 'offline' });
    expect(await requestInvoice({ ...base, fetch: server(PAY, 'not an invoice').fetch })).toMatchObject({ ok: false, text: 'the lightning address sent no invoice' });
    expect(signs).toBe(1);
    const s = server();
    expect(await requestInvoice({ ...base, address: 'nadia@127.0.0.1:1', fetch: s.fetch })).toMatchObject({ ok: false });
    expect(s.asked).toEqual([]);
  });
});

describe('a zap receipt', () => {
  const lnurl = lnurlOf('https://pay.example/.well-known/lnurlp/nadia'), request = signed(lnurl);
  const zap: PendingZap = { requestId: request.id, request: request.json, amountMsat: 21000, lnurl, recipient: nadia.pk, invoice: 'lnbc210n1fakeinvoice', nostrPubkey: provider.pk };
  const receipt = (by = provider, bolt11 = zap.invoice, json = request.json): ReceiptClaim => {
    const e: NostrEvent = by.sign({ ...makeZapReceipt({ zapRequest: json, bolt11, paidAt: new Date((now + 5) * 1000) }), pubkey: by.pk });
    const d = parseEvent(e).data;
    if (d.family !== 'social' || d.type !== 'receipt') throw new Error('not a receipt');
    return d;
  };

  it('is PAID only from the endpoint’s provider, for this request and this invoice', () => {
    expect(paidBy(receipt(), zap)).toBe(true);
    expect(paidBy(receipt(stranger), zap)).toBe(false);
    expect(paidBy(receipt(provider, 'lnbc1otherinvoice'), zap)).toBe(false);
    const other = signed(lnurl, stranger);
    expect(paidBy(receipt(provider, zap.invoice, other.json), zap)).toBe(false);
    expect(paidBy(receipt(), { ...zap, lnurl: lnurlOf('https://elsewhere.example/') })).toBe(false);
  });
});
