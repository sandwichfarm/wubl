import { afterEach, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, nip19 } from 'nostr-tools';
import { DeviceUnavailableError, isNappletAddress, resolveDevice, verifyDevice } from '../src/resolve.ts';
import { installWasmWorker } from './verification-worker-fixture.ts';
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

it('can still verify a kept copy when all four native helpers are waiting for network bytes', async () => {
  answer([event]);
  const workers = await installWasmWorker();
  const native: MessagePort[] = [];
  let busy = 0;
  vi.stubGlobal('window', {
    location: { origin: 'https://studio.invalid' }, wublVerification: true,
    postMessage(_: object, _target: string, [port]: [MessagePort]) {
      native.push(port);
      // The desktop queue cannot dispatch a fifth port before a release.
      // Fail immediately on overbooking instead of hanging the test.
      if (busy === 4) return port.close();
      busy++;
      port.onmessage = () => {
        port.onmessage = () => { busy--; port.postMessage(expected); port.close(); };
        port.postMessage({ get: expected.hash, servers: ['https://blobs.invalid'] });
      };
    },
  });
  let release!: () => void;
  const unblock = new Promise<void>(resolve => { release = resolve; });
  const fetch = vi.fn(async () => ({
    ok: true, arrayBuffer: async () => { await unblock; return bytes.buffer; },
  }));
  vi.stubGlobal('fetch', fetch);
  const active = Promise.all(Array.from({ length: 4 }, () => resolveDevice(address, { relays })));
  try {
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    expect(workers).toHaveLength(0);
    const blobs = new Map([[expected.hash, bytes]]);
    await expect(verifyDevice(address, { event, blobs })).resolves.toMatchObject(expected);
    await expect(verifyDevice(address, { event: { ...event, content: 'changed' }, blobs })).rejects.toThrow(/signature/);
    await expect(verifyDevice(address, { event, blobs: new Map([[expected.hash, new Uint8Array()]]) })).rejects.toThrow(/hash/);
    expect(native).toHaveLength(4);
    expect(workers).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(4);
  } finally {
    release();
    await active;
  }
  await expect(verifyDevice(address, { event, blobs: new Map([[expected.hash, bytes]]) })).resolves.toMatchObject(expected);
  expect(native).toHaveLength(5);
});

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

it('queries a root without a d selector and restores the exact signed revision by id', async () => {
  const author = generateSecretKey();
  const version = (created_at: number) => finalizeEvent({
    kind: 15129, created_at, content: 'Root tone', tags: [['x', expected.hash], ['server', 'https://blobs.invalid'], ['T', 'flow']],
  }, author);
  const old = version(1), current = version(2);
  const raw = nip19.naddrEncode({ kind: 15129, identifier: '', pubkey: current.pubkey });
  const requests = answer([old, current]);
  vi.stubGlobal('fetch', async () => new Response(bytes));
  expect((await resolveDevice(raw, { relays })).eventId).toBe(current.id);
  const pin = { eventId: old.id, hash: expected.hash, projection: 'iframe', protocol: 'flow' } as const;
  await expect(resolveDevice(raw, { relays, pin: { ...pin, eventId: 'malformed' } })).rejects.toThrow(/invalid saved pin/);
  expect((await resolveDevice(raw, { relays, pin })).eventId).toBe(old.id);
  expect(requests).toEqual([
    { kinds: [15129], authors: [old.pubkey], limit: 1 }, { ids: [old.id], limit: 1 },
  ]);
  const snapshot = finalizeEvent({ ...old, kind: 5129 }, author);
  const unsafe = nip19.naddrEncode({ kind: 5129, pubkey: old.pubkey, identifier: '' });
  await expect(verifyDevice(unsafe, { event: snapshot, blobs: new Map() })).rejects.toThrow(/immutable/);
});

it('rejects invalid coordinates and contradictory event pins before contacting suggested relays', async () => {
  const requests = answer([event]);
  const coordinate = (kind: number, identifier: string) => nip19.naddrEncode({ kind, identifier, pubkey: event.pubkey, relays });
  for (const invalid of [coordinate(35129, ''), coordinate(15129, 'named'), coordinate(42, '')]) {
    await expect(resolveDevice(invalid, { relays })).rejects.toThrow(/coordinate/);
  }
  await expect(resolveDevice(coordinate(1063, ''), { relays })).rejects.toThrow(/immutable/);
  const immutable = nip19.neventEncode({ id: event.id, relays });
  const pin = { eventId: '0'.repeat(64), hash: expected.hash, projection: 'iframe', protocol: 'napplet' } as const;
  await expect(resolveDevice(immutable, { pin, relays })).rejects.toThrow(/saved pin/);
  expect(requests).toEqual([]);
});

it('keeps transport failures distinct from a signed policy refusal at the same coordinate', async () => {
  const author = generateSecretKey();
  const version = (created_at: number, protocol: string) => finalizeEvent({
    kind: event.kind, tags: [...event.tags, ['T', protocol]], created_at, content: 'Revision',
  }, author);
  const supported = version(1, 'flow'), unsupported = version(2, 'FLOW');
  const raw = nip19.naddrEncode({ kind: event.kind, identifier: expected.dTag, pubkey: supported.pubkey });
  const fetch = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  answer([supported, unsupported]);
  const refused = resolveDevice(raw, { relays });
  await expect(refused).rejects.toThrow(/unsupported Web protocol/);
  await expect(refused).rejects.not.toBeInstanceOf(DeviceUnavailableError);
  expect(fetch).not.toHaveBeenCalled();
  answer([supported]);
  await expect(resolveDevice(raw, { relays })).rejects.toBeInstanceOf(DeviceUnavailableError);
  expect(fetch).toHaveBeenCalledOnce();
});
