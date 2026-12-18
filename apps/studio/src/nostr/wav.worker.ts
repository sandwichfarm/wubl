/// <reference lib="webworker" />
/** A stored sample as its published WAV, read from the sample store here: its hash and size, or its bytes. */
import { encodeWav, SAMPLE_RATE } from '@wubl/engine';
import { evictSample, getSample } from '../samples.ts';
import { expose, type Port } from './port.ts';

const read = async (id: string) => {
  const pcm = await getSample(id);
  evictSample(id);
  return pcm && encodeWav(pcm, SAMPLE_RATE, 'f32');
};
const api = {
  async measure(id: string) {
    const b = await read(id);
    if (!b) return null;
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>));
    return { sha256: Array.from(d, (x) => x.toString(16).padStart(2, '0')).join(''), size: b.byteLength };
  },
  bytes: read,
};
export type WavApi = typeof api;
expose(self as unknown as Port, api);
