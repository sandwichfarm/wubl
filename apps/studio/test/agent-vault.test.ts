import { describe, expect, it } from 'vitest';
import { b64, Vault, VaultError, type PasskeyAuthenticator, type VaultFile, type VaultStorage } from '../src/agent/vault.ts';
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
