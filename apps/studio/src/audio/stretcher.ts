/**
 * Runs `stretch` in a Web Worker (one, reused; jobs in order). Falls back to
 * the main thread, after a yield, when workers are unavailable.
 */
import { sampleId, stretch } from '@wubl/engine/audio';
import { engineWorker } from '@wubl/engine/worker';
import StretchWorker from './stretch.worker.ts?worker';

type Done = { pcm: Float32Array; id: string };
let worker: Worker | null = null;
let failed = false;
let seq = 0;
const waiting = new Map<number, { resolve: (d: Done) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (worker || failed) return worker;
  try {
    worker = engineWorker(new StretchWorker({ name: 'wubl-stretch' }));
    worker.onmessage = (e: MessageEvent<{ job: number; pcm?: Float32Array; id?: string; error?: string }>) => {
      const w = waiting.get(e.data.job);
      if (!w) return;
      waiting.delete(e.data.job);
      if (e.data.pcm && e.data.id) w.resolve({ pcm: e.data.pcm, id: e.data.id });
      else w.reject(new Error(e.data.error ?? 'stretch failed'));
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.reject(new Error(e.message || 'stretch worker failed'));
      waiting.clear();
      worker?.terminate();
      worker = null;
      failed = true;
    };
  } catch {
    failed = true;
    worker = null;
  }
  return worker;
}

/** Stretch interleaved stereo 48 kHz PCM by `ratio` (2 = twice as long), keeping pitch; returns the result and its content address. */
export async function stretchPcm(pcm: Float32Array, ratio: number): Promise<Done> {
  const w = getWorker();
  if (!w) {
    await new Promise((r) => setTimeout(r, 0));
    const out = stretch(pcm, ratio);
    return { pcm: out, id: await sampleId(out) };
  }
  const job = ++seq;
  return new Promise<Done>((resolve, reject) => {
    waiting.set(job, { resolve, reject });
    // A copy, transferred: the source stays in the sample cache.
    const copy = pcm.slice();
    w.postMessage({ job, pcm: copy, ratio }, [copy.buffer]);
  });
}
