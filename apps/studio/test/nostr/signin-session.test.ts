import './no-network.ts';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { probeRelay, type RelayProbe } from '@sigport/core';
import { Vault } from '../../src/agent/vault.ts';
import { vaultKeys } from '../../src/secrets.ts';
import { createSession, KeystoreAccount, moveToVault, NAMESPACE, PAIRING_RELAYS } from '../../src/nostr/signin.ts';

vi.mock('@sigport/core', async original => ({
  ...await original<typeof import('@sigport/core')>(), probeRelay: vi.fn<RelayProbe>().mockResolvedValue(17),
}));

const owner = 'a'.repeat(64), peer = 'b'.repeat(64);
const storage = (saved: string | null) => ({
  getItem: (key: string) => key === NAMESPACE + ':pairing-relays:v1:remote' ? saved : null,
  setItem: vi.fn(), removeItem: vi.fn(),
});

async function session(saved: string | null = null) {
  const account = await createSession({ desktop: true, storage: storage(saved) });
  onTestFinished(() => account.destroy());
  return account;
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('phone pairing with an in-memory relay probe', () => {
  it('uses the saved relay list for one race and checks unrelated addresses independently', async () => {
    const relays = ['wss://one.test', 'wss://two.test'];
    const account = await session(JSON.stringify(relays));
    expect(await account.checkRelay(relays[0]!)).toEqual({ ok: true, ms: 17 });
    expect(vi.mocked(probeRelay).mock.calls.map(([url]) => url)).toEqual(relays);
    await account.checkRelay(relays[1]!);
    expect(probeRelay).toHaveBeenCalledTimes(2);
    expect(await account.checkRelay('wss://separate.test')).toEqual({ ok: true, ms: 17 });
    expect(probeRelay).toHaveBeenLastCalledWith('wss://separate.test', expect.any(Number), expect.any(AbortSignal));
  });

  it.each(['{', '[]', '["wss://one.test",42]'])('ignores a malformed stored list (%s)', async saved => {
    const account = await session(saved);
    expect(await account.checkRelay(PAIRING_RELAYS[0]!)).toEqual({ ok: true, ms: 17 });
    expect(vi.mocked(probeRelay).mock.calls.map(([url]) => url)).toEqual(PAIRING_RELAYS);
  });

  it('recovers from an unreadable local pairing override in an end-to-end build', async () => {
    vi.stubEnv('MODE', 'e2e');
    const getItem = vi.fn(() => 'broken');
    vi.stubGlobal('localStorage', { getItem });
    const account = await session();
    expect(getItem).toHaveBeenCalledWith('wubl:e2e:pairing-relays');
    expect(account.pairingRelays('remote')).toEqual(PAIRING_RELAYS);
  });
});

describe('locked desktop account', () => {
  function locked() {
    const store = storage(null);
    const vault = new Vault({ read: () => ({ v: 2, keystore: true }), write: vi.fn() });
    return { vault, keys: vaultKeys(vault, store), store };
  }

  it('can identify an account without opening a locked vault and rejects both messaging protocols', async () => {
    const { keys, store } = locked();
    const open = vi.spyOn(keys, 'open');
    const account = new KeystoreAccount(owner, undefined, keys);
    expect(await account.getPublicKey()).toBe(owner);
    for (const protocol of [account.nip04!, account.nip44!]) {
      await expect(protocol.encrypt(peer, 'message')).rejects.toThrow(/unlock/i);
      await expect(protocol.decrypt(peer, 'envelope')).rejects.toThrow(/unlock/i);
    }
    expect(open).not.toHaveBeenCalled();
    expect(store.setItem).not.toHaveBeenCalled();
  });

  it('leaves the existing account and its storage alone when an old record cannot migrate', async () => {
    const { vault, keys, store } = locked();
    const account = await session();
    const unlock = vi.spyOn(vault, 'unlock').mockRejectedValueOnce(Error('unavailable')).mockResolvedValueOnce();
    const replace = vi.spyOn(account, 'signInWith');
    const remove = vi.spyOn(account.manager, 'removeAccount');
    const old = { pubkey: owner, constructor: { type: 'ncryptsec' }, signer: { key: Uint8Array.of(1) } };
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await moveToVault(account, old, 'fixture', keys, vault)).toBe(false);
    }
    expect(unlock).toHaveBeenCalledTimes(2);
    expect(replace).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(store.setItem).not.toHaveBeenCalled();
  });
});
