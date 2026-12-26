import './nostr/no-network.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, nip19 } from 'nostr-tools';
import { checkProject, emptyProject, type DeviceRef, type Project } from '@wubl/engine';
import * as host from '@wubl/host';
import { library, openSongFile, setAddressCopies, songFile } from '../src/library.ts';
import { Store } from '../src/state.svelte.ts';
import { addressRefs, packSong, unpackSong, withRefusedCopies } from '../src/song-file.ts';
import { keepSignedCopies } from '../src/audio/signed-devices.ts';
import { hexOf } from '../src/module-bytes.ts';
import * as modules from '../src/modules.ts';
import { attach, channel, playable } from './simulated-studio.ts';

vi.mock('../src/persist.ts', async original => {
  const { memoryKV } = await import('../src/projects.ts');
  return { ...await original<typeof import('../src/persist.ts')>(), idbKV: memoryKV() };
});

beforeEach(() => {
  vi.useFakeTimers();
  const identity = (value: unknown) => value;
  vi.stubGlobal('$state', Object.assign(identity, { raw: identity }));
  vi.stubGlobal('$derived', { by: vi.fn() });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout: vi.fn(), wublAudio: { send: vi.fn() } }));
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('Worker', undefined);
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(async () => {
  setAddressCopies(async () => null);
  for (const project of await library.list()) await library.remove(project.id);
});

function publication() {
  const key = generateSecretKey();
  const bytes = new TextEncoder().encode('<!doctype html><title>Tone</title>');
  const hash = hexOf(bytes);
  const tags = [['d', 'tone'], ['title', 'Tone'], ['x', hash], ['server', 'https://files.invalid']];
  const sign = (content = 'Tone', sk = key) => finalizeEvent({ kind: 35129, created_at: 1700000000, tags, content }, sk);
  const event = sign();
  const address = nip19.naddrEncode({ kind: event.kind, pubkey: event.pubkey, identifier: 'tone' });
  const ref = { id: 'key', kind: address, params: {} };
  const copy = { title: 'Tone', event: structuredClone({ ...event }), blobs: new Map([[hash, bytes]]) };
  const archive = (e = copy.event) => packSong(playable(ref), { addresses: new Map([[address, { ...copy, event: e }]]) }, 'Song');
  return { address, ref, copy, sign, archive, hash };
}

function openStore(project = emptyProject('Before')) {
  const frames = Object.assign({} as HTMLElement, { querySelector: () => null });
  return new Store(project, frames);
}

it.each([
  ['signature', /signature/i],
  ['author', /not the one this address names/],
  ['description', /description/],
] as const)('opens the song with a stopped slot for a refused legacy %s', async (failure, message) => {
  const { address, ref, copy, sign, archive } = publication();
  const bad = failure === 'author' ? sign('Tone', generateSecretKey())
    : failure === 'description' ? sign('\ufeff') : { ...copy.event, sig: '0'.repeat(128) };
  const store = openStore();
  const mount = vi.spyOn(store.studio.host, 'mount');
  const save = vi.spyOn(modules, 'saveAddressCopy');
  const read = vi.spyOn(modules, 'loadAddressCopy');
  const verify = vi.spyOn(host, 'verifyDevice');
  const fetch = vi.spyOn(host, 'resolveDevice');
  const opened = await openSongFile(store, archive(bad).bytes);
  expect(opened).toMatchObject({ name: 'Channel', modules: 0, skipped: 1 });
  const error = store.studio.deviceInfo(ref.id);
  expect(error).toMatchObject({ kind: address, status: 'stopped', hello: null, error: expect.stringMatching(/refused/) });
  expect(error?.error).toMatch(message);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(read).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(mount).not.toHaveBeenCalled();
  const clone = await library.load((await library.duplicate(opened.project.id)).id);
  expect(clone?.tracks[0]?.instrument).toEqual(store.project.tracks[0]?.instrument);
  const exportCopy = vi.fn(async () => copy);
  setAddressCopies(exportCopy);
  const file = await songFile(clone!);
  expect(exportCopy).not.toHaveBeenCalled();
  expect(file.modules).toBe(0);
  expect(new TextDecoder().decode(file.bytes)).not.toContain(bad.sig);
  expect(unpackSong(file.bytes).project.tracks[0]?.instrument).toEqual(store.project.tracks[0]?.instrument);
});

it('retires an earlier session for the same ID, preserves undo and redo, and recovers on a corrected archive', async () => {
  const { ref, copy, archive, address } = publication();
  const store = openStore(playable(ref));
  await modules.saveAddressCopy(address, copy);
  const read = vi.spyOn(modules, 'loadAddressCopy');
  const save = vi.spyOn(modules, 'saveAddressCopy');
  const fetch = vi.spyOn(host, 'resolveDevice').mockRejectedValue(new host.DeviceUnavailableError('offline'));
  const { close } = await attach(store.studio, ref);
  const mount = vi.mocked(store.studio.host.mount).mockImplementation(async id => channel(id).handle);
  await openSongFile(store, archive({ ...copy.event, sig: '0'.repeat(128) }).bytes);
  await vi.advanceTimersByTimeAsync(610);
  expect(close).toHaveBeenCalledOnce();
  expect(store.studio.deviceInfo(ref.id)?.status).toBe('stopped');
  expect(read).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledOnce();
  expect(mount).toHaveBeenCalledOnce();
  store.undo();
  await vi.advanceTimersByTimeAsync(610);
  expect(store.studio.devices.has(ref.id)).toBe(true);
  store.redo();
  await vi.advanceTimersByTimeAsync(610);
  expect(store.studio.devices.has(ref.id)).toBe(false);
  expect(store.studio.deviceInfo(ref.id)?.status).toBe('stopped');
  const repaired = await openSongFile(store, archive().bytes);
  await vi.advanceTimersByTimeAsync(610);
  expect(repaired).toMatchObject({ modules: 1, skipped: 0 });
  expect(store.studio.devices.has(ref.id)).toBe(true);
  expect(save).toHaveBeenCalledOnce();
  expect(mount).toHaveBeenCalledTimes(3);
});

it('only records confirmed legacy failures, leaving pins, selectors and other kinds strict', async () => {
  const { address, ref, copy, hash } = publication();
  const save = vi.spyOn(modules, 'saveAddressCopy');
  const verify = vi.spyOn(host, 'verifyDevice').mockRejectedValueOnce(new Error('interrupted'));
  const keep = (event: Record<string, unknown>) => keepSignedCopies(playable(ref), new Map([[address, { ...copy, event }]]));
  expect((await keep(copy.event)).size).toBe(0);
  expect(verify).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledOnce();
  for (const patch of [{ kind: 1063 }, { tags: null }, { tags: [['T', 'draft']] }, { tags: [['T', 'napplet'], ['T', 'napplet']] }]) {
    await expect(keep({ ...copy.event, ...patch })).rejects.toThrow();
  }
  const pin = { eventId: copy.event.id, protocol: 'napplet' as const, projection: 'iframe' as const, hash };
  const bad = { ...copy, event: { ...copy.event, sig: '0'.repeat(128) } };
  await expect(keepSignedCopies(playable({ ...ref, pin }), new Map([[address + '#' + pin.eventId, bad]]))).rejects.toThrow(/signature/i);
  expect(save).toHaveBeenCalledOnce();
});

it('isolates refusals to unpinned references, including saved variants, without changing original data', () => {
  const { address, ref, copy, hash } = publication();
  const pin = { eventId: copy.event.id, protocol: 'napplet' as const, projection: 'iframe' as const, hash };
  const pinned: DeviceRef = { ...ref, id: 'second', pin };
  const variant = { id: 'alternate', name: 'Alternate', at: 1, by: 'you' as const, project: playable(ref) };
  const original: Project = { ...playable(ref, [pinned]), context: { variants: [variant] } };
  const guarded = withRefusedCopies(original, new Map([[address, 'signature']]));
  expect(original.tracks[0]?.instrument).not.toHaveProperty('refusedCopy');
  expect(guarded.context?.variants?.[0]?.project?.tracks[0]?.instrument?.refusedCopy?.address).toBe(address);
  expect(addressRefs(guarded)).toEqual([{ key: address + '#' + pin.eventId, address, pin }]);
  for (const refusedCopy of [null, { address }, { address, reason: 'e'.repeat(513) }]) {
    expect(checkProject({ ...original, masterEffects: [{ ...ref, refusedCopy }] })).toBe('bad module refusal');
  }
});

it('cancels a pending resolution when a refusal replaces the same slot and address', async () => {
  const { address, ref, archive, copy } = publication();
  const store = openStore(playable(ref));
  const pending = Promise.withResolvers<host.ResolvedDevice>();
  const fetch = vi.spyOn(host, 'resolveDevice').mockReturnValueOnce(pending.promise);
  const mount = vi.spyOn(store.studio.host, 'mount');
  const loading = store.studio.syncDevices();
  await vi.advanceTimersByTimeAsync(0);
  expect(fetch).toHaveBeenCalledOnce();
  await openSongFile(store, archive({ ...copy.event, sig: '0'.repeat(128) }).bytes);
  pending.resolve(await host.verifyDevice(address, copy));
  await vi.advanceTimersByTimeAsync(610);
  await loading;
  expect(mount).not.toHaveBeenCalled();
  expect(store.studio.deviceInfo(ref.id)).toMatchObject({ status: 'stopped', error: expect.stringMatching(/refused/) });
});

it('allows an explicit verified replacement without borrowing a cached address or changing its signed event', async () => {
  const { address, ref, copy, hash } = publication();
  const pin = { eventId: copy.event.id, protocol: 'napplet' as const, projection: 'iframe' as const, hash };
  const replaced = { ...ref, refusedCopy: { address, reason: 'older refusal' }, pin };
  const store = openStore(playable(replaced));
  const original = structuredClone(copy);
  await modules.saveAddressCopy(address, copy);
  const read = vi.spyOn(modules, 'loadAddressCopy');
  const fetch = vi.spyOn(host, 'resolveDevice');
  const { session } = await attach(store.studio, replaced);
  expect(read).toHaveBeenCalledExactlyOnceWith(address, pin.eventId);
  expect(fetch).not.toHaveBeenCalled();
  expect(session.info.pin).toEqual(pin);
  expect(copy).toEqual(original);
});
