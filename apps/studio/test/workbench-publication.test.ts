import './nostr/no-network.ts';
import { verifyDevice } from '@wubl/host';
import { nip19 } from 'nostr-tools';
import { expect, it, vi } from 'vitest';
import publications from '../../../rust/verification/tests/publications.json';
import { pinOf } from '../src/audio/module-source.ts';
import { BUNDLED_DEVICES } from '../src/generated/devices.ts';
import { loadLocalModule } from '../src/modules.ts';
import { song } from './agent-session.ts';

vi.mock('../src/modules.ts', async original => ({
  ...await original<typeof import('../src/modules.ts')>(),
  loadLocalModule: vi.fn(),
}));

it('gives Workbench the verified name and source without leaking the archive or transport data', async () => {
  const store = song();
  for (const { event, files, expected } of publications) {
    const address = nip19.neventEncode({ id: event.id });
    const blobs = new Map(files.map(file => [file.sha256, new Uint8Array(file.bytes)]));
    const resolve = vi.fn((kind: string) => verifyDevice(kind, { event, blobs }));
    store.studio.resolveAddress = resolve;
    expect(await store.moduleBytes(address)).toStrictEqual({ address, ...expected });
    expect(resolve).toHaveBeenCalledWith(address);
    blobs.clear();
    expect(await store.moduleBytes(address)).toBeNull();
  }
});

it('keeps bundled and local source independent of the address resolver', async () => {
  const store = song();
  const resolve = vi.fn();
  store.studio.resolveAddress = resolve;
  const { id, title, html, hash } = BUNDLED_DEVICES[0]!;
  expect(await store.moduleBytes(id)).toStrictEqual({ address: id, title, html, hash, protocol: 'flow', projection: 'iframe' });
  const local = 'sha256:' + hash;
  vi.mocked(loadLocalModule).mockResolvedValueOnce({ html, title, at: 1 }).mockResolvedValueOnce(null);
  expect(await store.moduleBytes(local)).toStrictEqual({ address: local, title, html, hash, protocol: 'napplet', projection: 'iframe' });
  expect(await store.moduleBytes(local)).toBeNull();
  expect(await store.moduleBytes('unknown')).toBeNull();
  expect(resolve).not.toHaveBeenCalled();
});

it('uses the exact signed library version for module lookup while preserving instance and legacy selections', async () => {
  const store = song();
  const { event, files, expected } = publications[0]!;
  const address = nip19.naddrEncode({ kind: event.kind, pubkey: event.pubkey, identifier: expected.dTag });
  const blobs = new Map(files.map(file => [file.sha256, new Uint8Array(file.bytes)]));
  const signed = await verifyDevice(address, { event, blobs });
  const pin = pinOf(signed);
  store.loaded = [{ address, title: signed.title, role: 'instrument', pin }];
  const resolve = vi.fn<typeof store.studio.resolveAddress>().mockResolvedValue(signed);
  store.studio.resolveAddress = resolve;
  expect(await store.moduleBytes(address)).toStrictEqual({ address, ...expected });
  expect(resolve).toHaveBeenCalledExactlyOnceWith(address, pin);
  await store.moduleBytes('nostr:' + address, undefined);
  expect(resolve).toHaveBeenLastCalledWith('nostr:' + address, pin);

  const older = { ...pin, eventId: '4'.repeat(64) };
  expect(await store.moduleBytes(address, older)).toBeNull();
  expect(resolve).toHaveBeenLastCalledWith(address, older);
  expect(await store.moduleBytes(address, null)).toStrictEqual({ address, ...expected });
  expect(resolve).toHaveBeenLastCalledWith(address);
  expect(resolve).toHaveBeenCalledTimes(4);
});
