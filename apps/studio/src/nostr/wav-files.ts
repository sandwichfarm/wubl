/**
 * Samples as the WAV files a song publishes, made in a worker: encoding and hashing a two-minute take in the main
 * thread is an audible gap. Null when the store does not have it (or there are no workers): the caller does it here.
 */
import { remote, type Port, type Remote } from './port.ts';
import type { WavApi } from './wav.worker.ts';
import { engineWorker } from '@wubl/engine/worker';

let api: Promise<Remote<WavApi> | null> | undefined;
const worker = () => api ??= (async () => {
  if (typeof Worker === 'undefined') return null;
  const { default: WavWorker } = await import('./wav.worker.ts?worker');
  const w = engineWorker(new WavWorker({ name: 'wubl-wav' }));
  const { api: calls, close } = remote<WavApi>(w as unknown as Port);
  w.onerror = (e) => { close(e.message || 'the worker failed'); w.terminate(); api = Promise.resolve(null); };
  return calls;
})();
export const measureWav = async (id: string, license: string) => (await worker())?.measure(id, license).catch(() => null) ?? null;
export const wavBytes = async (id: string, license: string) => (await worker())?.bytes(id, license).catch(() => null) ?? null;
