import './no-network.ts';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { decrypt, encrypt } from 'nostr-tools/nip49';
import { openKey, sealKey, unlockAccount } from '../../src/nostr/key-seal.ts';

// Exercise both endpoints of the worker protocol. The crypto boundary sees
// only sentinel values, and no browser worker, key material or vault is used.
vi.mock('nostr-tools/nip49', () => ({ encrypt: vi.fn(), decrypt: vi.fn() }));

type Request = { key: Uint8Array | string; password: string };
type Reply = { ok: Uint8Array | string } | { error: string };
const endpoint = {
  onmessage: null as null | ((event: MessageEvent<Request>) => void),
  postMessage: vi.fn<(reply: Reply) => void>(),
};
const terminated = vi.fn();
let loadFailed = false;
class LocalWorker {
  onmessage!: (event: MessageEvent<Reply>) => void;
  onerror!: () => void;
  terminate = terminated;
  postMessage(data: Request) {
    if (loadFailed) return this.onerror();
    endpoint.postMessage.mockImplementationOnce(reply => this.onmessage(new MessageEvent('message', { data: reply })));
    endpoint.onmessage!(new MessageEvent('message', { data }));
  }
}
vi.mock('../../src/nostr/key-seal.worker.ts?worker', () => ({ default: LocalWorker }));

const marker = Uint8Array.of(7);
const sealedMarker = 'ncryptsec1fixture';
beforeAll(async () => {
  vi.stubGlobal('Worker', LocalWorker);
  vi.stubGlobal('self', endpoint);
  await import('../../src/nostr/key-seal.worker.ts');
});
beforeEach(() => {
  vi.clearAllMocks();
  loadFailed = false;
  vi.mocked(encrypt).mockReturnValue(sealedMarker);
  vi.mocked(decrypt).mockReturnValue(marker);
});
afterAll(() => vi.unstubAllGlobals());

it('routes bytes to sealing and strings to opening with one short-lived worker per request', async () => {
  const sealed = await sealKey(marker, 'fixture');
  expect(sealed).toBe(sealedMarker);
  expect(await openKey(sealed, 'fixture')).toEqual(marker);
  expect(encrypt).toHaveBeenCalledWith(marker, 'fixture');
  expect(decrypt).toHaveBeenCalledWith(sealedMarker, 'fixture');
  expect(terminated).toHaveBeenCalledTimes(2);
});

it('does not retry a rejected passphrase on the main thread or wake a locked account early', async () => {
  const resolve = vi.fn();
  const signer = { key: null, ncryptsec: sealedMarker, unlockPromise: { resolve } };
  const account = { signer, unlock: vi.fn() };
  vi.mocked(decrypt).mockImplementationOnce(() => { throw Error('rejected'); });
  await expect(unlockAccount(account, 'invalid')).rejects.toThrow('rejected');
  expect(signer.key).toBeNull();
  expect(resolve).not.toHaveBeenCalled();
  expect(decrypt).toHaveBeenCalledTimes(1);
  expect(terminated).toHaveBeenCalledTimes(1);
  await unlockAccount(account, 'fixture');
  expect(signer.key).toEqual(marker);
  expect(signer.unlockPromise).toBeUndefined();
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(account.unlock).not.toHaveBeenCalled();
});

it('distinguishes a reported operation failure from a worker load failure', async () => {
  vi.mocked(encrypt).mockImplementationOnce(() => { throw 'unavailable'; });
  await expect(sealKey(marker, 'fixture')).rejects.toThrow('unavailable');
  expect(encrypt).toHaveBeenCalledTimes(1);
  expect(endpoint.postMessage).toHaveBeenCalledWith({ error: 'unavailable' });
  loadFailed = true;
  expect(await sealKey(marker, 'fixture')).toBe(sealedMarker);
  vi.mocked(decrypt).mockImplementationOnce(() => { throw Error('bad envelope'); });
  await expect(openKey('invalid', 'fixture')).rejects.toThrow('bad envelope');
  expect(endpoint.postMessage).toHaveBeenCalledTimes(1);
  expect(terminated).toHaveBeenCalledTimes(3);
});
