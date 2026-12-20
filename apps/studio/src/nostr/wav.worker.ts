/// <reference lib="webworker" />
/** A stored sample as its published WAV. Measure its peaks while the PCM is already in this worker. */
import { bytesToHex } from '@noble/hashes/utils.js';
import { encodeWav, SAMPLE_RATE } from '@wubl/engine';
import { evictSample, getSample } from '../samples.ts';
import { expose, type Port } from './port.ts';
import { wavePreview } from './preview-hints.ts';

const read = async (id: string) => {
  const pcm = await getSample(id);
  evictSample(id);
  return pcm;
};
const api = {
  async measure(id: string) {
    const pcm = await read(id);
    if (!pcm) return null;
    const preview = wavePreview(pcm), b = encodeWav(pcm, SAMPLE_RATE, 'f32');
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>));
    return { sha256: bytesToHex(d), size: b.byteLength, preview };
  },
  async bytes(id: string) {
    const pcm = await read(id);
    return pcm && encodeWav(pcm, SAMPLE_RATE, 'f32');
  },
};
export type WavApi = typeof api;
expose(self as unknown as Port, api);
