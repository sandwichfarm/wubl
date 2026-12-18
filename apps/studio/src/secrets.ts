/**
 * The studio's one place for secrets. Everything that must not be readable at rest goes through this vault: API keys
 * (agent/connections.ts), the ChatGPT sign-in (agent/state.svelte.ts), sound provider keys (sound/studio.svelte.ts)
 * and a nostr key kept on this computer (nostr/signin.ts). All of them are kept the same way: sealed under the vault
 * key, which the desktop app's system keystore holds, or which a passphrase unwraps where there is no keystore.
 */
import { localVaultStorage, Vault, type Sealed, type SystemKeystore } from './agent/vault.ts';

/** Nostr keys from before the vault held them: one sealed file per pubkey in the desktop app (read and removed only). */
export interface LegacyKeys { open(pubkey: string): Promise<string | null>; remove(pubkey: string): Promise<unknown> }

declare global { interface Window { wublKeystore?: SystemKeystore & { legacy?: LegacyKeys } } }

export const vault = new Vault(localVaultStorage());

const bridge = (): (SystemKeystore & { legacy?: LegacyKeys }) | null => (typeof window !== 'undefined' ? window.wublKeystore ?? null : null);

let started: Promise<void> | null = null;
/** Open the vault with the system keystore when there is one (once: later calls wait for the same start). */
export function startVault(): Promise<void> { return (started ??= vault.start(bridge())); }

/** A nostr key kept on this computer, by pubkey. Sealed by the vault like every other secret. */
export interface KeyStore {
  /**
   * The vault is not open: nothing can be saved, and `pubkey`'s key cannot be opened, until `unlock`. A key still in
   * the desktop app's own file from before is not locked: the system keystore opens it without the vault.
   */
  locked(pubkey?: string): boolean;
  /** Why it is locked: the vault waits for its passphrase, or the system keystore did not give the vault key. */
  lockedBy(): 'passphrase' | 'keystore' | null;
  unlock(passphrase: string): Promise<void>;
  save(pubkey: string, secretHex: string): Promise<void>;
  /** The secret for pubkey as hex, or null when none is kept. */
  open(pubkey: string): Promise<string | null>;
  remove(pubkey: string): Promise<void>;
  /** Call `fn` when `locked` may have changed. */
  subscribe(fn: () => void): () => void;
}

export interface KeyStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

const NOSTR = 'wubl.vault.nostr';
const HEX64 = /^[0-9a-f]{64}$/;
const aad = (pubkey: string): string => `nostr:${pubkey}`;

/**
 * Nostr keys in the vault: `storage` holds only what the vault sealed. A key the desktop app kept in its own file
 * before (`legacy`) is moved in the first time it is opened while the vault is open, and its file removed. Until
 * then (a passphrase vault waiting for its last unlock) it is served from that file, so the signer asks nothing new.
 */
export function vaultKeys(v: Vault, storage: KeyStorage, legacy: LegacyKeys | null = null): KeyStore {
  const read = (): Record<string, Sealed> => { try { return JSON.parse(storage.getItem(NOSTR) ?? '{}') as Record<string, Sealed>; } catch { return {}; } };
  const write = (m: Record<string, Sealed>): void => { if (Object.keys(m).length) storage.setItem(NOSTR, JSON.stringify(m)); else storage.removeItem(NOSTR); };
  const check = (pubkey: string): void => { if (!HEX64.test(pubkey)) throw new Error('Invalid pubkey'); };
  const save = async (pubkey: string, secretHex: string): Promise<void> => {
    check(pubkey);
    if (!HEX64.test(secretHex)) throw new Error('Invalid secret');
    write({ ...read(), [pubkey]: await v.seal(aad(pubkey), secretHex) });
  };
  return {
    locked: (pubkey) => v.state !== 'unlocked' && !(pubkey && legacy && !read()[pubkey]),
    lockedBy: () => (v.state === 'unlocked' ? null : v.mode === 'keystore' ? 'keystore' : 'passphrase'),
    unlock: (passphrase) => v.unlock(passphrase),
    save,
    async open(pubkey) {
      check(pubkey);
      const sealed = read()[pubkey];
      if (sealed) return v.open(aad(pubkey), sealed);
      const old = legacy ? await legacy.open(pubkey) : null;
      if (old && v.state === 'unlocked') {
        await save(pubkey, old);
        try { await legacy!.remove(pubkey); } catch { /* the sealed copy is what counts from now on */ }
      }
      return old;
    },
    async remove(pubkey) {
      check(pubkey);
      const { [pubkey]: _gone, ...rest } = read();
      write(rest);
      try { await legacy?.remove(pubkey); } catch { /* nothing kept there */ }
    },
    subscribe: (fn) => v.subscribe(fn),
  };
}

/** The studio's nostr key store (desktop: old key files are moved in). */
export const nostrKeys = (): KeyStore => vaultKeys(vault, localStorage, bridge()?.legacy ?? null);

/** The vault was reset: what it sealed for nostr cannot be opened any more. */
export function dropNostrKeys(storage: KeyStorage = localStorage): void { storage.removeItem(NOSTR); }
/** How many nostr keys the vault holds. */
export function nostrKeyCount(storage: KeyStorage = localStorage): number { try { return Object.keys(JSON.parse(storage.getItem(NOSTR) ?? '{}') as object).length; } catch { return 0; } }
