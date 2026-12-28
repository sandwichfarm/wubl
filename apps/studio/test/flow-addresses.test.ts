import './nostr/no-network.ts';
import { beforeEach, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, nip19 } from 'nostr-tools';
import * as host from '@wubl/host';
import fixtures from '../../../rust/verification/tests/flow-publications.json';
import historical from '../../../rust/verification/tests/publications.json';
import { mountProcessor, pinOf, processorSource } from '../src/audio/module-source.ts';
import { eventPin, keepSignedCopies, SignedDevices } from '../src/audio/signed-devices.ts';
import * as modules from '../src/modules.ts';
import { MAX_MODULE_BYTES, packSong, unpackSong } from '../src/song-file.ts';
import { attach, channel, playable, rig } from './simulated-studio.ts';

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('indexedDB', undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

function publication(index: number) {
  const { event, bytes } = fixtures[index]!;
  const address = nip19.neventEncode({ id: event.id });
  const hash = event.tags.find(tag => tag[0] === 'x')![1]!;
  const copy = { title: 'Tone', event, blobs: new Map([[hash, new Uint8Array(bytes!)]]) };
  const pin: host.ArtifactPin = { hash, eventId: event.id, protocol: 'flow', projection: index ? 'iframe' : 'wasm' };
  const key = address + '#' + pin.eventId;
  const ref = { id: 'one', kind: address, pin, params: {} };
  return { address, key, copy, pin, ref };
}

it.each([0, 1])('loads a pinned signed projection (%i) from a saved song with no relay or application grant', async index => {
  const { address, key, copy, pin, ref } = publication(index);
  const resolve = vi.spyOn(host, 'resolveDevice');
  const file = packSong(playable(ref), { addresses: new Map([[key, copy]]) }, 'signed');
  const { project, addresses } = unpackSong(file.bytes);
  await keepSignedCopies(project, addresses);
  const { studio } = rig(project);
  const { session } = await attach(studio, ref);
  expect(session.info.pin).toEqual(pin);
  const [, bytes, options] = vi.mocked(studio.host.mount).mock.calls[0]!;
  expect(options?.applicationPin).toBeUndefined();
  expect(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes).toEqual(copy.blobs.get(pin.hash));
  expect((await studio.addressCopy(address, pin))?.blobs).toEqual(copy.blobs);
  const from = (a: string) => studio.resolveAddress(a, pin);
  const source = await processorSource(address, from, pin);
  expect(pinOf(source)).toEqual(pin);
  expect(source).not.toHaveProperty('event');
  await expect(processorSource(address, from, null)).rejects.toThrow(/no pin/);
  await expect(studio.resolveAddress(address, { ...pin, hash: '0'.repeat(64) })).rejects.toThrow(/pin/);
  expect(resolve).not.toHaveBeenCalled();
});

it('keeps new FLOW versions apart from the historic Napplet at a shared mutable coordinate', async () => {
  const { copy, pin } = publication(1);
  const key = generateSecretKey();
  const legacy = finalizeEvent({ ...copy.event, tags: copy.event.tags.slice(1) }, key);
  const next = finalizeEvent({ ...copy.event, created_at: legacy.created_at + 1 }, key);
  const address = nip19.naddrEncode({ kind: 35129, pubkey: next.pubkey, identifier: 'tone' });
  const old = { ...pin, protocol: 'napplet' as const, eventId: legacy.id };
  const current = { ...pin, eventId: next.id };
  const versions = [{ event: legacy, pin: old }, { event: next, pin: current }];
  for (const { event, pin } of versions) {
    const project = playable({ id: 'keys', kind: address, params: {}, pin });
    await keepSignedCopies(project, new Map([[address + '#' + event.id, { ...copy, event: { ...event } }]]));
  }
  const devices = new SignedDevices();
  expect((await modules.loadAddressCopy(address))?.event.id).toBe(legacy.id);
  expect((await devices.resolve('nostr:' + address, old)).protocol).toBe('napplet');
  expect((await devices.resolve(address, current)).protocol).toBe('flow');
  expect((await devices.copy(address, old))?.event.id).toBe(legacy.id);
  await expect(devices.resolve(address, { ...old, eventId: next.id })).rejects.toThrow(/saved pin/);
  expect(() => eventPin({ hash: current.hash, protocol: 'flow', projection: 'iframe' })).toThrow(/event ID/);
});

it('never saves invalid or unpinned FLOW events and never replaces an explicit policy refusal with cached bytes', async () => {
  const { address, key, pin, copy, ref } = publication(1);
  const damaged = { ...copy, event: { ...copy.event, content: 'substituted' } };
  const save = vi.spyOn(modules, 'saveAddressCopy');
  await expect(keepSignedCopies(playable(ref), new Map([[key, damaged]]))).rejects.toThrow();
  const legacy = playable({ ...ref, pin: undefined });
  await expect(keepSignedCopies(legacy, new Map([[address, copy]]))).rejects.toThrow(/needs a pin/);
  await expect(keepSignedCopies(legacy, new Map([[address, damaged]]))).rejects.toThrow();
  const fetch = vi.spyOn(host, 'resolveDevice').mockRejectedValue(new Error('policy refusal'));
  const read = vi.spyOn(modules, 'loadAddressCopy').mockResolvedValue(null);
  const devices = new SignedDevices();
  await expect(devices.resolve(address)).rejects.toThrow(/policy refusal/);
  expect(read).not.toHaveBeenCalled();
  fetch.mockRejectedValueOnce(new host.DeviceUnavailableError('offline'));
  await expect(devices.resolve(address, pin)).rejects.toThrow(/offline/);
  expect(read).toHaveBeenCalledExactlyOnceWith(address, pin.eventId);
  expect(save).not.toHaveBeenCalled();
});

it('saves only bounded, verified online copies and gives callers isolated offline bytes', async () => {
  const { address, pin, copy } = publication(0);
  const verified = await host.verifyDevice(address, copy, pin);
  const fetch = vi.spyOn(host, 'resolveDevice').mockResolvedValue(verified);
  const devices = new SignedDevices();
  const a = devices.resolve(address);
  expect(devices.resolve('nostr:' + address)).toBe(a);
  expect(await a).toMatchObject(pin);
  const offline = new SignedDevices();
  const clone = await offline.copy(address, pin);
  clone!.blobs.get(pin.hash)!.fill(1);
  expect((await offline.copy(address, pin))!.blobs).toEqual(copy.blobs);
  expect(fetch).toHaveBeenCalledOnce();
  const excess = new Map(verified.blobs);
  excess.set('1'.repeat(64), new Uint8Array(MAX_MODULE_BYTES + 1));
  fetch.mockResolvedValueOnce({ ...verified, blobs: excess });
  const large = new SignedDevices();
  await large.resolve(address);
  expect(await large.copy(address)).toBeNull();
});

it('keeps publication proof off the editor and restores it only for the exact verified object on playback', async () => {
  const { event, files, expected } = historical.find(x => x.files.length > 1)!;
  const address = nip19.neventEncode({ id: event.id });
  const blobs = new Map(files.map(file => [file.sha256, new Uint8Array(file.bytes)]));
  const publication = await host.verifyDevice(address, { event, blobs });
  const pin = pinOf(publication);
  const source = await processorSource(address, async () => publication, pin);
  expect(source).toStrictEqual({ ...expected, address });
  expect(source).not.toHaveProperty('legacyProof');
  const { studio } = rig();
  const mount = vi.spyOn(studio.host, 'mount').mockResolvedValue(channel('verified').handle);
  for (const candidate of [source, publication, structuredClone(source)]) {
    await mountProcessor(studio.host, 'verified', candidate, 48000, {});
  }
  const options = mount.mock.calls.map(([, , opt]) => opt!);
  for (const option of options) {
    expect(option).toMatchObject({ eventId: event.id, hash: pin.hash, protocol: 'napplet', dTag: expected.dTag });
    expect(option.applicationPin).toBeUndefined();
  }
  expect(publication.legacyProof).toBeDefined();
  expect(options[0]!.legacyProof).toBe(publication.legacyProof);
  expect(options[1]!.legacyProof).toBe(publication.legacyProof);
  expect(options[2]!.legacyProof).toBeUndefined();
});
