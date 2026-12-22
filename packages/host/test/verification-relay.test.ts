import { afterEach, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, nip19 } from 'nostr-tools';
import { isNappletAddress, resolveDevice } from '../src/resolve.ts';
import vectors from '../../../rust/verification/tests/publications.json';

const { event, files, expected } = vectors[0]!;
const relays = ['wss://relay.invalid'];
const address = nip19.naddrEncode({ kind: event.kind, identifier: expected.dTag, pubkey: event.pubkey, relays });
const bytes = new Uint8Array(files[0]!.bytes);

function answer(events: unknown[]) {
  const requests: object[] = [];
  class Relay {
    onopen!: () => void;
    onerror!: () => void;
    onclose!: () => void;
    onmessage!: (message: { data: string }) => void;
    constructor(readonly url: string) {
      if (url === 'invalid') throw Error('bad URL');
      queueMicrotask(() => url.includes('offline') ? this.onerror() : this.onopen());
    }
    send(wire: string) {
      const [, sub, filter] = JSON.parse(wire);
      requests.push(filter);
      this.onmessage({ data: '{' });
      this.onmessage({ data: 'null' });
      this.onmessage({ data: '["EOSE","another lookup"]' });
      for (const candidate of events) this.onmessage({ data: JSON.stringify(['EVENT', sub, candidate]) });
      this.onmessage({ data: JSON.stringify(['EOSE', sub]) });
    }
    close() { queueMicrotask(() => this.onclose()); }
  }
  vi.stubGlobal('WebSocket', Relay);
  return requests;
}

afterEach(() => vi.unstubAllGlobals());

it('selects only a valid named candidate, deduplicates relays and loads from signed server hints', async () => {
  const forged = { ...event, created_at: event.created_at + 1 };
  const requests = answer([null, forged, vectors[1]!.event, event, forged]);
  const fetch = vi.fn(async () => new Response(bytes));
  vi.stubGlobal('fetch', fetch);
  expect(isNappletAddress(' nostr:' + address)).toBe(true);
  const loaded = await resolveDevice(address, { relays: ['invalid', ...relays, 'wss://offline.invalid'] });
  expect(loaded).toMatchObject({ ...expected, event, address });
  expect(requests).toEqual([{ kinds: [event.kind], authors: [event.pubkey], '#d': ['named'], limit: 1 }]);
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://blobs.invalid/' + expected.hash,
    { credentials: 'omit', referrerPolicy: 'no-referrer' });
});

it('refuses invalid addresses and signatures before any blob request', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  answer([{ ...event, content: 'changed' }]);
  await expect(resolveDevice(nip19.npubEncode(event.pubkey))).rejects.toThrow(/not an address/);
  await expect(resolveDevice(address, { relays })).rejects.toThrow(/not found/);
  const raw = nip19.neventEncode({ id: event.id });
  await expect(resolveDevice(raw, { relays: ['invalid'] })).rejects.toThrow(/not found/);
  expect(fetch).not.toHaveBeenCalled();
});

it('tries signed servers in order, preserves error details and rejects the first corrupt response', async () => {
  const signed = finalizeEvent({
    kind: 5129, created_at: event.created_at, content: event.content,
    tags: [['x', expected.hash], ['server', 'https://a.invalid'], ['server', 'https://b.invalid']],
  }, generateSecretKey());
  const requests = answer([signed]);
  const raw = nip19.neventEncode({ id: signed.id, author: signed.pubkey });
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockRejectedValueOnce(Error('disconnected'))
    .mockResolvedValueOnce(new Response('corrupt'));
  vi.stubGlobal('fetch', fetch);
  await expect(resolveDevice(raw, { relays })).rejects.toThrow(/404.*disconnected/);
  await expect(resolveDevice(raw, { relays })).rejects.toThrow(/hash/);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(requests[0]).toEqual({ ids: [signed.id], limit: 1 });
  const snapshot = vectors[1]!.event;
  answer([snapshot]);
  await expect(resolveDevice(nip19.neventEncode({ id: snapshot.id }), { relays })).rejects.toThrow(/no servers/);
});

it('uses the newest authentic revision across default relays without signed relay hints', async () => {
  const author = generateSecretKey();
  const version = (created_at: number) => finalizeEvent({
    kind: event.kind, tags: event.tags, created_at, content: 'revision ' + created_at,
  }, author);
  const old = version(1), current = version(2);
  const raw = nip19.naddrEncode({ kind: event.kind, identifier: expected.dTag, pubkey: current.pubkey });
  const requests = answer([old, current, old]);
  vi.stubGlobal('fetch', async () => new Response(bytes));
  expect((await resolveDevice(raw)).event.id).toBe(current.id);
  expect(requests.length).toBeGreaterThan(1);
});
