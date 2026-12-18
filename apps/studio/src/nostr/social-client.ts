/** Starts an account's Nostr session (social.ts) in a worker of its own and returns its calls. */
import type { NostrSettings } from '@wubl/nostr';
import { remote, type Port, type Remote } from './port.ts';
import SocialWorker from './social.worker.ts?worker';
import type { BlossomClient } from './blossom.ts';
import type { Social } from './social.ts';

export type SocialSession = Omit<Remote<Social>, 'close'> & { close(): void };

export async function openSocial(options: { owner: string | null; settings?: Partial<NostrSettings>; blossom?: { stallMs?: number } }): Promise<SocialSession> {
  let worker: Worker | undefined;
  try {
    const w = worker = new SocialWorker();
    await new Promise<void>((ok, no) => { w.onmessage = () => ok(); w.onerror = (e) => no(new Error(e.message || 'the worker did not start')); w.postMessage(options); });
    w.onerror = (e) => console.error('[wubl] social worker', e.message);
    const { api, close } = remote<Social>(w as unknown as Port);
    const end = () => { w.terminate(); close('The Nostr session is closed'); };
    return new Proxy(api, { get: (t, k) => k === 'close' ? end : Reflect.get(t, k) }) as unknown as SocialSession;
  } catch (e) {
    worker?.terminate();
    // No workers here: the same session in this thread still works, but reading a lot can interrupt playback.
    console.warn('[wubl] social features run on the main thread:', e instanceof Error ? e.message : e);
    const s = (await import('./social.ts')).social(options);
    return new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'close' ? () => s.close()
      : async (...a: unknown[]) => (s[k as keyof Social] as (...a: unknown[]) => unknown)(...a) }) as unknown as SocialSession;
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
