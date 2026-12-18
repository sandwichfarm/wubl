import { describe, expect, it } from 'vitest';
import { b64, Vault, VaultError, type PasskeyAuthenticator, type PassphraseVaultFile, type SystemKeystore, type VaultFile, type VaultStorage } from '../src/agent/vault.ts';
import { dropNostrKeys, nostrKeyCount, vaultKeys } from '../src/secrets.ts';
import { blank, dropSealed, keyFor, migrate, sealAll, statusOf, type ConnectionsFile } from '../src/agent/connections.ts';

// Small Argon2 parameters keep the tests fast; the studio uses 64 MiB, 3 passes.
const FAST = { m: 256, t: 1, p: 1 };
const mem = (): VaultStorage & { f: VaultFile | null } => { const s = { f: null as VaultFile | null, read: () => s.f, write: (f: VaultFile | null) => { s.f = f; } }; return s; };

/** A stand-in authenticator: a fixed secret per passkey, PRF = HMAC-like hash of salt with it. */
function fakePasskey(): PasskeyAuthenticator & { made: number } {
  const secrets = new Map<string, Uint8Array>();
  const prf = async (id: string, salt: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...secrets.get(id)!, ...salt])));
  const auth = {
    made: 0,
    async create(salt: Uint8Array) { const id = `pk${++auth.made}`; secrets.set(id, crypto.getRandomValues(new Uint8Array(32))); return { id, prf: auth.made % 2 ? await prf(id, salt) : null }; },
    async get(allowed: readonly { id: string; salt: Uint8Array }[]) { const a = allowed.find((x) => secrets.has(x.id))!; return { id: a.id, prf: await prf(a.id, a.salt) }; },
  };
  return auth;
}

describe('key vault', () => {
  it('seals and opens a key; stored data never holds the passphrase, the vault key or the plaintext', async () => {
    const s = mem();
    const v = new Vault(s, FAST);
    expect(v.state).toBe('off');
    await v.setup('correct horse battery');
    expect(v.state).toBe('unlocked');
    const sealed = await v.seal('c1', 'sk-ant-SECRET-1234');
    expect(await v.open('c1', sealed)).toBe('sk-ant-SECRET-1234');
    const stored = JSON.stringify(s.f) + JSON.stringify(sealed);
    expect(stored).not.toContain('SECRET');
    expect(stored).not.toContain('correct horse');
    expect(s.f!.kdf).toEqual(FAST);
  });

  it('a key sealed for one connection cannot be opened as another (bound by id)', async () => {
    const v = new Vault(mem(), FAST);
    await v.setup('correct horse battery');
    const sealed = await v.seal('c1', 'k');
    await expect(v.open('c2', sealed)).rejects.toThrow(VaultError);
  });

  it('locks, refuses while locked, unlocks with the passphrase and rejects a wrong one', async () => {
    const s = mem();
    const v = new Vault(s, FAST);
    await v.setup('correct horse battery');
    const sealed = await v.seal('c1', 'key-1');
    v.lock();
    expect(v.state).toBe('locked');
    await expect(v.open('c1', sealed)).rejects.toThrow(/locked/);
    await expect(v.unlock('wrong passphrase')).rejects.toThrow(/wrong passphrase/);
    // A new session: a fresh Vault over the same stored file starts locked.
    const again = new Vault(s, FAST);
    expect(again.state).toBe('locked');
    await again.unlock('correct horse battery');
    expect(await again.open('c1', sealed)).toBe('key-1');
  });

  it('changes the passphrase without re-sealing keys', async () => {
    const s = mem();
    const v = new Vault(s, FAST);
    await v.setup('first passphrase');
    const sealed = await v.seal('c1', 'key-1');
    await expect(v.changePassphrase('nope nope', 'second passphrase')).rejects.toThrow(/wrong/);
    await v.changePassphrase('first passphrase', 'second passphrase');
    v.lock();
    await expect(v.unlock('first passphrase')).rejects.toThrow();
    await v.unlock('second passphrase');
    expect(await v.open('c1', sealed)).toBe('key-1');
  });

  it('unlocks with a passkey through its PRF output, made at setup or added later', async () => {
    const s = mem();
    const pk = fakePasskey();
    const v = new Vault(s, FAST);
    await v.setup('correct horse battery', { passkey: pk });
    const sealed = await v.seal('c1', 'key-1');
    await v.addPasskey('correct horse battery', pk); // this one gives its PRF only on get()
    expect(v.passkeys).toBe(2);
    v.lock();
    await v.unlockWithPasskey(pk);
    expect(await v.open('c1', sealed)).toBe('key-1');
    // Another authenticator's passkey cannot.
    v.lock();
    const other = fakePasskey();
    await expect(v.unlockWithPasskey({ create: other.create, get: async (a) => ({ id: a[0]!.id, prf: new Uint8Array(32) }) })).rejects.toThrow(/could not unlock/);
  });

  it('reset forgets the vault; the keys it sealed are gone for good', async () => {
    const s = mem();
    const v = new Vault(s, FAST);
    await v.setup('correct horse battery');
    v.reset();
    expect(v.state).toBe('off');
    expect(s.f).toBeNull();
  });

  it('uses only AES-GCM with 256-bit keys and 96-bit nonces', async () => {
    const s = mem();
    const v = new Vault(s, FAST);
    await v.setup('correct horse battery');
    const sealed = await v.seal('c1', 'x');
    expect(atob(sealed.iv).length).toBe(12);
    // 1 byte of plaintext + a 16-byte tag.
    expect(atob(sealed.ct).length).toBe(17);
    expect(atob(s.f!.wrapped.ct).length).toBe(32 + 16);
    expect(b64(new Uint8Array([1, 2]))).toBe('AQI=');
  });
});

describe('connections', () => {
  it('moves single-key settings from before into connections', () => {
    const f = migrate({ provider: 'openrouter', keys: { anthropic: 'sk-ant-1', openrouter: 'sk-or-2', gemini: '' }, models: { openrouter: 'openrouter/auto' }, effort: 'high', baseURL: 'https://gw.example/v1' })!;
    expect(f.list.map((c) => [c.provider, c.name, c.baseURL, c.effort])).toEqual([
      ['anthropic', 'claude', '', 'high'],
      ['openrouter', 'openrouter', 'https://gw.example/v1', 'high'],
    ]);
    expect(f.def).toBe(f.list[1]!.id);
    expect(f.list[0]!.secret).toEqual({ plain: 'sk-ant-1' });
    // The oldest form: one Anthropic key and model.
    const old = migrate({ apiKey: 'sk-ant-0', model: 'claude-opus-5-5' })!;
    expect(old.list).toHaveLength(1);
    expect(old.list[0]!.model).toBe('claude-opus-5-5');
    // A keyless local server in use is kept too.
    expect(migrate({ provider: 'ollama', models: { ollama: 'qwen3' } })!.list[0]!.provider).toBe('ollama');
    expect(migrate({})).toBeNull();
  });

  it('says whether each connection can be used', () => {
    const c = blank('anthropic');
    expect(statusOf(c, 'off')).toBe('nokey');
    expect(statusOf({ ...c, secret: { plain: 'k' } }, 'off')).toBe('ready');
    expect(statusOf({ ...c, secret: { sealed: { iv: '', ct: '' } } }, 'locked')).toBe('locked');
    expect(statusOf(blank('ollama'), 'locked')).toBe('local');
    expect(statusOf(blank('custom'), 'off')).toBe('setup');
    expect(statusOf({ ...blank('custom'), baseURL: 'https://llm.example/v1', model: 'm' }, 'off')).toBe('ready');
  });

  it('seals every plain key when the vault is turned on, and drops sealed ones on reset', async () => {
    const v = new Vault(mem(), FAST);
    await v.setup('correct horse battery');
    const a = { ...blank('anthropic'), secret: { plain: 'sk-ant-1' } };
    const o = blank('ollama');
    const sealed = await sealAll({ list: [a, o], def: a.id } satisfies ConnectionsFile, v);
    expect(JSON.stringify(sealed)).not.toContain('sk-ant-1');
    expect(await keyFor(sealed.list[0]!, v)).toBe('sk-ant-1');
    expect(await keyFor(sealed.list[1]!, v)).toBe('');
    const dropped = dropSealed(sealed);
    expect(dropped.list[0]!.secret).toBeUndefined();
    expect(dropped.list).toHaveLength(2);
  });
});

/** A stand-in system keystore: one kept key, as the desktop app's keystore.cjs keeps it. */
function fakeSystem(o: { available?: boolean | Error; forgets?: boolean } = {}) {
  const sys = {
    kept: null as string | null,
    saves: 0,
    available: async () => { if (o.available instanceof Error) throw o.available; return o.available ?? true; },
    save: async (k: string) => { sys.saves++; if (!o.forgets) sys.kept = k; return true; },
    open: async () => sys.kept,
    remove: async () => { sys.kept = null; return true; },
  } satisfies SystemKeystore & { kept: string | null; saves: number };
  return sys;
}
const memStorage = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };

describe('system keystore', () => {
  it('a new vault opens without a passphrase, and again after a restart', async () => {
    const s = mem(), sys = fakeSystem();
    const v = new Vault(s, FAST);
    expect(v.state).toBe('off');
    await v.start(sys);
    expect(v.state).toBe('unlocked');
    expect(v.mode).toBe('keystore');
    expect(s.f).toEqual({ v: 2, keystore: true });
    const sealed = await v.seal('c1', 'sk-ant-SECRET-1234');
    expect(JSON.stringify(s.f) + JSON.stringify(sealed)).not.toContain(sys.kept!);
    const again = new Vault(s, FAST);
    expect(again.state).toBe('locked');
    await again.start(sys);
    expect(again.state).toBe('unlocked');
    expect(await again.open('c1', sealed)).toBe('sk-ant-SECRET-1234');
    expect(sys.saves).toBe(1);
  });

  it('a passphrase vault moves into the keystore at its next unlock; what it sealed still opens', async () => {
    const s = mem();
    const before = new Vault(s, FAST);
    await before.setup('correct horse battery');
    const sealed = await before.seal('c1', 'sk-old');
    const sys = fakeSystem();
    const v = new Vault(s, FAST);
    await v.start(sys);
    expect(v.state).toBe('locked');
    expect(v.mode).toBe('passphrase');
    expect(v.moving).toBe(true);
    await expect(v.unlock('wrong passphrase')).rejects.toThrow(/wrong passphrase/);
    expect(sys.kept).toBeNull();
    expect((s.f as PassphraseVaultFile).wrapped).toBeTruthy();
    await v.unlock('correct horse battery');
    expect(v.mode).toBe('keystore');
    expect(v.moved).toBe(true);
    expect(v.moving).toBe(false);
    expect(s.f).toEqual({ v: 2, keystore: true });
    expect(await v.open('c1', sealed)).toBe('sk-old');
    const restarted = new Vault(s, FAST);
    await restarted.start(sys);
    expect(restarted.state).toBe('unlocked');
    expect(await restarted.open('c1', sealed)).toBe('sk-old');
  });

  it('a passkey unlock moves it too', async () => {
    const s = mem(), auth = fakePasskey();
    await new Vault(s, FAST).setup('correct horse battery', { passkey: auth });
    const v = new Vault(s, FAST);
    await v.start(fakeSystem());
    await v.unlockWithPasskey(auth);
    expect(v.mode).toBe('keystore');
    expect(v.passkeys).toBe(0);
  });

  it('a keystore that does not keep the key leaves the passphrase vault as it was', async () => {
    const s = mem();
    await new Vault(s, FAST).setup('correct horse battery');
    const v = new Vault(s, FAST);
    await v.start(fakeSystem({ forgets: true }));
    await v.unlock('correct horse battery');
    expect(v.state).toBe('unlocked');
    expect(v.mode).toBe('passphrase');
    expect(v.moved).toBe(false);
    expect((s.f as PassphraseVaultFile).wrapped).toBeTruthy();
    // A new vault is not made on a keystore that cannot be trusted either.
    const fresh = new Vault(mem(), FAST);
    await fresh.start(fakeSystem({ forgets: true }));
    expect(fresh.state).toBe('off');
    expect(fresh.mode).toBe('passphrase');
  });

  it('without a usable keystore nothing changes: the passphrase vault, as in the browser', async () => {
    for (const sys of [null, fakeSystem({ available: false }), fakeSystem({ available: new Error('ipc') })]) {
      const s = mem(), v = new Vault(s, FAST);
      await v.start(sys);
      expect(v.state).toBe('off');
      expect(v.mode).toBe('passphrase');
      await v.setup('correct horse battery');
      expect(v.moving).toBe(false);
      expect((s.f as PassphraseVaultFile).v).toBe(1);
      v.lock();
      expect(v.state).toBe('locked');
    }
  });

  it('has no lock and no passphrase', async () => {
    const v = new Vault(mem(), FAST);
    await v.start(fakeSystem());
    v.lock();
    expect(v.state).toBe('unlocked');
    await expect(v.unlock('anything at all')).rejects.toThrow(/no passphrase/);
    await expect(v.changePassphrase('a', 'long enough')).rejects.toThrow(/no passphrase/);
    await expect(v.setup('correct horse battery')).rejects.toThrow(/already set up/);
  });

  it('the studio\'s storage was cleared but the keystore still has the key: the same key is used', async () => {
    const s = mem(), sys = fakeSystem();
    const v = new Vault(s, FAST);
    await v.start(sys);
    const sealed = await v.seal('c1:chatgpt-plan', 'tokens');
    const kept = sys.kept;
    const cleared = new Vault(mem(), FAST);
    await cleared.start(sys);
    expect(sys.kept).toBe(kept);
    expect(await cleared.open('c1:chatgpt-plan', sealed)).toBe('tokens');
  });

  it('a keystore that lost the key says so; reset makes a new, empty vault', async () => {
    const s = mem(), sys = fakeSystem();
    const first = new Vault(s, FAST);
    await first.start(sys);
    const sealed = await first.seal('c1', 'k');
    sys.kept = null;
    const v = new Vault(s, FAST);
    await v.start(sys);
    expect(v.state).toBe('locked');
    expect(v.mode).toBe('keystore');
    expect(v.unavailable).toMatch(/no longer has the key/);
    await v.reset();
    expect(v.state).toBe('unlocked');
    expect(v.unavailable).toBeNull();
    await expect(v.open('c1', sealed)).rejects.toThrow(VaultError);
    // The keystore itself is gone this session (a keyring that is not running): nothing is destroyed.
    const away = new Vault(s, FAST);
    await away.start(fakeSystem({ available: false }));
    expect(away.state).toBe('locked');
    expect(away.unavailable).toMatch(/not available/);
  });

  it('tells its listeners about every change', async () => {
    const v = new Vault(mem(), FAST);
    let n = 0;
    const off = v.subscribe(() => n++);
    await v.setup('correct horse battery');
    v.lock();
    await v.unlock('correct horse battery');
    expect(n).toBe(3);
    off();
    v.lock();
    expect(n).toBe(3);
  });
});

describe('nostr keys in the vault', () => {
  const PK = 'a'.repeat(64), SK = 'b'.repeat(64);
  it('seals a key by pubkey, opens it, and removes it', async () => {
    const v = new Vault(mem(), FAST), storage = memStorage();
    await v.start(fakeSystem());
    const keys = vaultKeys(v, storage);
    expect(keys.locked()).toBe(false);
    expect(await keys.open(PK)).toBeNull();
    await keys.save(PK, SK);
    expect([...storage.m.values()].join()).not.toContain(SK);
    expect(nostrKeyCount(storage)).toBe(1);
    expect(await keys.open(PK)).toBe(SK);
    await keys.remove(PK);
    expect(await keys.open(PK)).toBeNull();
    expect(storage.m.size).toBe(0);
    await expect(keys.save('../x', SK)).rejects.toThrow(/Invalid pubkey/);
    await expect(keys.save(PK, 'nsec1abc')).rejects.toThrow(/Invalid secret/);
  });

  it('a key sealed for one pubkey cannot be opened as another', async () => {
    const v = new Vault(mem(), FAST), storage = memStorage();
    await v.start(fakeSystem());
    const keys = vaultKeys(v, storage);
    await keys.save(PK, SK);
    const other = 'c'.repeat(64);
    storage.setItem('wubl.vault.nostr', JSON.stringify({ [other]: JSON.parse(storage.getItem('wubl.vault.nostr')!)[PK] }));
    await expect(keys.open(other)).rejects.toThrow(VaultError);
  });

  it('a key the desktop app kept in its own file moves in the first time it is opened', async () => {
    const v = new Vault(mem(), FAST), storage = memStorage();
    await v.start(fakeSystem());
    const files = new Map([[PK, SK]]);
    const legacy = { open: async (p: string) => files.get(p) ?? null, remove: async (p: string) => files.delete(p) };
    const keys = vaultKeys(v, storage, legacy);
    expect(await keys.open(PK)).toBe(SK);
    expect(files.size).toBe(0);
    expect(nostrKeyCount(storage)).toBe(1);
    expect(await vaultKeys(v, storage).open(PK)).toBe(SK);
  });

  it('a passphrase vault waiting to move does not lock a key that is still in its old file', async () => {
    const s = mem(), storage = memStorage();
    await new Vault(s, FAST).setup('correct horse battery');
    const v = new Vault(s, FAST);
    await v.start(fakeSystem());
    const files = new Map([[PK, SK]]);
    const keys = vaultKeys(v, storage, { open: async (p: string) => files.get(p) ?? null, remove: async (p: string) => files.delete(p) });
    expect(v.state).toBe('locked');
    expect(keys.locked()).toBe(true);
    expect(keys.lockedBy()).toBe('passphrase');
    expect(keys.locked(PK)).toBe(false);
    expect(await keys.open(PK)).toBe(SK);
    expect(files.size).toBe(1); // nothing to seal it with yet: the file stays
    await v.unlock('correct horse battery');
    expect(keys.lockedBy()).toBeNull();
    expect(await keys.open(PK)).toBe(SK);
    expect(files.size).toBe(0);
    expect(nostrKeyCount(storage)).toBe(1);
    // Once it is in the vault it is the vault's: a locked vault locks it.
    const fallback = new Vault(mem(), FAST), st = memStorage();
    await fallback.setup('correct horse battery');
    const sealedKeys = vaultKeys(fallback, st, { open: async () => null, remove: async () => true });
    await sealedKeys.save(PK, SK);
    fallback.lock();
    expect(sealedKeys.locked(PK)).toBe(true);
  });

  it('with a passphrase vault the keys are locked until it is unlocked; a reset drops them', async () => {
    const v = new Vault(mem(), FAST), storage = memStorage();
    const keys = vaultKeys(v, storage);
    expect(keys.locked()).toBe(true);
    await v.setup('correct horse battery');
    await keys.save(PK, SK);
    v.lock();
    expect(keys.locked()).toBe(true);
    expect(keys.locked(PK)).toBe(true);
    await expect(keys.open(PK)).rejects.toThrow(/locked/);
    await expect(keys.unlock('wrong passphrase')).rejects.toThrow(/wrong passphrase/);
    await keys.unlock('correct horse battery');
    expect(await keys.open(PK)).toBe(SK);
    dropNostrKeys(storage);
    expect(await keys.open(PK)).toBeNull();
  });
});
