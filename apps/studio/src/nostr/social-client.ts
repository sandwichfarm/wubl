/** Starts an account's Nostr session (social.ts) in a worker of its own and returns its calls. */
import type { NostrSettings, RelayIO } from '@wubl/nostr';
import { remote, type Port, type Remote } from './port.ts';
import SocialWorker from './social.worker.ts?worker';
import { engineWorker } from '@wubl/engine/worker';
import type { BlossomClient } from './blossom.ts';
import type { Social } from './social.ts';

export type SocialSession = Omit<Remote<Social>, 'close'> & { close(): void };

function desktopRelay(owner: string | null) {
  if (typeof window === 'undefined' || !('wublRelay' in window) || window.wublRelay !== true) return;
  const data = new MessageChannel(), lifetime = new MessageChannel();
  window.postMessage({ type: 'wubl.relay.attach', owner }, window.location.origin, [data.port2, lifetime.port2]);
  return {
    port: data.port1,
    close() {
      lifetime.port1.postMessage(null);
      lifetime.port1.close();
    },
  };
}

type SessionOptions = { owner: string | null; settings?: Partial<NostrSettings>; blossom?: { stallMs?: number } };

export async function openSocial(options: SessionOptions): Promise<SocialSession> {
  let worker: Worker | undefined;
  let relay: ReturnType<typeof desktopRelay>;
  try {
    const w = worker = engineWorker(new SocialWorker({ name: 'wubl-social' }));
    const waitFor = (signal: string) => new Promise<void>((ok, no) => {
      w.onmessage = e => { if (e.data === signal) ok(); };
      w.onerror = (e) => no(new Error(e.message || 'the worker did not start'));
    });
    // A module worker can dispatch messages while its Wasm imports are still awaiting
    // initialization. Transfer the only endpoint once its handler is installed.
    await waitFor('listening');
    relay = desktopRelay(options.owner);
    const ready = waitFor('ready');
    w.postMessage(options, relay ? [relay.port] : []);
    await ready;
    w.onerror = (e) => console.error('[wubl] social worker', e.message);
    const { api, close } = remote<Social>(w as unknown as Port);
    const end = () => { relay?.close(); w.terminate(); close('The Nostr session is closed'); };
    return new Proxy(api, { get: (t, k) => k === 'close' ? end : Reflect.get(t, k) }) as unknown as SocialSession;
  } catch (e) {
    relay?.close();
    worker?.terminate();
    // No workers here: the same session in this thread still works, but reading a lot can interrupt playback.
    console.warn('[wubl] social features run on the main thread:', e instanceof Error ? e.message : e);
    return openLocal(options);
  }
}

async function openLocal(options: SessionOptions): Promise<SocialSession> {
  const { social } = await import('./social.ts');
  const local = desktopRelay(options.owner);
  let io: RelayIO | undefined;
  const release = () => { local?.close(); io?.close?.(); };
  try {
    io = local ? (await import('./social-relay.ts')).relayIO(local.port) : undefined;
    const s = social({ ...options, io });
    const end = () => { try { s.close(); } finally { release(); } };
    return new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'close' ? end
      : async (...a: unknown[]) => (s[k as keyof Social] as (...a: unknown[]) => unknown)(...a) }) as unknown as SocialSession;
  } catch (error) {
    release();
    throw error;
  }
}

/** Blossom through the session: a file goes over 1 MB at a time, then uploads from there. */
export function sessionBlossom(s: Pick<SocialSession, 'hasBlob' | 'part' | 'drop' | 'upload'>, partBytes = 1 << 20): BlossomClient {
  return {
    has: (server, sha, signal) => s.hasBlob(server, sha, signal),
    async upload(server, bytes, sha, mime, permit, signal, onProgress) {
      const id = crypto.randomUUID();
      try {
        for (let at = 0; at === 0 || at < bytes.byteLength; at += partBytes) {
          signal?.throwIfAborted();
          await s.part(id, bytes.byteLength, at, bytes.slice(at, at + partBytes));
        }
        return await s.upload(server, id, sha, mime, permit, signal, onProgress);
      } catch (e) { void s.drop(id).catch(() => {}); throw e; }
    },
  };
}
