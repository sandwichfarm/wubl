/**
 * The key vault: the one place every secret of the studio is kept (API keys, the ChatGPT sign-in, sound provider
 * keys, a nostr key on this computer), encrypted at rest.
 *
 * - Each secret is sealed with AES-256-GCM under a random 256-bit vault key, with its owner's id as
 *   additional data (a sealed key cannot be moved to another connection).
 * - The vault key is kept in one of two ways, the same for every secret:
 *   - `keystore`: the desktop app's system keystore (Keychain, DPAPI, the Secret Service) seals it. Nothing is asked;
 *     the vault opens when the app starts.
 *   - `passphrase`: where there is no system keystore (the browser, a Linux desktop without a keyring) it is stored
 *     only wrapped (AES-256-GCM again): under a key derived from the passphrase with Argon2id (64 MiB, 3 passes),
 *     and optionally under a key from a passkey's PRF output through HKDF-SHA-256. Unlocked once per session.
 * - A passphrase vault moves into the system keystore the next time it is unlocked where one is available
 *   (`start` + `unlock`): the key is sealed there, read back, and only then is the passphrase wrap dropped.
 * - Only symmetric 256-bit primitives are involved, no RSA or elliptic curves, so the scheme keeps 128-bit
 *   strength against a quantum adversary (Grover); there is no public-key step for ML-KEM to protect.
 * - Unlocked, the vault key is held in memory only, as a non-extractable CryptoKey, and is dropped on lock or
 *   when the tab closes. Plaintext secrets are opened just before each request and are never stored.
 *
 * Not covered: code running inside this page while the vault is unlocked.
 */
import { argon2idAsync } from '@noble/hashes/argon2.js';

export interface Sealed { readonly iv: string; readonly ct: string }
export interface PasskeyWrap { readonly id: string; readonly salt: string; readonly wrapped: Sealed; readonly created: number }
export type LockAfter = 'tab' | '15m' | '1h';
export interface KdfParams { readonly m: number; readonly t: number; readonly p: number }
/** A passphrase vault: the vault key wrapped under the passphrase (and any passkeys). */
export interface PassphraseVaultFile {
  readonly v: 1;
  readonly salt: string;
  readonly kdf: KdfParams;
  readonly wrapped: Sealed;
  readonly passkeys: readonly PasskeyWrap[];
  readonly lockAfter: LockAfter;
}
/** A keystore vault: the vault key is with the system keystore, so nothing of it is stored here. */
export interface KeystoreVaultFile { readonly v: 2; readonly keystore: true }
export type VaultFile = PassphraseVaultFile | KeystoreVaultFile;
export type VaultState = 'off' | 'locked' | 'unlocked';
export type VaultMode = 'passphrase' | 'keystore';

/** The system keystore's side (the desktop app's preload, apps/desktop/keystore.cjs): it keeps one 32-byte key. */
export interface SystemKeystore {
  available(): Promise<boolean>;
  /** Keep the key (base64). */
  save(key: string): Promise<unknown>;
  /** The kept key (base64), or null when there is none. Rejects when the keystore cannot unseal it. */
  open(): Promise<string | null>;
  remove(): Promise<unknown>;
}
const isKeystore = (f: VaultFile | null): f is KeystoreVaultFile => !!f && 'keystore' in f && f.keystore === true;

/** Where the vault file lives (localStorage in the studio, a variable in tests). */
export interface VaultStorage { read(): VaultFile | null; write(f: VaultFile | null): void }

/** The passkey's side, so the studio uses WebAuthn and tests a stand-in. */
export interface PasskeyAuthenticator {
  /** Create a passkey; returns its id and, when the authenticator gives it at creation, the PRF output. */
  create(salt: Uint8Array): Promise<{ id: string; prf: Uint8Array | null }>;
  /** Ask any of these passkeys; returns which one answered and its PRF output for its salt. */
  get(allowed: readonly { id: string; salt: Uint8Array }[]): Promise<{ id: string; prf: Uint8Array }>;
}

export class VaultError extends Error {}

export const DEFAULT_KDF: KdfParams = { m: 65536, t: 3, p: 1 };
const AAD_VAULT = 'wubl vault key v1';
const HKDF_INFO = 'wubl vault passkey v1';
const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64 = (b: Uint8Array): string => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
export const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));
const buf = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

async function aesKey(raw: Uint8Array, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', buf(raw), { name: 'AES-GCM', length: 256 }, false, usages);
}
async function sealWith(key: CryptoKey, data: Uint8Array, aad: string): Promise<Sealed> {
  const iv = rand(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, buf(data)));
  return { iv: b64(iv), ct: b64(ct) };
}
async function openWith(key: CryptoKey, s: Sealed, aad: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.iv), additionalData: enc.encode(aad) }, key, unb64(s.ct)));
}
async function passphraseKey(pass: string, salt: string, kdf: KdfParams): Promise<CryptoKey> {
  const raw = await argon2idAsync(enc.encode(pass.normalize('NFKC')), unb64(salt), { ...kdf, dkLen: 32, asyncTick: 20 });
  try { return await aesKey(raw, ['encrypt', 'decrypt']); } finally { raw.fill(0); }
}
async function prfKey(prf: Uint8Array, salt: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', buf(prf), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: unb64(salt), info: enc.encode(HKDF_INFO) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export class Vault {
  private key: CryptoKey | null = null;
  /** The system keystore, once `start` found a usable one. */
  private system: SystemKeystore | null = null;
  private readonly listeners = new Set<() => void>();
  /** The keystore vault's key could not be read back from the system keystore, and why. */
  unavailable: string | null = null;
  /** Set when a passphrase vault was moved into the system keystore in this session. */
  moved = false;

  constructor(private readonly storage: VaultStorage, private readonly kdf: KdfParams = DEFAULT_KDF) {}

  get file(): VaultFile | null { return this.storage.read(); }
  get state(): VaultState { return !this.file ? 'off' : this.key ? 'unlocked' : 'locked'; }
  /** How the vault key is kept: by the system keystore (nothing to type), or wrapped under a passphrase. */
  get mode(): VaultMode { return isKeystore(this.file) || (!this.file && this.system) ? 'keystore' : 'passphrase'; }
  /** A passphrase vault on a computer with a system keystore: the next unlock moves it there. */
  get moving(): boolean { return !!this.system && !!this.file && !isKeystore(this.file); }
  get passkeys(): number { const f = this.file; return f && !isKeystore(f) ? f.passkeys.length : 0; }
  get lockAfter(): LockAfter { const f = this.file; return f && !isKeystore(f) ? f.lockAfter : 'tab'; }

  /** Call `fn` after every change of state (set up, unlocked, locked, moved, reset). Returns the unsubscribe. */
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private changed(): void { for (const fn of [...this.listeners]) { try { fn(); } catch { /* a listener's own trouble */ } } }

  /**
   * Meet the system keystore, once at startup. Where there is a usable one the vault key lives there: a new vault is
   * made and opened without asking anything, and an existing keystore vault is opened. A passphrase vault stays
   * locked: its next `unlock` moves it. Without a usable keystore nothing changes (the passphrase vault, as before).
   */
  async start(system: SystemKeystore | null): Promise<void> {
    this.unavailable = null;
    const f = this.file;
    let usable = false;
    try { usable = !!system && await system.available(); } catch { usable = false; }
    if (!system || !usable) {
      if (isKeystore(f) && !this.key) this.unavailable = 'this computer’s keystore is not available';
      this.changed();
      return;
    }
    this.system = system;
    try {
      if (f && !isKeystore(f)) return;
      const kept = await system.open();
      if (kept) {
        // Also the way back when the studio's own storage was cleared but the keystore still has the key.
        const raw = unb64(kept);
        try { this.key = await aesKey(raw, ['encrypt', 'decrypt']); } finally { raw.fill(0); }
        if (!f) this.storage.write({ v: 2, keystore: true });
      } else if (!f) {
        const raw = rand(32);
        try { await this.keep(raw); this.key = await aesKey(raw, ['encrypt', 'decrypt']); } finally { raw.fill(0); }
        this.storage.write({ v: 2, keystore: true });
      } else this.unavailable = 'this computer’s keystore no longer has the key';
    } catch (e) {
      this.key = null;
      if (isKeystore(f)) this.unavailable = e instanceof Error ? e.message : String(e);
      else this.system = null; // could not make a keystore vault: the passphrase vault remains possible
    } finally { this.changed(); }
  }

  /** Seal the vault key in the system keystore and read it back: only a key that comes back the same counts as kept. */
  private async keep(raw: Uint8Array): Promise<void> {
    const system = this.system;
    if (!system) throw new VaultError('no system keystore');
    const text = b64(raw);
    await system.save(text);
    if ((await system.open()) !== text) throw new VaultError('the system keystore did not keep the key');
  }

  /** Move a passphrase vault (just unlocked: `raw` is its key) into the system keystore. Its sealed secrets stay valid. */
  private async move(raw: Uint8Array): Promise<void> {
    if (!this.moving) return;
    try { await this.keep(raw); } catch { return; } // the keystore failed: stay a passphrase vault, unlocked
    this.storage.write({ v: 2, keystore: true });
    this.moved = true;
  }

  /** Turn the vault on with a new passphrase (and optionally a passkey). Leaves it unlocked. */
  async setup(pass: string, opts: { lockAfter?: LockAfter; passkey?: PasskeyAuthenticator } = {}): Promise<void> {
    if (this.file) throw new VaultError('the vault is already set up');
    if (pass.length < 8) throw new VaultError('use at least 8 characters');
    const raw = rand(32);
    try {
      const salt = b64(rand(16));
      const wrapped = await sealWith(await passphraseKey(pass, salt, this.kdf), raw, AAD_VAULT);
      const passkeys = opts.passkey ? [await this.wrapForPasskey(raw, opts.passkey)] : [];
      this.storage.write({ v: 1, salt, kdf: this.kdf, wrapped, passkeys, lockAfter: opts.lockAfter ?? 'tab' });
      this.key = await aesKey(raw, ['encrypt', 'decrypt']);
    } finally { raw.fill(0); this.changed(); }
  }

  async unlock(pass: string): Promise<void> {
    const f = this.need();
    const raw = await this.unwrapWithPassphrase(f, pass);
    try { this.key = await aesKey(raw, ['encrypt', 'decrypt']); await this.move(raw); } finally { raw.fill(0); this.changed(); }
  }

  async unlockWithPasskey(auth: PasskeyAuthenticator): Promise<void> {
    const f = this.need();
    if (!f.passkeys.length) throw new VaultError('no passkey has been added');
    const got = await auth.get(f.passkeys.map((p) => ({ id: p.id, salt: unb64(p.salt) })));
    const wrap = f.passkeys.find((p) => p.id === got.id);
    if (!wrap) throw new VaultError('that passkey is not one of this vault’s');
    let raw: Uint8Array;
    try { raw = await openWith(await prfKey(got.prf, wrap.salt), wrap.wrapped, AAD_VAULT); }
    catch { throw new VaultError('that passkey could not unlock the keys'); }
    try { this.key = await aesKey(raw, ['encrypt', 'decrypt']); await this.move(raw); } finally { raw.fill(0); got.prf.fill(0); this.changed(); }
  }

  /** Adding a passkey needs the passphrase: the unlocked vault key cannot be read back out of memory. */
  async addPasskey(pass: string, auth: PasskeyAuthenticator): Promise<void> {
    const f = this.need();
    const raw = await this.unwrapWithPassphrase(f, pass);
    try { this.storage.write({ ...f, passkeys: [...f.passkeys, await this.wrapForPasskey(raw, auth)] }); } finally { raw.fill(0); this.changed(); }
  }

  async changePassphrase(old: string, next: string): Promise<void> {
    if (next.length < 8) throw new VaultError('use at least 8 characters');
    const f = this.need();
    const raw = await this.unwrapWithPassphrase(f, old);
    try {
      const salt = b64(rand(16));
      this.storage.write({ ...f, salt, kdf: this.kdf, wrapped: await sealWith(await passphraseKey(next, salt, this.kdf), raw, AAD_VAULT) });
    } finally { raw.fill(0); }
  }

  setLockAfter(lockAfter: LockAfter): void { const f = this.need(); this.storage.write({ ...f, lockAfter }); this.changed(); }

  /** Drop the vault key from memory. A keystore vault has nothing to lock with: it stays open. */
  lock(): void { if (isKeystore(this.file)) return; this.key = null; this.changed(); }

  /**
   * Forget the vault. Every sealed secret becomes unreadable: the caller deletes them. Where there is a system
   * keystore a new, empty keystore vault takes its place at once.
   */
  async reset(): Promise<void> {
    this.key = null; this.moved = false;
    this.storage.write(null);
    const system = this.system;
    this.changed();
    if (!system) return;
    try { await system.remove(); } catch { /* a new key replaces it below */ }
    await this.start(system);
  }

  async seal(aad: string, text: string): Promise<Sealed> {
    if (!this.key) throw new VaultError('the keys are locked');
    return sealWith(this.key, enc.encode(text), aad);
  }

  async open(aad: string, s: Sealed): Promise<string> {
    if (!this.key) throw new VaultError('the keys are locked');
    try { return dec.decode(await openWith(this.key, s, aad)); } catch { throw new VaultError('a key could not be decrypted'); }
  }

  private need(): PassphraseVaultFile {
    const f = this.file;
    if (!f) throw new VaultError('the vault is not set up');
    if (isKeystore(f)) throw new VaultError('these keys are kept by this computer’s keystore: there is no passphrase');
    return f;
  }

  private async unwrapWithPassphrase(f: PassphraseVaultFile, pass: string): Promise<Uint8Array> {
    try { return await openWith(await passphraseKey(pass, f.salt, f.kdf), f.wrapped, AAD_VAULT); }
    catch { throw new VaultError('wrong passphrase'); }
  }

  private async wrapForPasskey(raw: Uint8Array, auth: PasskeyAuthenticator): Promise<PasskeyWrap> {
    const salt = rand(32);
    const made = await auth.create(salt);
    // Some authenticators only evaluate PRF on an assertion: ask once more for this passkey.
    const prf = made.prf ?? (await auth.get([{ id: made.id, salt }])).prf;
    try {
      const s = b64(salt);
      return { id: made.id, salt: s, wrapped: await sealWith(await prfKey(prf, s), raw, AAD_VAULT), created: Date.now() };
    } finally { prf.fill(0); }
  }
}

/** localStorage-backed vault file. */
export const localVaultStorage = (key = 'wubl.vault'): VaultStorage => ({
  read() { try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as VaultFile) : null; } catch { return null; } },
  write(f) { if (f) localStorage.setItem(key, JSON.stringify(f)); else localStorage.removeItem(key); },
});

const b64url = (b: Uint8Array): string => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string): Uint8Array<ArrayBuffer> => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));

/** Whether this browser can offer passkey unlock (WebAuthn with the PRF extension). */
export async function passkeysAvailable(): Promise<boolean> {
  if (typeof PublicKeyCredential === 'undefined' || !window.isSecureContext) return false;
  const caps = (PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities;
  if (caps) { try { const c = await caps(); if ('extension:prf' in c) return !!c['extension:prf']; } catch { /* fall through */ } }
  return true;
}

interface PrfResults { enabled?: boolean; results?: { first?: ArrayBuffer } }
const prfOf = (c: PublicKeyCredential): PrfResults | undefined => (c.getClientExtensionResults() as { prf?: PrfResults }).prf;

/** WebAuthn passkeys with the PRF extension: the passkey's secret never leaves the authenticator. */
export const webAuthn: PasskeyAuthenticator = {
  async create(salt) {
    const cred = await navigator.credentials.create({ publicKey: {
      rp: { name: 'wubl' },
      user: { id: rand(16), name: 'wubl keys', displayName: 'wubl keys' },
      challenge: rand(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      extensions: { prf: { eval: { first: buf(salt) } } } as AuthenticationExtensionsClientInputs,
    } }) as PublicKeyCredential | null;
    if (!cred) throw new VaultError('no passkey was made');
    const prf = prfOf(cred);
    if (prf?.enabled === false) throw new VaultError('this passkey cannot unlock keys (no PRF support)');
    return { id: b64url(new Uint8Array(cred.rawId)), prf: prf?.results?.first ? new Uint8Array(prf.results.first) : null };
  },
  async get(allowed) {
    const cred = await navigator.credentials.get({ publicKey: {
      challenge: rand(32),
      allowCredentials: allowed.map((a) => ({ type: 'public-key' as const, id: unb64url(a.id) })),
      userVerification: 'required',
      extensions: { prf: { evalByCredential: Object.fromEntries(allowed.map((a) => [a.id, { first: buf(a.salt) }])) } } as AuthenticationExtensionsClientInputs,
    } }) as PublicKeyCredential | null;
    if (!cred) throw new VaultError('no passkey answered');
    const first = prfOf(cred)?.results?.first;
    if (!first) throw new VaultError('this passkey cannot unlock keys (no PRF support)');
    return { id: b64url(new Uint8Array(cred.rawId)), prf: new Uint8Array(first) };
  },
};
