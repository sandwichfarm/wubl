/// <reference lib="webworker" />
/** A stored sample as its published WAV (its licence in INFO). Measure its peaks while the PCM is already in this worker. */
import { bytesToHex } from '@noble/hashes/utils.js';
import { expose, type Port } from './port.ts';
import { wavePreview } from './preview-hints.ts';

// Expose the port immediately. A message can arrive while a cold worker fetches Wasm.
const read = async (id: string, license: string) => {
  const [{ evictSample, getSample }, { licensedWav }] = await Promise.all([
    import('../samples.ts'), import('../licenses/wav.ts'),
  ]);
  const pcm = await getSample(id);
  evictSample(id);
  return pcm && { pcm, bytes: licensedWav(pcm, license) };
};
const api = {
  async measure(id: string, license: string) {
    const sample = await read(id, license);
    if (!sample) return null;
    const preview = wavePreview(sample.pcm), b = sample.bytes;
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>));
    return { sha256: bytesToHex(d), size: b.byteLength, preview };
  },
  async bytes(id: string, license: string) {
    const sample = await read(id, license);
    return sample && sample.bytes;
  },
};
export type WavApi = typeof api;
expose(self as unknown as Port, api);
