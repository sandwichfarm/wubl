/** Starts an account's Nostr session (social.ts) in a worker of its own and returns its calls. */
import type { NostrSettings } from '@wubl/nostr';
import { remote, type Port, type Remote } from './port.ts';
import SocialWorker from './social.worker.ts?worker';
import type { Social } from './social.ts';

export type SocialSession = Omit<Remote<Social>, 'close'> & { close(): void };

export async function openSocial(options: { owner: string | null; settings?: Partial<NostrSettings> }): Promise<SocialSession> {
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
