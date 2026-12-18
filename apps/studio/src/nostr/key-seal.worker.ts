/// <reference lib="webworker" />
/** One scrypt per message, then the caller ends this worker. */
import { decrypt, encrypt } from 'nostr-tools/nip49';
self.onmessage = (e: MessageEvent<{ key: Uint8Array | string; password: string }>) => {
  const { key, password } = e.data;
  try { self.postMessage({ ok: typeof key === 'string' ? decrypt(key, password) : encrypt(key, password) }); }
  catch (x) { self.postMessage({ error: x instanceof Error ? x.message : String(x) }); }
};
