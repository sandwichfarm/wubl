import { beforeAll, describe, expect, it, vi } from 'vitest';
import { describeRows } from '@sigport/core';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { nsecEncode } from 'nostr-tools/nip19';
import { encrypt } from 'nostr-tools/nip49';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  KEY_ADAPTER, KeystoreAccount, adapterIds, adaptersFor, createSession, hasStoredSession, keyMode, moveToVault, readSecret, type KeyStore,
} from '../src/nostr/signin.ts';
import { Vault, type SystemKeystore, type VaultFile } from '../src/agent/vault.ts';
import { vaultKeys } from '../src/secrets.ts';

// These tests never reach the network: any socket or request fails the test.
beforeAll(() => {
  vi.stubGlobal('WebSocket', class { constructor(url: string) { throw new Error(`network: ${url}`); } });
  vi.stubGlobal('fetch', (url: unknown) => { throw new Error(`network: ${String(url)}`); });
});

// Small Argon2 parameters keep the tests fast; the studio uses 64 MiB, 3 passes.
const FAST = { m: 256, t: 1, p: 1 };

/** The studio's vault and its nostr key store. `keystore: true` is a desktop with a system keystore (nothing to type). */
async function fakeKeys(keystore = true) {
  let file: VaultFile | null = null;
  let kept: string | null = null;
  const system: SystemKeystore = { available: async () => true, save: async k => { kept = k; return true; }, open: async () => kept, remove: async () => { kept = null; return true; } };
  const files = memoryStorage();
  const vault = new Vault({ read: () => file, write: f => { file = f; } }, FAST);
  await vault.start(keystore ? system : null);
  const keys: KeyStore = vaultKeys(vault, files);
  /** The app starts again: memory is gone, storage and the keystore are not. */
  const restart = async () => {
    const v = new Vault({ read: () => file, write: f => { file = f; } }, FAST);
    await v.start(keystore ? system : null);
    return { vault: v, keys: vaultKeys(v, files) };
  };
  return { keys, vault, files, restart };
}

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
  };
}

const template = () => ({ kind: 1, content: 'hi', tags: [], created_at: 1_800_000_000 });

describe('sign-in adapters', () => {
  it('web offers extension, passkey, remote, key and read-only', () => {
    expect(adapterIds(false)).toEqual(['extension', 'passkey', 'remote', 'key', 'readonly']);
  });
  it('desktop hides passkeys, extensions and wallets', () => {
    const ids = adapterIds(true);
    expect(ids).toEqual(['remote', 'key', 'readonly']);
    expect(ids).not.toContain('passkey');
    expect(ids).not.toContain('extension');
  });
  it('builds the adapters for each runtime', async () => {
    expect((await adaptersFor({ desktop: false })).map(a => a.id)).toEqual(['extension', 'passkey', 'remote', 'key', 'readonly']);
    expect((await adaptersFor({ desktop: true, ...(await fakeKeys()) })).map(a => a.id)).toEqual(['remote', 'key', 'readonly']);
  });
});

describe('local key', () => {
  it('desktop keeps it in the vault; the browser keeps an ncryptsec', () => {
    expect(keyMode(true, true)).toBe('vault');
    expect(keyMode(true, false)).toBe('ncryptsec');
    expect(keyMode(false, true)).toBe('ncryptsec');
    expect(keyMode(false, false)).toBe('ncryptsec');
  });
  const keyAdapter = async (desktop: boolean, k?: Awaited<ReturnType<typeof fakeKeys>>) =>
    (await adaptersFor({ desktop, ...(k ?? {}) })).find(a => a.id === KEY_ADAPTER)!;
  const viewOf = (a: Awaited<ReturnType<typeof keyAdapter>>) => (typeof a.view === 'function' ? a.view({ name: 'wubl' }) : a.view!);
  it('desktop with a keystore asks for no new passphrase', async () => {
    const a = await keyAdapter(true, await fakeKeys(true));
    expect(a.accountTypes).toEqual(['wubl-keystore', 'ncryptsec']);
    expect(a.note).toMatch(/system keystore/);
    expect(viewOf(a).fields!.map(f => f.name)).toEqual(['key', 'password']);
    expect(viewOf(a).lede).toMatch(/keystore/);
  });
  it('desktop without a keystore asks for the one keys passphrase: new, then to unlock, then not at all', async () => {
    const k = await fakeKeys(false);
    const a = await keyAdapter(true, k);
    expect(a.label).toBe('Key on this computer');
    expect(a.note).toMatch(/with your other keys/);
    expect(viewOf(a).fields!.map(f => f.name)).toEqual(['key', 'password', 'confirm']);
    await k.vault.setup('long enough');
    expect(viewOf(a).fields!.map(f => f.name)).toEqual(['key', 'password']);
    expect(viewOf(a).fields![1]!.label).toMatch(/only for an ncryptsec/);
    k.vault.lock();
    expect(viewOf(a).fields![1]!.label).toMatch(/keys passphrase/);
    expect(viewOf(a).actions![0]!.needs).toEqual(['password']);
  });
  it('desktop without the vault, and the browser, keep an ncryptsec', async () => {
    expect((await keyAdapter(true)).accountTypes).toEqual(['ncryptsec']);
    expect((await keyAdapter(true)).label).toBe('Key on this computer');
    expect((await keyAdapter(false)).label).toBe('Key on this device');
  });
});

describe('readSecret', () => {
  const sk = generateSecretKey();
  it('reads nsec, hex and ncryptsec, and generates on empty', () => {
    expect(readSecret(nsecEncode(sk))).toEqual(sk);
    expect(readSecret(bytesToHex(sk))).toEqual(sk);
    expect(readSecret(encrypt(sk, 'correct horse', 16), 'correct horse')).toEqual(sk);
    expect(readSecret('').length).toBe(32);
  });
  it('rejects junk and an ncryptsec without passphrase', () => {
    expect(() => readSecret('npub1xyz')).toThrow();
    expect(() => readSecret(encrypt(sk, 'pw', 16))).toThrow(/passphrase/);
  });
});

describe('keystore account', () => {
  it('serialises only the pubkey and reopens the secret through the vault', async () => {
    const { keys, files } = await fakeKeys();
    const sk = generateSecretKey(), pk = getPublicKey(sk);
    await keys.save(pk, bytesToHex(sk));
    const json = new KeystoreAccount(pk, sk, keys).toJSON();
    expect(JSON.stringify(json)).not.toContain(bytesToHex(sk));
    expect(json).toMatchObject({ type: 'wubl-keystore', pubkey: pk, signer: {} });
    KeystoreAccount.keys = keys;
    const restored = KeystoreAccount.fromJSON(json);
    expect(restored.unlocked).toBe(true);
    const signed = await restored.signEvent(template());
    expect(signed.pubkey).toBe(pk);
    expect(verifyEvent(signed)).toBe(true);
    files.m.clear();
    await expect(KeystoreAccount.fromJSON(json).signEvent(template())).rejects.toThrow(/no longer/);
  });
  it('refuses a stored key that belongs to someone else', async () => {
    const { keys } = await fakeKeys();
    const pk = getPublicKey(generateSecretKey());
    await keys.save(pk, bytesToHex(generateSecretKey()));
    await expect(new KeystoreAccount(pk, undefined, keys).signEvent(template())).rejects.toThrow(/does not match/);
  });
  it('desktop sign-in stores the account by pubkey and restores it after a restart, with nothing to type', async () => {
    const k = await fakeKeys();
    const storage = memoryStorage();
    const sk = generateSecretKey(), pk = getPublicKey(sk);
    const s = await createSession({ desktop: true, keys: k.keys, vault: k.vault, storage });
    await s.choose(KEY_ADAPTER);
    await s.run('save', { key: nsecEncode(sk) });
    expect(s.getState().active?.pubkey).toBe(pk);
    expect(await k.keys.open(pk)).toBe(bytesToHex(sk));
    expect([...storage.m.values(), ...k.files.m.values()].join()).not.toContain(bytesToHex(sk));
    expect(hasStoredSession(storage)).toBe(true);
    s.destroy();
    const again = await createSession({ desktop: true, ...(await k.restart()), storage });
    expect(again.getState().active?.pubkey).toBe(pk);
    expect(verifyEvent(await again.getState().active!.signEvent(template()))).toBe(true);
    again.destroy();
  });
  it('desktop without a keystore: one passphrase sets the vault up, and the key comes back locked until it is given', async () => {
    const k = await fakeKeys(false);
    const storage = memoryStorage();
    const s = await createSession({ desktop: true, keys: k.keys, vault: k.vault, storage });
    await s.choose(KEY_ADAPTER);
    await expect(s.run('save', { key: '', password: 'short', confirm: 'short' })).resolves.toBeUndefined();
    expect(s.getState().error).toBeTruthy();
    expect(k.vault.state).toBe('off');
    await s.run('save', { key: '', password: 'long enough', confirm: 'long enough' });
    const pk = s.getState().active!.pubkey;
    expect(k.vault.state).toBe('unlocked');
    expect([...storage.m.values()].join()).not.toContain('ncryptsec1');
    s.destroy();
    const r = await k.restart();
    const again = await createSession({ desktop: true, ...r, storage });
    const active = again.getState().active as unknown as { pubkey: string; unlocked: boolean; unlock(p: string): Promise<void>; signEvent(t: ReturnType<typeof template>): Promise<{ pubkey: string }> };
    expect(active.pubkey).toBe(pk);
    expect(active.unlocked).toBe(false);
    await expect(active.signEvent(template())).rejects.toThrow(/Unlock your keys/);
    await expect(active.unlock('wrong passphrase')).rejects.toThrow();
    // Unlocking the vault anywhere (the agent panel, say) unlocks the key: it is the same vault.
    await r.vault.unlock('long enough');
    expect(active.unlocked).toBe(true);
    expect((await active.signEvent(template())).pubkey).toBe(pk);
    again.destroy();
  });
  it('an ncryptsec the desktop app kept before moves into the vault when it is unlocked', async () => {
    const storage = memoryStorage();
    const old = await createSession({ desktop: true, storage });
    await old.choose(KEY_ADAPTER);
    await old.run('save', { key: '', password: 'long enough', confirm: 'long enough' });
    const pk = old.getState().active!.pubkey;
    expect([...storage.m.values()].join()).toContain('ncryptsec1');
    old.destroy();
    const k = await fakeKeys(true);
    const s = await createSession({ desktop: true, keys: k.keys, vault: k.vault, storage });
    const active = s.getState().active as unknown as { pubkey: string; unlocked: boolean; unlock(p: string): Promise<void> };
    expect(active.pubkey).toBe(pk);
    expect(active.unlocked).toBe(false);
    expect(await moveToVault(s, active, 'long enough', k.keys, k.vault)).toBe(false);
    await active.unlock('long enough');
    expect(await moveToVault(s, active, 'long enough', k.keys, k.vault)).toBe(true);
    expect((s.getState().active!.constructor as unknown as { type: string }).type).toBe('wubl-keystore');
    expect(s.getState().active!.pubkey).toBe(pk);
    expect([...storage.m.values()].join()).not.toContain('ncryptsec1');
    s.destroy();
    const again = await createSession({ desktop: true, ...(await k.restart()), storage });
    expect(again.getState().active?.pubkey).toBe(pk);
    expect(verifyEvent(await again.getState().active!.signEvent(template()))).toBe(true);
    again.destroy();
  });
  it('web passphrase sign-in keeps only an ncryptsec', async () => {
    const storage = memoryStorage();
    const sk = generateSecretKey();
    const s = await createSession({ desktop: false, storage });
    await s.choose(KEY_ADAPTER);
    await s.run('save', { key: nsecEncode(sk), password: 'long enough', confirm: 'long enough' });
    expect(s.getState().active?.pubkey).toBe(getPublicKey(sk));
    const stored = [...storage.m.values()].join();
    expect(stored).toContain('ncryptsec1');
    expect(stored).not.toContain(bytesToHex(sk));
    s.destroy();
  });
  it('a web passphrase key comes back locked after a reload and signs once unlocked', async () => {
    const storage = memoryStorage();
    const s = await createSession({ desktop: false, storage });
    await s.choose(KEY_ADAPTER);
    await s.run('save', { key: '', password: 'long enough', confirm: 'long enough' });
    const pk = s.getState().active!.pubkey;
    s.destroy();
    const again = await createSession({ desktop: false, storage });
    const active = again.getState().active as unknown as { pubkey: string; unlocked: boolean; unlock(p: string): Promise<void>; signEvent(t: ReturnType<typeof template>): Promise<{ pubkey: string }> };
    expect(active.pubkey).toBe(pk);
    expect(active.unlocked).toBe(false);
    await expect(active.unlock('wrong passphrase')).rejects.toThrow();
    await active.unlock('long enough');
    const signed = await active.signEvent(template());
    expect(signed.pubkey).toBe(pk);
    again.destroy();
  });
});

describe('ranking', () => {
  it('desktop ranks the phone signer first, then the key, then read-only', async () => {
    const s = await createSession({ desktop: true, keys: fakeKeys().keys, storage: memoryStorage() });
    await s.detect();
    const { shown, others } = describeRows(s, s.getState());
    const ids = [...shown, ...others].map(r => r.id);
    expect(ids).toEqual(['remote', 'key', 'readonly']);
    expect(shown[0]).toMatchObject({ id: 'remote', emphasis: 'top' });
    s.destroy();
  });
  it('web never offers fewer ways in than the five', async () => {
    const s = await createSession({ desktop: false, storage: memoryStorage() });
    await s.detect();
    const { shown, others } = describeRows(s, s.getState());
    expect([...shown, ...others].map(r => r.id).sort()).toEqual(['extension', 'key', 'passkey', 'readonly', 'remote']);
    s.destroy();
  });
});
