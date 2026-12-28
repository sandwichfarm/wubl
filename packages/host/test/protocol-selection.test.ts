import { afterEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, nip19 } from 'nostr-tools';
import fixtures from '../../../rust/verification/tests/flow-publications.json';
import { DeviceUnavailableError, verifyDevice, type ArtifactPin } from '../src/resolve.ts';
import { verifyInWasm } from '../src/verification-wasm.ts';
import { fetchArtifact } from '../src/artifact-fetch.ts';
import { checkVerdict } from '../src/protocol-selection.ts';
import { verdict } from '../src/artifact-verdict.ts';

const raw = fixtures[0]!;
const web = fixtures[1]!;
const address = (id: string) => nip19.neventEncode({ id });
const binary = new Uint8Array(raw.bytes!);
const hash = raw.event.tags.find(t => t[0] === 'x')![1]!;
const copy = { event: raw.event, blobs: new Map([[hash, binary]]) };
const pin: ArtifactPin = { hash, eventId: raw.event.id, protocol: 'flow', projection: 'wasm' };
const signedUrl = 'https://files.invalid/module.wasm';

afterEach(() => vi.unstubAllGlobals());

describe('the native and browser verifiers consume the same signed fixtures', () => {
  for (const { name, event, bytes, error } of fixtures) {
    it(name, async () => {
      const read = vi.fn(async () => new Uint8Array(bytes!));
      const result = verifyInWasm(JSON.stringify(event), read);
      if (!bytes || error) await expect(result).rejects.toThrow(error);
      else {
        const accepted = await result;
        expect(accepted).toMatchObject({ eventId: event.id, protocol: 'flow', version: 1 });
        if (event.kind === 1063) {
          expect(read).toHaveBeenCalledWith(hash, [signedUrl]);
          expect(accepted).toMatchObject(pin);
          expect(accepted).not.toHaveProperty('html');
        } else {
          expect(accepted.projection).toBe('iframe');
          expect([...new TextEncoder().encode(accepted.html)]).toEqual(bytes);
        }
      }
      expect(read).toHaveBeenCalledTimes(bytes ? 1 : 0);
    });
  }
});

it('carries signed original Wasm bytes across offline verification without aliasing the kept copy', async () => {
  const result = await verifyDevice(address(raw.event.id), copy, pin);
  expect(result).toMatchObject(pin);
  expect(result.projection).toBe('wasm');
  if (result.projection === 'wasm') {
    expect(result.wasm).toEqual(binary);
    expect(result.wasm).not.toBe(binary);
    result.wasm.fill(1);
    expect(result.blobs.get(hash)).toEqual(binary);
  }
  const mutable = nip19.naddrEncode({ kind: 1063, pubkey: raw.event.pubkey, identifier: 'tone' });
  await expect(verifyDevice(mutable, copy)).rejects.toThrow(/immutable/);
  for (const changed of [{ eventId: hash }, { hash: raw.event.id }, { projection: 'iframe' }, { protocol: 'napplet' }] as const) {
    await expect(verifyDevice(address(raw.event.id), copy, { ...pin, ...changed })).rejects.toThrow(/saved pin/);
  }
});

it('keeps the protocol separate from topics and HTML even at the same address with identical bytes', async () => {
  const secret = generateSecretKey();
  const tags = web.event.tags.slice(1);
  const sign = (extra: string[][]) => finalizeEvent({ ...web.event, tags: [...tags, ...extra] }, secret);
  const legacy = sign([['t', 'flow']]);
  const explicit = sign([['T', 'napplet']]);
  const flow = sign([['T', 'flow']]);
  const named = nip19.naddrEncode({ kind: 35129, pubkey: flow.pubkey, identifier: 'tone' });
  const sha = tags.find(t => t[0] === 'x')![1]!;
  const blobs = new Map([[sha, new Uint8Array(web.bytes!)]]);
  const resolved = await verifyDevice(named, { event: flow, blobs });
  expect(resolved).toMatchObject({ protocol: 'flow', projection: 'iframe', eventId: flow.id, hash: sha });
  await expect(verifyDevice(named, { event: flow, blobs }, resolved)).resolves.toMatchObject({ hash: sha });
  for (const event of [legacy, explicit]) {
    const original = await verifyDevice(named, { event, blobs });
    expect(original.protocol).toBe('napplet');
    await expect(verifyDevice(named, { event: flow, blobs }, original)).rejects.toThrow(/saved pin/);
    await expect(verifyDevice(named, { event, blobs }, resolved)).rejects.toThrow(/saved pin/);
  }
});

it('refuses ambiguous or inconsistent helper responses including an unsupported version', async () => {
  const binaryVerdict = { ...pin, version: 1, title: 'Tone', dTag: '' };
  for (const changed of [{ protocol: 'napplet' }, { html: 'a' }, { dTag: 'name' }, { version: 2 }]) {
    expect(() => verdict({ ...binaryVerdict, ...changed })).toThrow(/invalid/);
  }
  expect(() => checkVerdict(raw.event, verdict({ ...binaryVerdict, eventId: hash }))).toThrow(/different/);
  vi.stubGlobal('window', {
    location: { origin: 'https://studio.invalid' }, wublVerification: true,
    postMessage(_: object, _target: string, [port]: [MessagePort]) {
      port.onmessage = () => { port.postMessage(binaryVerdict); port.close(); };
    },
  });
  await expect(verifyDevice(address(raw.event.id), copy)).rejects.toThrow(/missing/);
});

it('loads the exact Wasm URL and the Web Blossom path with bounded bodies', async () => {
  const get = vi.fn(async () => new Response(binary));
  vi.stubGlobal('fetch', get);
  await expect(fetchArtifact(hash, [signedUrl], 'wasm')).resolves.toEqual(binary);
  expect(get).toHaveBeenCalledWith(signedUrl, expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  await expect(fetchArtifact(hash, ['https://blobs.invalid///'], 'iframe')).resolves.toEqual(binary);
  expect(get).toHaveBeenCalledWith('https://blobs.invalid/' + hash, expect.anything());
  await expect(fetchArtifact(hash, ['http://blobs.invalid'], 'iframe')).rejects.toThrow(/HTTPS/);
  await expect(fetchArtifact(hash, ['https://blobs.invalid/?q=yes'], 'iframe')).rejects.toThrow(/server/);
  get.mockResolvedValueOnce(new Response(null));
  get.mockResolvedValueOnce(new Response(new Uint8Array(1024 * 1024 + 1)));
  for (let i = 0; i < 2; i++) await expect(fetchArtifact(hash, [signedUrl], 'iframe')).rejects.toThrow(/oversized/);
  get.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(fetchArtifact(hash, [signedUrl], 'wasm')).rejects.toBeInstanceOf(DeviceUnavailableError);
});

it('rejects stale identity or altered HTML from a helper even with matching event id and digest', async () => {
  const digest = web.event.tags.find(t => t[0] === 'x')![1]!;
  const metadata = { eventId: web.event.id, protocol: 'flow', version: 1, projection: 'iframe',
    hash: digest, dTag: 'tone', html: '<title>other</title>', title: 'Tone' };
  expect(() => checkVerdict(web.event, verdict({ ...metadata, dTag: 'other' }))).toThrow(/different/);
  vi.stubGlobal('window', {
    location: { origin: 'https://studio.invalid' }, wublVerification: true,
    postMessage(_: object, _target: string, [port]: [MessagePort]) {
      port.onmessage = () => {
        port.onmessage = () => { port.postMessage(metadata); port.close(); };
        port.postMessage({ get: digest, servers: [] });
      };
    },
  });
  const blobs = new Map([[digest, new Uint8Array(web.bytes!)]]);
  await expect(verifyDevice(address(web.event.id), { event: web.event, blobs })).rejects.toThrow(/signed HTML/);
});

it('applies the same byte budgets to saved FLOW artifacts before copying them into a verifier', async () => {
  for (const [fixture, megabytes] of [[web, 1], [raw, 4]] as const) {
    const { event } = fixture;
    const digest = event.tags.find(t => t[0] === 'x')![1]!;
    const blobs = new Map([[digest, new Uint8Array(megabytes * 1024 * 1024 + 1)]]);
    await expect(verifyDevice(address(event.id), { event, blobs })).rejects.toThrow(/oversized/);
  }
  await expect(verifyDevice(address(raw.event.id), { ...copy, event: { ...raw.event, content: 'other' } },
    { ...pin, hash: raw.event.id })).rejects.toThrow(/signature/);
});
