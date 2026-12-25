import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { AgentPanel } from '../src/agent/state.svelte.ts';
import { blank } from '../src/agent/connections.ts';
import { b64, localVaultStorage, passkeysAvailable, Vault, webAuthn } from '../src/agent/vault.ts';
import { DISCOVERY_URL, ISSUER, JWKS_URL, PLAN_SCOPE, REVOKE_URL, TOKEN_URL, type ChatGPTBridge } from '../src/agent/chatgpt.ts';
import { setDelegateHost } from '../src/agent/delegate.ts';
import { vaultKeys } from '../src/secrets.ts';
import type { Store } from '../src/state.svelte.ts';

// A new profile for every test. Use the real vault with its small test KDF and an in-memory conversation database.
const profile = vi.hoisted(() => ({ current: vi.fn<() => Vault>(), start: vi.fn<() => Promise<void>>() }));
vi.mock('../src/secrets.ts', async original => ({
  ...await original<typeof import('../src/secrets.ts')>(),
  get vault() { return profile.current(); },
  startVault: profile.start,
}));
vi.mock('../src/agent/conversations.ts', async original => {
  const conversations = await original<typeof import('../src/agent/conversations.ts')>();
  return { ...conversations, idbConversations: () => conversations.memoryConversations() };
});

function memoryProfile() {
  const values = new Map<string, string>();
  return {
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
  };
}

const pass = 'synthetic passphrase';
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.stubGlobal('localStorage', memoryProfile());
  const identity = (value: unknown) => value;
  vi.stubGlobal('$state', Object.assign(identity, { raw: identity }));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  vi.stubGlobal('addEventListener', vi.fn());
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('document', {});
  profile.current.mockReturnValue(new Vault(localVaultStorage(), { m: 128, t: 1, p: 1 }));
  let opening: Promise<void> | undefined;
  profile.start.mockImplementation(() => opening ??= profile.current().start(window.wublKeystore ?? null));
});
afterEach(() => {
  setDelegateHost(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function panel() {
  const store: Partial<Store> = { project: emptyProject(), flash: vi.fn(), projectReady: Promise.resolve() };
  const agent = new AgentPanel(store as Store);
  await profile.start();
  await agent.learnModels();
  return { agent, flash: store.flash! };
}

describe('agent profiles', () => {
  it('moves an old provider key into the mocked desktop keystore and reseals a copy under its own id', async () => {
    localStorage.setItem('wubl.agent', JSON.stringify({ apiKey: 'fixture-key', model: 'piano' }));
    let kept: string | null = null;
    window.wublKeystore = {
      available: async () => true, open: async () => kept,
      save: async key => { kept = key; }, remove: async () => { kept = null; },
    };
    const { agent } = await panel();
    await vi.waitFor(() => expect(agent.moved).toEqual({ passphrase: false, plain: 1 }));
    expect(agent.migrated).toBe(0);
    expect(localStorage.getItem('wubl.agent')).toBeNull();
    expect(agent.vaultMode).toBe('keystore');
    const original = agent.defaultConn!;
    expect(original.model).toBe('piano');
    agent.duplicate(original.id);
    await vi.waitFor(() => expect(agent.sealedCount).toBe(2));
    const copy = agent.connections[1]!;
    expect(copy.secret).not.toEqual(original.secret);
    expect(await agent.keyOf(copy)).toBe('fixture-key');
    expect(localStorage.getItem('wubl.connections')).not.toContain('fixture-key');
    agent.makeDefault(copy.id);
    agent.move(copy.id, -1);
    agent.move(copy.id, -1);
    expect(agent.connections.map(c => c.id)).toEqual([copy.id, original.id]);
    expect(agent.defaultConn?.id).toBe(copy.id);
    agent.lock();
    expect(agent.vaultState).toBe('unlocked');
  });

  it('copies a plain connection, omits a locked secret and refuses to replace it until unlocked', async () => {
    const { agent } = await panel();
    agent.skip();
    expect(localStorage.getItem('wubl.vault.skip')).toBe('1');
    const c = blank('anthropic');
    await agent.saveConnection(c, 'plain fixture');
    agent.duplicate(c.id);
    expect(agent.unprotected).toBe(2);
    expect(await agent.setup(pass, 'tab', false)).toBe(true);
    agent.setLockAfter('15m');
    expect(agent.vault.lockAfter).toBe('15m');
    expect(await agent.changePassphrase(pass, 'new fixture pass')).toBe(true);
    agent.lock();
    agent.duplicate(c.id);
    expect(agent.connections[2]?.secret).toBeUndefined();
    await expect(agent.saveConnection(agent.conn(c.id)!, 'replacement')).rejects.toThrow('unlock the keys first');
    expect(await agent.unlock(pass)).toBe(false);
    expect(agent.vaultError).toContain('wrong passphrase');
    expect(await agent.unlock('new fixture pass')).toBe(true);
    expect(await agent.keyOf(agent.conn(c.id)!)).toBe('plain fixture');
  });

  it('keeps vault recovery available when a browser passkey is denied or lacks PRF support', async () => {
    const capabilities = vi.fn(async () => ({ 'extension:prf': false }));
    vi.stubGlobal('PublicKeyCredential', { getClientCapabilities: capabilities });
    expect(await passkeysAvailable()).toBe(false);
    capabilities.mockRejectedValueOnce(new Error('unsupported query'));
    expect(await passkeysAvailable()).toBe(true);
    const credentials = { create: vi.fn(), get: vi.fn() };
    vi.stubGlobal('navigator', { credentials });
    const { agent } = await panel();
    await agent.setup(pass, 'tab', false);
    credentials.create.mockResolvedValueOnce(null).mockResolvedValueOnce({
      getClientExtensionResults: () => ({ prf: { enabled: false } }),
    });
    expect(await agent.addPasskey(pass)).toBe(false);
    expect(agent.vaultError).toContain('no passkey');
    expect(await agent.addPasskey(pass)).toBe(false);
    expect(agent.vaultError).toContain('no PRF support');
    expect(agent.passkeys).toBe(0);
    expect(agent.vaultBusy).toBe(false);
    agent.lock();
    expect(await agent.unlock(pass)).toBe(true);
  });

  it('requires user verification and uses the per-credential PRF salt on passkey unlock', async () => {
    const rawId = Uint8Array.of(251, 255).buffer;
    const created = { rawId, getClientExtensionResults: () => ({ prf: { enabled: true } }) };
    const answered = { rawId, getClientExtensionResults: () => ({ prf: { results: { first: new Uint8Array(32).fill(5).buffer } } }) };
    const create = vi.fn().mockResolvedValue(created), get = vi.fn().mockResolvedValue(answered);
    vi.stubGlobal('navigator', { credentials: { create, get } });
    const { agent } = await panel();
    await agent.setup(pass, 'tab', false);
    await agent.saveConnection(blank(), 'fixture');
    expect(await agent.addPasskey(pass)).toBe(true);
    expect(agent.passkeys).toBe(1);
    const options = create.mock.calls[0]![0].publicKey;
    expect(options.authenticatorSelection.userVerification).toBe('required');
    agent.lock();
    get.mockResolvedValueOnce(null).mockResolvedValueOnce(created);
    expect(await agent.unlockWithPasskey()).toBe(false);
    expect(agent.vaultError).toContain('no passkey answered');
    expect(await agent.unlockWithPasskey()).toBe(false);
    expect(agent.vaultState).toBe('locked');
    expect(await agent.unlockWithPasskey()).toBe(true);
    expect(await agent.keyOf(agent.defaultConn!)).toBe('fixture');
    expect(get.mock.lastCall![0].publicKey).toMatchObject({
      userVerification: 'required', allowCredentials: [{ id: new Uint8Array(rawId) }],
      extensions: { prf: { evalByCredential: { '-_8': { first: options.extensions.prf.eval.first } } } },
    });
    create.mockResolvedValueOnce(answered);
    expect((await webAuthn.create(new Uint8Array(32))).prf).toHaveLength(32);
  });
});

describe('conversation data portability', () => {
  it('pins a saved conversation without switching chats and deletes its transcript when it is open', async () => {
    const { agent } = await panel();
    const saved = agent.current;
    saved.entries.push({ kind: 'user', text: 'Keep this mix' });
    await agent.save();
    agent.newConversation();
    const second = agent.current;
    second.entries.push({ kind: 'user', text: 'Try a slower tempo' });
    await agent.save();
    await agent.pin(saved.id, true);
    expect(agent.current).toBe(second);
    expect(agent.shown.find(c => c.id === saved.id)?.pinned).toBe(true);
    await agent.open(saved.id);
    expect(agent.current.meta.pinned).toBe(true);
    expect(agent.current.entries).toEqual(saved.entries);
    await agent.remove(saved.id);
    expect(agent.current.id).not.toBe(saved.id);
    expect(agent.current.entries).toEqual([]);
    expect(agent.shown.map(c => c.id)).toEqual([second.id]);
    expect(await agent.convs.body(saved.id)).toBeNull();
    expect((await agent.convs.body(second.id))?.entries).toEqual(second.entries);
  });

  it('exports only the requested project, includes live edits once and assigns the importing profile new ids', async () => {
    const { agent, flash } = await panel();
    await agent.saveConnection(blank(), 'never export this');
    const saved = agent.current;
    saved.entries.push({ kind: 'user', text: 'Original' });
    saved.meta = { ...saved.meta, project: 'song', created: 1 };
    await agent.save();
    agent.newConversation();
    agent.current.meta = { ...agent.current.meta, project: 'elsewhere' };
    agent.current.entries.push({ kind: 'user', text: 'Unrelated' });
    await agent.save();
    agent.newConversation();
    agent.current.meta = { ...agent.current.meta, project: 'song', created: 2, title: 'Recent' };
    agent.current.entries.push({ kind: 'user', text: 'First version' });
    await agent.save();
    agent.current.entries.push({ kind: 'text', text: 'Live edit' });
    const files = await agent.projectFiles('song');
    expect(files.map(f => f.title)).toEqual(['Original', 'Recent']);
    expect(files[1]?.entries.at(-1)).toEqual({ kind: 'text', text: 'Live edit' });
    const bundle = await agent.exportMany([saved.id, 'missing', agent.current.id]);
    expect(bundle.count).toBe(2);
    expect(bundle.json).not.toContain('never export this');
    vi.spyOn(agent.convs, 'save').mockRejectedValueOnce(new Error('quota exhausted'));
    await agent.save();
    expect(flash).toHaveBeenCalledWith('could not save the conversation: quota exhausted');
    vi.stubGlobal('localStorage', memoryProfile());
    const { agent: destination } = await panel();
    const local = blank('ollama');
    await destination.saveConnection(local, undefined);
    expect(await destination.importFiles([new Blob([bundle.json])])).toMatchObject({ kept: 2, failed: [] });
    expect(destination.list).toHaveLength(2);
    expect(destination.list.every(c => c.connection === local.id && c.id !== saved.id && c.id !== agent.current.id)).toBe(true);
  });

  it('keeps the chosen budget when a browser denies persistent storage', async () => {
    const { agent } = await panel();
    const persist = vi.fn().mockRejectedValueOnce(new Error('not allowed')).mockResolvedValueOnce(true);
    vi.stubGlobal('navigator', { storage: { persist } });
    agent.setBudget(200);
    await agent.askPersist();
    expect(agent.persisted).toBe(false);
    expect(localStorage.getItem('wubl.agent.budget')).toBe('200');
    await agent.askPersist();
    expect(agent.persisted).toBe(true);
  });
});

// Sign only synthetic ID tokens with an ephemeral key so the real callback, claim and signature checks run.
const encoder = new TextEncoder();
const encode = (input: Uint8Array) => b64(input).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const pair = crypto.subtle.generateKey({
  name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, hash: 'SHA-256', publicExponent: Uint8Array.of(1, 0, 1),
}, true, ['sign', 'verify']);

async function idToken(subject: string, nonce: string) {
  const claims = { sub: subject, nonce, iss: ISSUER, aud: 'fixture-client', email: 'account@example.invalid', exp: Date.now() / 1000 + 300 };
  const parts = [{ alg: 'RS256' }, claims].map(value => encode(encoder.encode(JSON.stringify(value)))).join('.');
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', (await pair).privateKey, encoder.encode(parts));
  return parts + '.' + encode(new Uint8Array(signature));
}

function desktop() {
  const files = new Map<string, unknown>();
  const policy = { subject: 'artist', allowed: true, models: 200, keys: 200, registration: '', nonce: '' };
  const open = vi.fn(async (url: string) => {
    const query = new URL(url).searchParams;
    policy.registration = url;
    policy.nonce = query.get('nonce')!;
    return { client_id: 'fixture-client', state: query.get('state')!, code: 'local callback' };
  });
  const auth = vi.fn<NonNullable<ChatGPTBridge['auth']>>(async req => {
    switch (req.url) {
      case TOKEN_URL: {
        const refresh = new URLSearchParams(req.body).get('grant_type') === 'refresh_token';
        const payload = {
          access_token: refresh ? 'next-access' : 'first-access', refresh_token: 'fixture-refresh',
          id_token: await idToken(policy.subject, policy.nonce), scope: policy.allowed ? PLAN_SCOPE : 'openid',
        };
        return { status: 200, body: JSON.stringify(payload) };
      }
      case JWKS_URL: return { status: policy.keys, body: JSON.stringify({ keys: [await crypto.subtle.exportKey('jwk', (await pair).publicKey)] }) };
      case DISCOVERY_URL: return { status: 200, body: JSON.stringify({ revocation_endpoint: REVOKE_URL }) };
      case REVOKE_URL: return { status: 204, body: '' };
      default: throw new Error('unexpected auth route');
    }
  });
  const api = vi.fn<NonNullable<ChatGPTBridge['api']>>(async (_request, emit) => {
    const models = [{ slug: 'internal', visibility: 'hidden' }, { slug: 'piano', visibility: 'list' }];
    emit({ type: 'chunk', data: encoder.encode(JSON.stringify(policy.models === 200 ? { models } : { detail: 'offline' })) });
    emit({ type: 'end' });
    return { status: policy.models, headers: {} };
  });
  const bridge = {
    host: async () => 'fixture', listen: async () => 1441,
    open, auth, api, apiAbort: vi.fn(async () => undefined), usage: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined), reopen: vi.fn(async () => undefined),
    read: async (id: string) => files.get(id),
    write: async (id: string, data: unknown) => { if (data === null) files.delete(id); else files.set(id, data); },
  } satisfies ChatGPTBridge;
  window.wublChatGPT = bridge;
  return { bridge, files, policy };
}

describe('desktop plan consent and session lifetime', () => {
  it('opens nothing before unlock and discards a declined registration after reopening or cancelling', async () => {
    const { agent } = await panel();
    const connection = blank('chatgpt-plan');
    expect(await agent.signIn(connection)).toBe(false);
    expect(agent.planError).toContain('desktop app');
    const { bridge, files } = desktop();
    expect(await agent.signIn(connection)).toBe(false);
    expect(agent.planError).toContain('passphrase');
    await agent.setup(pass, 'tab', false);
    agent.lock();
    expect(await agent.signIn(connection)).toBe(false);
    expect(bridge.open).not.toHaveBeenCalled();
    await agent.unlock(pass);
    bridge.open.mockImplementationOnce(async url => {
      agent.reopenSignIn();
      agent.cancelSignIn();
      return { state: new URL(url).searchParams.get('state')!, error: 'access_denied', client_id: '', code: '' };
    });
    expect(await agent.signIn(connection)).toBe(false);
    expect(bridge.reopen).toHaveBeenCalledWith(bridge.open.mock.calls[0]![0]);
    expect(bridge.cancel).toHaveBeenCalledOnce();
    expect(bridge.auth).not.toHaveBeenCalled();
    expect(agent.planError).toContain('declined');
    expect(agent.signing).toBeNull();
    expect(agent.connections).toHaveLength(0);
    expect(files.size).toBe(0);
  });

  it('requires consent before listing models, refuses an account switch and never duplicates the grant', async () => {
    const { policy, bridge, files } = desktop();
    const { agent } = await panel();
    await agent.setup(pass, 'tab', false);
    policy.allowed = false;
    expect(await agent.signIn(blank('chatgpt-plan'))).toBe(true);
    const original = agent.defaultConn!;
    expect(agent.status(original)).toBe('noplan');
    expect(bridge.api).not.toHaveBeenCalled();
    expect(agent.welcome).toBe(false);
    const sealed = files.get(original.id);
    policy.subject = 'another user';
    policy.allowed = true;
    expect(await agent.signIn(original, { consent: true })).toBe(false);
    expect(agent.planError).toContain('different ChatGPT account');
    expect(files.get(original.id)).toBe(sealed);
    policy.subject = 'artist';
    expect(await agent.signIn(original, { consent: true })).toBe(true);
    const q = new URL(policy.registration).searchParams;
    expect(q.get('prompt')).toBe('consent');
    expect(q.get('login_hint')).toBe('account@example.invalid');
    expect(agent.welcome).toBe(true);
    expect(agent.defaultConn?.model).toBe('piano');
    agent.dismissWelcome();
    agent.duplicate(original.id);
    expect(agent.connections[1]?.account).toBeUndefined();
    expect(files.size).toBe(1);
    agent.setModel(original.id, 'manual');
    expect(agent.defaultConn?.model).toBe('manual');
    expect(agent.defaultConn?.account?.signedIn).toBe(true);
    expect(await agent.signIn(agent.defaultConn!)).toBe(true);
    expect(agent.welcome).toBe(false);
  });

  it('reopens sealed sessions after unlock, persists refreshes and revokes before forgetting the registration tokens', async () => {
    const { bridge, files, policy } = desktop();
    const { agent } = await panel();
    await agent.setup(pass, 'tab', false);
    policy.keys = 503;
    const c = blank('chatgpt-plan');
    expect(await agent.signIn(c)).toBe(false);
    expect(agent.planError).toContain('503');
    expect(files.size).toBe(0);
    policy.keys = 200;
    policy.models = 503;
    expect(await agent.signIn(c)).toBe(true);
    expect(agent.planModelsError).toContain('offline');
    const signed = agent.defaultConn!;
    const record = files.get(c.id);
    expect(JSON.stringify(record)).not.toContain('fixture-refresh');
    expect(localStorage.getItem('wubl.connections')).not.toContain('first-access');
    agent.lock();
    await expect(agent.planAuth(signed)).rejects.toThrow('locked');
    await agent.unlock(pass);
    const session = await agent.planAuth(signed);
    expect(await session.token(true)).toBe('next-access');
    expect(files.get(c.id)).not.toEqual(record);
    await expect(agent.loadPlanModels(signed)).rejects.toThrow('offline');
    policy.models = 200;
    expect(await agent.loadPlanModels(signed)).toEqual([{ name: 'piano', slug: 'piano' }]);
    expect(agent.planModelsError).toBe('');
    agent.current.meta = { ...agent.current.meta, sentWith: signed.id };
    const stop = vi.spyOn(agent.current, 'stop');
    expect(await agent.signOut(signed)).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
    expect(bridge.auth).toHaveBeenCalledWith(expect.objectContaining({ url: REVOKE_URL, method: 'POST' }));
    expect(files.size).toBe(0);
    expect(agent.defaultConn?.account).toMatchObject({ signedIn: false, clientId: 'fixture-client' });
    expect(agent.signedOut).toEqual({ conn: signed.id, confirmed: true });
  });

  it('forgets credentials locally and reports an unconfirmed sign-out if revocation throws', async () => {
    const { files } = desktop();
    const { agent } = await panel();
    await agent.setup(pass, 'tab', false);
    expect(await agent.signIn(blank('chatgpt-plan'))).toBe(true);
    const signed = agent.defaultConn!;
    const oauth = await import('../src/agent/chatgpt.ts');
    vi.spyOn(oauth, 'revoke').mockRejectedValueOnce(new Error('bridge closed'));
    expect(await agent.signOut(signed)).toBe(false);
    expect(agent.signedOut).toEqual({ conn: signed.id, confirmed: false });
    expect(files.has(signed.id)).toBe(false);
    await expect(agent.planAuth(agent.defaultConn!)).rejects.toThrow('sign in with ChatGPT first');
  });

  it('ends a missing session locally and resets only sealed data while keeping chat and models', async () => {
    const { files } = desktop();
    const { agent } = await panel();
    await agent.setup(pass, 'tab', false);
    await agent.signIn(blank('chatgpt-plan'));
    const signed = agent.defaultConn!;
    await vaultKeys(agent.vault, localStorage).save('a'.repeat(64), '1'.repeat(64));
    agent.lock();
    files.clear();
    await agent.unlock(pass);
    await expect(agent.planAuth(signed)).rejects.toThrow('sign-in is missing');
    expect(agent.defaultConn?.account?.signedIn).toBe(false);
    expect(await agent.signIn(agent.defaultConn!)).toBe(true);
    const api = blank('openai');
    await agent.saveConnection(api, 'fixture');
    agent.current.entries.push({ kind: 'user', text: 'Keep my song' });
    expect(agent.sealedCount).toBe(3);
    agent.reset();
    expect(files.size).toBe(0);
    expect(localStorage.getItem('wubl.vault.nostr')).toBeNull();
    expect(agent.vaultState).toBe('off');
    expect(agent.conn(signed.id)).toMatchObject({ model: 'piano', account: { signedIn: false } });
    expect(agent.conn(api.id)?.secret).toBeUndefined();
    expect(agent.current.entries).toHaveLength(1);
  });
});
