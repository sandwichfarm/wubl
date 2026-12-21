/** mix-encode.ts in a worker when there is one, else here (tests, old browsers). */
import { remote, type Port, type Remote } from './port.ts';
import type { MixApi } from './mix.worker.ts';
import * as here from './mix-encode.ts';

let api: Promise<Remote<MixApi> | null> | undefined;
const worker = () => api ??= (async () => {
  if (typeof Worker === 'undefined') return null;
  const w = new (await import('./mix.worker.ts?worker')).default();
  const { api: calls, close } = remote<MixApi>(w as unknown as Port);
  w.onerror = (e) => { close(e.message || 'the worker failed'); w.terminate(); api = Promise.resolve(null); };
  return calls;
})();

export async function mixFiles(wav: Uint8Array, mp3: boolean): ReturnType<typeof here.mixFiles> {
  const w = await worker();
  return w ? w.mixFiles(wav, mp3) : here.mixFiles(wav, mp3);
}
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const w = await worker();
  return w ? w.sha256Hex(bytes) : here.sha256Hex(bytes);
}
