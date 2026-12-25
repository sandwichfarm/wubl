/**
 * Sign-in plumbing for the account (account.svelte.ts loads this lazily): which sigport adapters this
 * runtime offers, the "key on this device" adapter and the keystore account type, which persists only
 * the pubkey and reopens its secret from the studio's key vault (secrets.ts).
 *
 * On desktop a key is kept like every other secret of the studio: sealed by the vault, whose key the
 * system keystore holds (nothing to type) or, without a keystore, the one keys passphrase unwraps.
 * In the browser it is a passphrase-sealed ncryptsec, as before.
 */
import { createSigport, defineAdapter, planSignIn, probeRelay, type Adapter, type Plan, type Detected, type Sigport, type StorageLike, type View } from '@sigport/core';
import { extension } from '@sigport/core/adapters/extension';
import { passkey } from '@sigport/core/adapters/passkey';
import { remote } from '@sigport/core/adapters/remote';
import { readonly } from '@sigport/core/adapters/readonly';
import { BaseAccount, type SerializedAccount } from 'applesauce-accounts';
import { PasswordAccount } from 'applesauce-accounts/accounts';
import { PrivateKeySigner } from 'applesauce-signers/signers/private-key-signer';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { decode } from 'nostr-tools/nip19';
import { decrypt as unseal } from 'nostr-tools/nip49';
import { openKey, sealKey, unlockAccount } from './key-seal.ts';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import type { KeyStore } from '../secrets.ts';
import type { Vault } from '../agent/vault.ts';

export type { KeyStore };
// Keep the menu in the same idle import so it can open after disconnecting.
export { describeRows } from '@sigport/core';

export const NAMESPACE = 'wubl:nostr:sigport';
export const KEY_ADAPTER = 'key';
const WEB_ADAPTERS = ['extension', 'passkey', 'remote', KEY_ADAPTER, 'readonly'] as const;
const DESKTOP_ADAPTERS = ['remote', KEY_ADAPTER, 'readonly'] as const;

/** Passkeys need a real site (the desktop serves 127.0.0.1) and extensions or wallets need a browser. */
export function adapterIds(desktop: boolean): readonly string[] {
  return desktop ? DESKTOP_ADAPTERS : WEB_ADAPTERS;
}

/** The desktop keeps the key in the studio's vault with every other secret; the browser keeps an ncryptsec. */
export function keyMode(desktop: boolean, vault: boolean): 'vault' | 'ncryptsec' {
  return desktop && vault ? 'vault' : 'ncryptsec';
}

/** A pasted nsec or 64-hex secret as bytes; empty input generates a new key. ncryptsec needs `password`. */
export function readSecret(input: string, password = ''): Uint8Array {
  const text = input.trim();
  if (!text) return generateSecretKey();
  if (/^[0-9a-f]{64}$/i.test(text)) return hexToBytes(text.toLowerCase());
  if (text.startsWith('ncryptsec1')) {
    if (!password) throw new Error('This ncryptsec needs its passphrase');
    return unseal(text, password);
  }
  if (text.startsWith('nsec1')) {
    const d = decode(text);
    if (d.type === 'nsec') return d.data;
  }
  throw new Error('Paste an nsec or ncryptsec, or leave it empty for a new key');
}

const MIN_PASSPHRASE = 8;

/**
 * A key sealed by the studio's vault. toJSON keeps only the pubkey; the secret is opened from the
 * vault on the first signature after a reload and held in memory until sign-out. With a passphrase
 * vault it is `unlocked` only once the vault is (`unlock` takes the keys passphrase).
 */
export class KeystoreAccount<M = unknown> extends BaseAccount<PrivateKeySigner, Record<string, never>, M> {
  static readonly type = 'wubl-keystore';
  static keys: KeyStore | null = null;

  private readonly store: KeyStore | null;
  private readonly opened: () => boolean;

  constructor(pubkey: string, secret?: Uint8Array, keys: KeyStore | null = KeystoreAccount.keys) {
    let inner: PrivateKeySigner | null = secret ? new PrivateKeySigner(secret) : null;
    const open = async (): Promise<PrivateKeySigner> => {
      if (inner) return inner;
      if (!keys) throw new Error('No key store here');
      if (keys.locked(pubkey)) throw new Error('Unlock your keys first');
      const hex = await keys.open(pubkey);
      if (!hex) throw new Error('This key is no longer on this computer');
      const s = new PrivateKeySigner(hexToBytes(hex));
      if (await s.getPublicKey() !== pubkey) throw new Error('The stored key does not match this account');
      return (inner = s);
    };
    const lazy = {
      getPublicKey: async () => pubkey,
      signEvent: async (t: Parameters<PrivateKeySigner['signEvent']>[0]) => (await open()).signEvent(t),
      nip04: {
        encrypt: async (pk: string, text: string) => (await open()).nip04.encrypt(pk, text),
        decrypt: async (pk: string, text: string) => (await open()).nip04.decrypt(pk, text),
      },
      nip44: {
        encrypt: async (pk: string, text: string) => (await open()).nip44.encrypt(pk, text),
        decrypt: async (pk: string, text: string) => (await open()).nip44.decrypt(pk, text),
      },
    };
    super(pubkey, lazy as unknown as PrivateKeySigner);
    this.store = keys;
    this.opened = () => inner !== null;
  }

  /** False while the vault that holds the secret is locked (a passphrase vault after a reload). */
  get unlocked(): boolean { return this.opened() || !this.store?.locked(this.pubkey); }
  /** Unlock the vault with the keys passphrase. */
  async unlock(passphrase: string): Promise<void> {
    if (!this.store) throw new Error('No key store here');
    await this.store.unlock(passphrase);
  }

  override toJSON(): SerializedAccount<Record<string, never>, M> {
    return this.saveCommonFields({ signer: {} });
  }

  static fromJSON<M = unknown>(json: SerializedAccount<Record<string, never>, M>): KeystoreAccount<M> {
    return BaseAccount.loadCommonFields(new KeystoreAccount<M>(json.pubkey), json);
  }
}

/**
 * "Key on this computer": sealed by the studio's vault, with every other secret. With the system keystore nothing is
 * asked. Without one the form also takes the keys passphrase: it sets the vault up, or unlocks it. A key remembered
 * as an ncryptsec before (`PasswordAccount`) is still restored, and moves into the vault when it is unlocked.
 */
export function vaultKey(keys: KeyStore, vault: Vault): Adapter {
  KeystoreAccount.keys = keys;
  const keystore = () => vault.mode === 'keystore';
  const keyField = { name: 'key', label: 'nsec or ncryptsec (empty for a new key)', type: 'password', mono: true, autocomplete: 'off' } as const;
  const run = async ({ values }: { values: Readonly<Record<string, string>> }) => {
    const key = (values.key ?? '').trim(), password = values.password ?? '';
    const state = vault.state;
    if (state === 'locked' && keystore()) throw new Error(`The keys on this computer cannot be opened: ${vault.unavailable ?? 'the keystore gave no key'}`);
    if (state === 'off' && !key.startsWith('ncryptsec1')) {
      if (password.length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters`);
      if (password !== (values.confirm ?? '')) throw new Error('The passphrases differ');
    }
    const sk = readSecret(key, password);
    if (state === 'off') await vault.setup(password);
    else if (state === 'locked') await vault.unlock(password);
    const pk = getPublicKey(sk);
    await keys.save(pk, bytesToHex(sk));
    return new KeystoreAccount(pk, sk, keys);
  };
  const view = (): View => {
    const state = vault.state;
    if (state === 'unlocked') return {
      title: 'Key on this computer',
      lede: keystore()
        ? 'The key is sealed by this computer\'s keystore (Keychain, Windows DPAPI or the Secret Service), with your other keys. Leave it empty to make a new key.'
        : 'The key is kept encrypted with your other keys, under your keys passphrase. Leave it empty to make a new key.',
      fields: [keyField, { name: 'password', label: 'Passphrase (only for an ncryptsec)', type: 'password', autocomplete: 'off' }],
      actions: [{ id: 'save', label: 'Keep and sign in', primary: true, run }],
      note: keystore() ? 'Only this app on this computer can unseal it. Nothing to type when the app starts.' : 'Your keys are unlocked for this session.',
    };
    if (state === 'locked') return {
      title: 'Key on this computer',
      lede: keystore()
        ? `The keys on this computer cannot be opened right now (${vault.unavailable ?? 'the keystore gave no key'}). See AGENT › KEYS.`
        : 'The key is kept encrypted with your other keys. Unlock them with your keys passphrase. Leave the key empty to make a new one.',
      fields: keystore() ? [] : [keyField, { name: 'password', label: 'Your keys passphrase', type: 'password', autocomplete: 'current-password' }],
      actions: keystore() ? [] : [{ id: 'save', label: 'Unlock, keep and sign in', primary: true, needs: ['password'], run }],
      note: 'One passphrase unlocks every key kept on this computer.',
    };
    return {
      title: 'Key on this computer',
      lede: 'This computer has no system keystore, so the key is kept encrypted with a passphrase. The same passphrase protects your API keys. Leave the key empty to make a new one.',
      fields: [
        keyField,
        { name: 'password', label: `Passphrase (at least ${MIN_PASSPHRASE} characters)`, type: 'password', autocomplete: 'new-password' },
        { name: 'confirm', label: 'Repeat the passphrase', type: 'password', autocomplete: 'new-password' },
      ],
      actions: [{ id: 'save', label: 'Keep and sign in', primary: true, needs: ['password'], run }],
      note: 'Lose the passphrase and the key is gone; nobody can reset it.',
    };
  };
  return defineAdapter({
    id: KEY_ADAPTER, kind: 'create', label: 'Key on this computer',
    note: keystore() ? 'Paste nsec or ncryptsec; kept in the system keystore' : 'Paste nsec or ncryptsec; kept encrypted with your other keys',
    accounts: [KeystoreAccount as never, PasswordAccount as never], accountTypes: [KeystoreAccount.type, PasswordAccount.type],
    view,
  });
}

/**
 * A key kept as an ncryptsec by the desktop app before (no keystore then) was just unlocked with `passphrase`: move it
 * into the vault. The vault is set up or unlocked with the same passphrase when it needs one; if that is not its
 * passphrase the key stays as it is. Resolves to whether it moved.
 */
export async function moveToVault(s: Sigport, account: unknown, passphrase: string, keys: KeyStore, vault: Vault): Promise<boolean> {
  const a = account as { type?: string; pubkey?: string; signer?: { key?: Uint8Array | null } };
  if ((a.constructor as { type?: string } | undefined)?.type !== PasswordAccount.type) return false;
  const sk = a.signer?.key;
  if (!a.pubkey || !sk) return false;
  try {
    if (vault.state === 'off') await vault.setup(passphrase);
    else if (vault.state === 'locked') await vault.unlock(passphrase);
  } catch { return false; }
  if (vault.state !== 'unlocked') return false;
  await keys.save(a.pubkey, bytesToHex(sk));
  await s.signInWith(new KeystoreAccount(a.pubkey, sk, keys));
  s.manager.removeAccount(account as never);
  return true;
}

/** "Key on this device": kept as an ncryptsec, unlocked with a passphrase after each reload. */
export function passphraseKey(desktop: boolean): Adapter {
  const label = desktop ? 'Key on this computer' : 'Key on this device';
  return defineAdapter({
    id: KEY_ADAPTER, kind: 'create', label,
    note: 'Paste nsec or ncryptsec; kept encrypted with a passphrase',
    accounts: [PasswordAccount as never], accountTypes: [PasswordAccount.type],
    view: {
      title: label,
      lede: 'The key is kept encrypted with your passphrase. Leave the key empty to make a new one.',
      fields: [
        { name: 'key', label: 'nsec or ncryptsec (empty for a new key)', type: 'password', mono: true, autocomplete: 'off' },
        { name: 'password', label: `Passphrase (at least ${MIN_PASSPHRASE} characters)`, type: 'password', autocomplete: 'new-password' },
        { name: 'confirm', label: 'Repeat the passphrase', type: 'password', autocomplete: 'new-password' },
      ],
      actions: [{
        id: 'save', label: 'Keep and sign in', primary: true, needs: ['password'],
        run: async ({ values }) => {
          const key = (values.key ?? '').trim(), password = values.password ?? '';
          const pasted = key.startsWith('ncryptsec1');
          if (!pasted) {
            if (password.length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters`);
            if (password !== (values.confirm ?? '')) throw new Error('The passphrases differ');
          }
          if (pasted && !password) throw new Error('This ncryptsec needs its passphrase');
          const sk = pasted ? await openKey(key, password) : readSecret(key);
          const account = PasswordAccount.fromNcryptsec(getPublicKey(sk), pasted ? key : await sealKey(sk, password));
          await unlockAccount(account as never, password);
          return account;
        },
      }],
      note: 'Lose the passphrase and the key is gone; nobody can reset it.',
    },
  });
}

export interface SessionOptions {
  desktop: boolean;
  /** Desktop: the vault-backed key store and its vault (secrets.ts). Without them the key is an ncryptsec. */
  keys?: KeyStore | null;
  vault?: Vault | null;
  storage?: StorageLike | null;
}

/**
 * e2e builds only (tests/e2e/nostr.mjs): pair on the test's local relay instead of the public pairing relays.
 * `import.meta.env.MODE` is replaced at build time, so a production build drops this.
 */
function e2ePairingRelays(): string[] | undefined {
  if (import.meta.env.MODE !== 'e2e') return undefined;
  try {
    const v: unknown = JSON.parse(localStorage.getItem('wubl:e2e:pairing-relays') ?? 'null');
    return Array.isArray(v) && v.length && v.every(x => typeof x === 'string') ? v : undefined;
  } catch { return undefined; }
}

/** Default relays for pairing a phone signer (NIP-46). Passed explicitly, so the racing probe below knows the list. */
export const PAIRING_RELAYS = [
  'wss://relay.ditto.pub', 'wss://bucket.coracle.social', 'wss://relay.nip46.com',
  'wss://ephemeral.snowflare.cc', 'wss://relay.t6x.host', 'wss://signer.br-ln.com',
];

type Probe = (url: string, timeoutMs: number, signal: AbortSignal) => Promise<number>;

/**
 * sigport tries pairing relays one by one, each up to its timeout, so one slow relay held the QR back.
 * This probe checks the whole list at once: asked about one relay, it answers as soon as that relay opens,
 * or fails it at once when another relay of the list has already opened (sigport then moves on to that one,
 * whose answer is ready). The QR shows at the speed of the fastest relay.
 */
export function racingProbe(list: (url: string) => readonly string[], base: Probe = probeRelay, now = () => Date.now()): Probe {
  let round: { key: string; at: number; results: Map<string, Promise<number>>; first: Promise<string> } | null = null;
  return (url, timeoutMs, signal) => {
    const relays = list(url).includes(url) ? list(url) : [url];
    const key = relays.join(' ');
    if (!round || round.key !== key || now() - round.at > timeoutMs) {
      const control = new AbortController();
      const results = new Map(relays.map(r => [r, base(r, timeoutMs, control.signal)] as const));
      for (const p of results.values()) p.catch(() => {});
      const first = Promise.any([...results].map(([r, p]) => p.then(() => r)));
      first.catch(() => {});
      round = { key, at: now(), results, first };
    }
    const mine = round.results.get(url)!;
    const other = round.first.then(winner => {
      if (winner === url) return mine;
      throw new Error('slower');
    }, () => mine);
    const aborted = new Promise<never>((_, reject) => {
      if (signal.aborted) reject(new Error('aborted'));
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    aborted.catch(() => {});
    return Promise.race([mine, other, aborted]);
  };
}

/** The adapters this runtime offers, in the order the dialog ranks them from. */
export async function adaptersFor({ desktop, keys, vault }: Pick<SessionOptions, 'desktop' | 'keys' | 'vault'>): Promise<Adapter[]> {
  const mode = keyMode(desktop, !!keys && !!vault);
  const all: Record<string, () => Adapter> = {
    extension: () => extension(),
    passkey: () => passkey(),
    remote: () => {
      return remote({ label: 'Signer on your phone', note: 'Amber, Primal, nsec.app: scan a code or paste bunker://', relays: e2ePairingRelays() ?? PAIRING_RELAYS });
    },
    [KEY_ADAPTER]: () => mode === 'vault' ? vaultKey(keys!, vault!) : passphraseKey(desktop),
    readonly: () => readonly(),
  };
  return adapterIds(desktop).map(id => all[id]!());
}

/**
 * sigport's ranking, except on desktop the phone signer leads: a key here is a fallback, not the best way in.
 * Order follows adapterIds; the first usable row is the top one.
 */
export function rank(desktop: boolean, detected: readonly Detected[]): Plan {
  const plan = planSignIn(detected);
  if (!desktop) return plan;
  const order = adapterIds(true);
  const by = (a: { id: string }, b: { id: string }) => order.indexOf(a.id) - order.indexOf(b.id);
  const shown = [...plan.shown].sort(by);
  const top = shown.find(o => o.usable);
  return {
    shown: shown.map(o => ({ ...o, emphasis: o === top ? 'top' : o.emphasis === 'top' ? 'likely' : o.emphasis })),
    others: [...plan.others].sort(by),
  };
}

export async function createSession(options: SessionOptions): Promise<Sigport> {
  // The account imports @wubl/nostr/sigport and its signing dependencies once it needs a signer.
  return createSigport({
    plan: detected => rank(options.desktop, detected),
    adapters: await adaptersFor(options),
    namespace: NAMESPACE, app: { name: 'wubl', url: 'https://wubl.one' },
    storage: options.storage ?? null,
    probeRelay: racingProbe(() => pairingRelays(options.storage ?? null)),
  });
}

/** The pairing relays sigport will try: the ones the user chose (sigport stores them), else the defaults. */
function pairingRelays(storage: StorageLike | null): readonly string[] {
  try {
    const v: unknown = JSON.parse(storage?.getItem(`${NAMESPACE}:pairing-relays:v1:remote`) ?? 'null');
    if (Array.isArray(v) && v.length && v.every(x => typeof x === 'string')) return v;
  } catch { /* fall through */ }
  return e2ePairingRelays() ?? PAIRING_RELAYS;
}

/** Has a previous visit stored a sigport session? Cheap enough to call at startup. */
export function hasStoredSession(storage: Pick<Storage, 'length' | 'key'>): boolean {
  for (let i = 0; i < storage.length; i++) if (storage.key(i)?.startsWith(NAMESPACE)) return true;
  return false;
}
