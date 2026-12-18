/**
 * A key sealed with a passphrase (NIP-49). Its scrypt takes about a quarter of a second, which is an audible gap when
 * the main thread does it while music plays, so it runs in a worker.
 */
import { decrypt, encrypt } from 'nostr-tools/nip49';

async function run<T>(key: Uint8Array | string, password: string, here: () => T): Promise<T> {
  if (typeof Worker === 'undefined') return here();
  const w = new (await import('./key-seal.worker.ts?worker')).default();
  try {
    return await new Promise<T>((ok, no) => {
      w.onmessage = (e: MessageEvent<{ ok?: T; error?: string }>) => e.data.error === undefined ? ok(e.data.ok!) : no(new Error(e.data.error));
      w.onerror = () => { try { ok(here()); } catch (e) { no(e); } };
      w.postMessage({ key, password });
    });
  } finally { w.terminate(); }
}
export const sealKey = (key: Uint8Array, password: string): Promise<string> => run(key, password, () => encrypt(key, password));
export const openKey = (sealed: string, password: string): Promise<Uint8Array> => run(sealed, password, () => decrypt(sealed, password));

type Sealed = { unlock(password: string): Promise<void>; signer?: { ncryptsec?: string; key?: Uint8Array | null; unlockPromise?: { resolve(): void } } };
/** Unlock a passphrase account as its own `unlock` does, with the scrypt in the worker. */
export async function unlockAccount(account: Sealed, password: string): Promise<void> {
  const s = account.signer;
  if (!s?.ncryptsec || s.key) return account.unlock(password);
  s.key = await openKey(s.ncryptsec, password);
  s.unlockPromise?.resolve();
  s.unlockPromise = undefined;
}
