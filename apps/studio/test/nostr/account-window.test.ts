import './no-network.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { firstValueFrom, ReplaySubject, Subject } from 'rxjs';
import type { SocialSession } from '../../src/nostr/social-client.ts';
import type { Store } from '../../src/state.svelte.ts';

const me = 'a'.repeat(64), remote = 'wss://remote.test/', custom = 'wss://custom.test/';
function identity(type: string, unlocked = true) {
  return {
    pubkey: me, constructor: { type }, unlocked, disableQueue: false,
    unlock: vi.fn(async function (this: { unlocked: boolean }, _pass: string) { this.unlocked = true; }),
  };
}

function fixture() {
  const values = new Map<string, string>();
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: (key: string) => { values.delete(key); },
  };
  const state = {
    active: null as ReturnType<typeof identity> | null, screen: { name: 'list' },
    pairing: null, error: null, busy: false, status: 'ready',
  };
  let changed: (next: typeof state) => void = () => {};
  const notify = (active: typeof state.active) => { state.active = active; changed(state); };
  let relays: readonly string[] | null = null;
  const session = {
    getState: () => state, subscribe: (listener: typeof changed) => { changed = listener; },
    detect: vi.fn(), choose: vi.fn(), run: vi.fn(), startPairing: vi.fn(), dismissError: vi.fn(), back: vi.fn(),
    viewOf: (id: string) => id === 'remote' ? { pairing: { relays: [remote] } } : undefined,
    pairingRelays: () => relays ?? [remote], pairingRelaysChanged: () => !!relays,
    setPairingRelays: (urls: readonly string[] | null) => { relays = urls; },
    checkRelay: vi.fn(async () => ({ ok: true, ms: 8 })), signOut: vi.fn(() => notify(null)),
  };
  const social = {
    close: vi.fn(), configure: vi.fn<SocialSession['configure']>().mockResolvedValue(undefined),
    lists: vi.fn<SocialSession['lists']>().mockResolvedValue(undefined),
    person: vi.fn<SocialSession['person']>().mockResolvedValue(undefined),
    closePerson: vi.fn<SocialSession['closePerson']>().mockResolvedValue(undefined),
    setFollow: vi.fn<SocialSession['setFollow']>(), open: vi.fn<SocialSession['open']>(),
  };
  const keys = { lockedBy: vi.fn(() => null), subscribe: vi.fn(), open: vi.fn(async () => null) };
  return {
    state, notify, session, storage, values, social, keys, vault: {}, signer: { sign: vi.fn() },
    connect: vi.fn(async () => social), create: vi.fn(async () => session), startVault: vi.fn(),
    migrate: vi.fn(async () => false),
  };
}

let host: ReturnType<typeof fixture>;
let ui: typeof import('../../src/nostr/account.svelte.ts');
vi.mock('../../src/nostr/signin.ts', async () => ({
  describeRows: (await import('@sigport/core')).describeRows,
  get createSession() { return host.create; }, get moveToVault() { return host.migrate; },
}));
vi.mock('../../src/secrets.ts', () => ({
  startVault: () => host.startVault(), nostrKeys: () => host.keys, get vault() { return host.vault; },
}));
vi.mock('@wubl/nostr/sigport', () => ({ sessionSigning: () => host.signer }));
vi.mock('@wubl/nostr', async original => ({
  ...await original<typeof import('@wubl/nostr')>(), warmupVerification: vi.fn(),
}));
vi.mock('../../src/nostr/social-client.ts', () => ({ get openSocial() { return host.connect; } }));
vi.mock('../../src/nostr/open-deps.ts', () => ({
  openDeps: async (store: Store, signal: AbortSignal, progress: (text: string) => void) => ({ store, signal, progress }),
}));

beforeEach(async () => {
  vi.resetModules();
  host = fixture();
  const identity = (value: unknown) => value;
  vi.stubGlobal('$state', Object.assign(identity, { raw: identity }));
  vi.stubGlobal('localStorage', host.storage);
  ui = await import('../../src/nostr/account.svelte.ts');
});
afterEach(async () => {
  ui.signOut();
  await vi.dynamicImportSettled();
  vi.unstubAllGlobals();
});

describe('account settings and sign-in controls', () => {
  it('keeps guest waveform choices local and does not change them on a failed write', async () => {
    host.storage.getItem.mockImplementationOnce(() => { throw Error('storage blocked'); });
    expect(ui.waveformSource()).toBe('auto');
    expect(ui.setWaveformSource('publisher')).toBe(true);
    host.storage.setItem.mockImplementationOnce(() => { throw Error('quota'); });
    expect(ui.setWaveformSource('local')).toBe(false);
    expect(ui.waveformSource()).toBe('publisher');
    expect(host.values.get('wubl:nostr:guest:waveformSource')).toBe('publisher');
    expect(host.create).not.toHaveBeenCalled();
  });

  it('shares one sign-in session and distinguishes phone relay overrides from defaults', async () => {
    expect(ui.pairingRelays()).toEqual({ defaults: [], current: [], changed: false });
    ui.openSignIn();
    await ui.signIn('remote', { autoPairing: false });
    expect(host.create).toHaveBeenCalledTimes(1);
    expect(host.session.choose).toHaveBeenCalledWith('remote', { autoPairing: false });
    await ui.startPairing();
    await ui.setPairingRelays([custom]);
    expect(ui.pairingRelays()).toEqual({ defaults: [remote], current: [custom], changed: true });
    expect(await ui.checkRelay(custom)).toEqual({ ok: true, ms: 8 });
    expect(host.session.checkRelay).toHaveBeenCalledWith(custom);
    await ui.setPairingRelays(null);
    expect(ui.pairingRelays()).toEqual({ defaults: [remote], current: [remote], changed: false });
    expect(host.session.startPairing).toHaveBeenCalledTimes(1);
    ui.dismissError();
    ui.back();
    ui.closeSignIn();
    expect(host.session.dismissError).toHaveBeenCalledTimes(1);
    expect(host.session.back).toHaveBeenCalledTimes(2);
    expect(ui.signInUi.open).toBe(false);
  });

  it('updates the signing method in place without reopening the worker for the same owner', async () => {
    const phone = identity('nostr-connect');
    host.state.active = phone;
    await ui.loadAccount();
    await ui.info();
    expect(phone.disableQueue).toBe(true);
    expect(ui.account.method).toBe('remote');
    for (const [type, method] of [['extension', 'extension'], ['device-passkey', 'passkey'], ['custom', 'other'], ['readonly', 'readonly']] as const) {
      host.notify(identity(type));
      await vi.dynamicImportSettled();
      expect(ui.account.method).toBe(method);
    }
    expect(await ui.nostrSigning()).toBeNull();
    expect(host.connect).toHaveBeenCalledTimes(1);
  });

  it('does not persist to a connecting account or accept late list updates after sign-out', async () => {
    expect(ui.setWaveformSource('publisher')).toBe(true);
    host.state.active = identity('extension');
    const pending = new Subject<typeof host.social>();
    host.connect.mockReturnValueOnce(firstValueFrom(pending));
    await ui.loadAccount();
    const settings = ui.nostrSettings();
    expect(ui.setWaveformSource('local')).toBe(false);
    pending.next(host.social);
    const active = await settings;
    await ui.info();
    expect(active?.pubkey).toBe(me);
    expect(ui.setWaveformSource('local')).toBe(true);
    expect(ui.waveformSource()).toBe('local');
    expect(host.social.configure).toHaveBeenLastCalledWith(expect.objectContaining({ waveformSource: 'local' }));
    expect(host.social.lists).toHaveBeenCalledTimes(1);
    const refresh = host.social.lists.mock.calls[0]![0];
    refresh({ profile: { name: 'Ada' }, answered: [remote], settled: true, follows: 0 });
    expect(ui.account).toMatchObject({ profile: { name: 'Ada' }, listsSettled: true, follows: 0 });
    ui.signOut();
    await vi.dynamicImportSettled();
    expect(host.social.close).toHaveBeenCalledTimes(1);
    refresh({ profile: { name: 'stale' }, answered: [remote], settled: true });
    expect(ui.account).toMatchObject({ pubkey: null, profile: {}, listsSettled: false, follows: null });
    expect(ui.waveformSource()).toBe('publisher');
    const updates = host.social.configure.mock.calls.length;
    active!.update({ waveformSource: 'auto' });
    expect(host.social.configure).toHaveBeenCalledTimes(updates);
  });

  it('waits for desktop unlock and keeps the original session usable if vault migration fails', async () => {
    vi.stubGlobal('window', { wublKeystore: {} });
    const kept = identity('ncryptsec', false);
    host.state.active = kept;
    await ui.loadAccount();
    expect(host.startVault).toHaveBeenCalledBefore(host.create);
    expect(ui.account.lockedBy).toBe('key');
    expect(await ui.nostrSigning()).toBeNull();
    kept.unlock.mockRejectedValueOnce(Error('declined'));
    await expect(ui.unlock('invalid')).rejects.toThrow('declined');
    expect(host.migrate).not.toHaveBeenCalled();
    host.migrate.mockRejectedValueOnce(Error('store unavailable'));
    await ui.unlock('synthetic');
    expect(host.migrate).toHaveBeenCalledWith(host.session, kept, 'synthetic', host.keys, host.vault);
    expect(ui.account.lockedBy).toBeNull();
    expect(await ui.nostrSigning()).toBe(host.signer);
  });
});

describe('profile window actions', () => {
  it('accepts public profile links and rejects malformed or unrelated identifiers', async () => {
    const { pubkeyOf } = await import('../../src/nostr/person.svelte.ts');
    const { nprofileEncode, npubEncode, noteEncode } = await import('nostr-tools/nip19');
    const profile = nprofileEncode({ pubkey: me, relays: [custom] });
    for (const input of ['  ' + me.toUpperCase(), npubEncode(me), 'NOSTR:' + profile]) {
      expect(await pubkeyOf(input)).toBe(me);
    }
    for (const input of ['nostr:npub1broken', noteEncode(me), '']) expect(await pubkeyOf(input)).toBeNull();
  });

  it('surfaces a rejected follow without publishing it, and ignores a late result on a different profile', async () => {
    host.state.active = identity('extension');
    await ui.loadAccount();
    const { PersonModel } = await import('../../src/nostr/person.svelte.ts');
    const page = new PersonModel();
    const artist = 'b'.repeat(64);
    await page.show(artist);
    host.signer.sign.mockRejectedValueOnce(Error('declined'));
    host.social.setFollow.mockImplementationOnce(async (target, _on, _create, sign) => {
      await sign({ pubkey: me, kind: 3, created_at: 5, tags: [['p', target]], content: '' });
      return { ok: true, text: 'unexpected approval' };
    });
    await page.follow(true);
    expect(page.following).toEqual({ busy: false, result: { ok: false, text: 'declined' } });
    expect(host.signer.sign).toHaveBeenCalledTimes(1);
    const started = new ReplaySubject<void>(1), finish = new Subject<{ ok: boolean; text: string }>();
    host.social.setFollow.mockImplementationOnce(() => { started.next(); return firstValueFrom(finish); });
    const inFlight = page.follow(true, true);
    await firstValueFrom(started);
    expect(page.following.busy).toBe(true);
    await page.follow(true);
    expect(host.social.setFollow).toHaveBeenCalledTimes(2);
    await page.show(null);
    expect(page.own).toBe(true);
    finish.next({ ok: true, text: 'old result' });
    await inFlight;
    expect(page.following).toEqual({ busy: false, result: null });
    page.close();
    expect(host.social.close).not.toHaveBeenCalled();
  });

  it('forwards download progress and aborts a pending song when the anonymous page closes', async () => {
    const { PersonModel } = await import('../../src/nostr/person.svelte.ts');
    const page = new PersonModel(), store = {} as Store, progress = vi.fn();
    expect(await page.openSong(store, 'song', progress)).toMatchObject({ ok: false });
    await page.show(me);
    expect(host.connect).toHaveBeenCalledWith({ owner: null });
    const started = new ReplaySubject<AbortSignal>(1);
    host.social.open.mockImplementationOnce(async (key, deps) => {
      deps.progress?.(key);
      started.next(deps.signal!);
      return new Promise(resolve => deps.signal!.addEventListener('abort', () => resolve({ ok: false, text: 'cancelled' })));
    });
    const opening = page.openSong(store, 'song', progress);
    const signal = await firstValueFrom(started);
    expect(progress).toHaveBeenCalledWith('song');
    expect(signal.aborted).toBe(false);
    page.close();
    expect(signal.aborted).toBe(true);
    await expect(opening).resolves.toEqual({ ok: false, text: 'cancelled' });
    expect(host.social.closePerson).toHaveBeenCalledTimes(1);
    expect(host.social.close).toHaveBeenCalledTimes(1);
  });
});
