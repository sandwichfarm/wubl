/**
 * Sign-in plumbing for the account (account.svelte.ts loads this lazily): which sigport adapters this
 * runtime offers, the "key on this device" adapter (OS keystore on desktop, passphrase-sealed ncryptsec
 * otherwise) and the keystore account type, which persists only the pubkey and reopens its secret
 * through the desktop main process.
 */
import { defineAdapter, planSignIn, probeRelay, type Adapter, type Plan, type Detected, type Sigport, type StorageLike } from '@sigport/core';
import { signIn } from '@wubl/nostr/sigport';
import { extension } from '@sigport/core/adapters/extension';
import { passkey } from '@sigport/core/adapters/passkey';
import { remote } from '@sigport/core/adapters/remote';
import { readonly } from '@sigport/core/adapters/readonly';
import { BaseAccount, type SerializedAccount } from 'applesauce-accounts';
import { PasswordAccount } from 'applesauce-accounts/accounts';
import { PrivateKeySigner } from 'applesauce-signers/signers/private-key-signer';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { decode } from 'nostr-tools/nip19';
import { encrypt as seal, decrypt as unseal } from 'nostr-tools/nip49';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

/** The desktop preload's sealed key store (apps/desktop/keystore.cjs). */
export interface KeyStore {
  available(): Promise<boolean>;
  save(pubkey: string, secretHex: string): Promise<boolean>;
  open(pubkey: string): Promise<string | null>;
  remove(pubkey: string): Promise<boolean>;
}

export const NAMESPACE = 'wubl:nostr:sigport';
export const KEY_ADAPTER = 'key';
const WEB_ADAPTERS = ['extension', 'passkey', 'remote', KEY_ADAPTER, 'readonly'] as const;
const DESKTOP_ADAPTERS = ['remote', KEY_ADAPTER, 'readonly'] as const;

/** Passkeys need a real site (the desktop serves 127.0.0.1) and extensions or wallets need a browser. */
export function adapterIds(desktop: boolean): readonly string[] {
  return desktop ? DESKTOP_ADAPTERS : WEB_ADAPTERS;
}

/** A desktop with a real OS keystore seals the key there; anything else keeps it encrypted with a passphrase. */
export function keyMode(desktop: boolean, keystoreAvailable: boolean): 'keystore' | 'passphrase' {
  return desktop && keystoreAvailable ? 'keystore' : 'passphrase';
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
 * A key sealed by the OS keystore. toJSON keeps only the pubkey; the secret is opened from the
 * keystore on the first signature after a reload and held in memory until sign-out.
 */
export class KeystoreAccount<M = unknown> extends BaseAccount<PrivateKeySigner, Record<string, never>, M> {
  static readonly type = 'wubl-keystore';
  static keys: KeyStore | null = null;

  constructor(pubkey: string, secret?: Uint8Array, keys: KeyStore | null = KeystoreAccount.keys) {
    let inner: PrivateKeySigner | null = secret ? new PrivateKeySigner(secret) : null;
    const open = async (): Promise<PrivateKeySigner> => {
      if (inner) return inner;
      if (!keys) throw new Error('No system keystore here');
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
  }

  override toJSON(): SerializedAccount<Record<string, never>, M> {
    return this.saveCommonFields({ signer: {} });
  }

  static fromJSON<M = unknown>(json: SerializedAccount<Record<string, never>, M>): KeystoreAccount<M> {
    return BaseAccount.loadCommonFields(new KeystoreAccount<M>(json.pubkey), json);
  }
}

/** "Key on this computer": sealed by the OS keystore, no passphrase. */
export function keystoreKey(keys: KeyStore): Adapter {
  KeystoreAccount.keys = keys;
  return defineAdapter({
    id: KEY_ADAPTER, kind: 'create', label: 'Key on this computer',
    note: 'Paste nsec or ncryptsec; kept in the system keystore',
    accounts: [KeystoreAccount as never], accountTypes: [KeystoreAccount.type],
    view: {
      title: 'Key on this computer',
      lede: 'The key is sealed by this computer\'s keystore (Keychain, Windows DPAPI or the Secret Service). Leave it empty to make a new key.',
      fields: [
        { name: 'key', label: 'nsec or ncryptsec (empty for a new key)', type: 'password', mono: true, autocomplete: 'off' },
        { name: 'password', label: 'Passphrase (only for an ncryptsec)', type: 'password', autocomplete: 'off' },
      ],
      actions: [{
        id: 'save', label: 'Keep and sign in', primary: true,
        run: async ({ values }) => {
          const sk = readSecret(values.key ?? '', values.password ?? '');
          const pk = getPublicKey(sk);
          await keys.save(pk, bytesToHex(sk));
          return new KeystoreAccount(pk, sk, keys);
        },
      }],
      note: 'The key file is readable only by you, and only this app on this computer can unseal it.',
    },
  });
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
          const sk = readSecret(key, password);
          const account = PasswordAccount.fromNcryptsec(getPublicKey(sk), pasted ? key : seal(sk, password));
          await account.unlock(password);
          return account;
        },
      }],
      note: 'Lose the passphrase and the key is gone; nobody can reset it.',
    },
  });
}

export interface SessionOptions {
  desktop: boolean;
  keys?: KeyStore | null;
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
export async function adaptersFor({ desktop, keys }: Pick<SessionOptions, 'desktop' | 'keys'>): Promise<Adapter[]> {
  const mode = keyMode(desktop, !!keys && await keys.available().catch(() => false));
  const all: Record<string, () => Adapter> = {
    extension: () => extension(),
    passkey: () => passkey(),
    remote: () => {
      return remote({ label: 'Signer on your phone', note: 'Amber, Primal, nsec.app: scan a code or paste bunker://', relays: e2ePairingRelays() ?? PAIRING_RELAYS });
    },
    [KEY_ADAPTER]: () => mode === 'keystore' ? keystoreKey(keys!) : passphraseKey(desktop),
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
  return signIn({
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
