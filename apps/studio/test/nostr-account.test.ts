import { describe, expect, it } from 'vitest';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { nsecEncode } from 'nostr-tools/nip19';
import { encrypt } from 'nostr-tools/nip49';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  KEY_ADAPTER, KeystoreAccount, adapterIds, adaptersFor, createSession, hasStoredSession, keyMode, readSecret, type KeyStore,
} from '../src/nostr/signin.ts';

function fakeKeys(available: boolean | Error = true) {
  const files = new Map<string, string>();
  const keys: KeyStore = {
    available: async () => { if (available instanceof Error) throw available; return available; },
    save: async (pk, hex) => { files.set(pk, hex); return true; },
    open: async pk => files.get(pk) ?? null,
    remove: async pk => files.delete(pk),
  };
  return { keys, files };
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
    expect((await adaptersFor({ desktop: true, keys: fakeKeys().keys })).map(a => a.id)).toEqual(['remote', 'key', 'readonly']);
  });
});

describe('local key fallback', () => {
  it('uses the keystore only on desktop with a real keystore', () => {
    expect(keyMode(true, true)).toBe('keystore');
    expect(keyMode(true, false)).toBe('passphrase');
    expect(keyMode(false, true)).toBe('passphrase');
    expect(keyMode(false, false)).toBe('passphrase');
  });
  const keyAdapter = async (desktop: boolean, keys?: KeyStore) =>
    (await adaptersFor({ desktop, keys })).find(a => a.id === KEY_ADAPTER)!;
  it('desktop with a keystore asks for no new passphrase', async () => {
    const a = await keyAdapter(true, fakeKeys(true).keys);
    expect(a.accountTypes).toEqual(['wubl-keystore']);
    const view = typeof a.view === 'function' ? a.view({ name: 'wubl' }) : a.view!;
    expect(view.fields!.map(f => f.name)).not.toContain('confirm');
  });
  it('falls back to a passphrase when the keystore is unavailable, missing or fails', async () => {
    for (const keys of [fakeKeys(false).keys, undefined, fakeKeys(new Error('ipc')).keys]) {
      const a = await keyAdapter(true, keys);
      expect(a.accountTypes).toEqual(['ncryptsec']);
      expect(a.label).toBe('Key on this computer');
    }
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
  it('serialises only the pubkey and reopens the secret through the keystore', async () => {
    const { keys, files } = fakeKeys();
    const sk = generateSecretKey(), pk = getPublicKey(sk);
    await keys.save(pk, bytesToHex(sk));
    const json = new KeystoreAccount(pk, sk, keys).toJSON();
    expect(JSON.stringify(json)).not.toContain(bytesToHex(sk));
    expect(json).toMatchObject({ type: 'wubl-keystore', pubkey: pk, signer: {} });
    KeystoreAccount.keys = keys;
    const restored = KeystoreAccount.fromJSON(json);
    const signed = await restored.signEvent(template());
    expect(signed.pubkey).toBe(pk);
    expect(verifyEvent(signed)).toBe(true);
    files.clear();
    await expect(KeystoreAccount.fromJSON(json).signEvent(template())).rejects.toThrow(/no longer/);
  });
  it('refuses a stored key that belongs to someone else', async () => {
    const { keys } = fakeKeys();
    const pk = getPublicKey(generateSecretKey());
    await keys.save(pk, bytesToHex(generateSecretKey()));
    await expect(new KeystoreAccount(pk, undefined, keys).signEvent(template())).rejects.toThrow(/does not match/);
  });
  it('desktop sign-in stores the account by pubkey and restores it after a reload', async () => {
    const { keys, files } = fakeKeys();
    const storage = memoryStorage();
    const sk = generateSecretKey(), pk = getPublicKey(sk);
    const s = await createSession({ desktop: true, keys, storage });
    await s.choose(KEY_ADAPTER);
    await s.run('save', { key: nsecEncode(sk) });
    expect(s.getState().active?.pubkey).toBe(pk);
    expect(files.get(pk)).toBe(bytesToHex(sk));
    expect([...storage.m.values()].join()).not.toContain(bytesToHex(sk));
    expect(hasStoredSession(storage)).toBe(true);
    s.destroy();
    const again = await createSession({ desktop: true, keys, storage });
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
});
