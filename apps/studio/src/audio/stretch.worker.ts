/// <reference lib="webworker" />
/**
 * Time-stretch off the main thread: the engine's offline WSOLA `stretch`, then
 * the content address of the result. One job per message.
 */
import { sampleId, stretch } from '@wubl/engine';

interface Job { readonly job: number; readonly pcm: Float32Array; readonly ratio: number }
interface Scope { onmessage: ((e: MessageEvent<Job>) => void) | null; postMessage(m: unknown, transfer?: Transferable[]): void }
const scope = self as unknown as Scope;

scope.onmessage = async (e) => {
  const { job, pcm, ratio } = e.data;
  try {
    const out = stretch(pcm, ratio);
    const id = await sampleId(out);
    scope.postMessage({ job, pcm: out, id }, [out.buffer]);
  } catch (err) {
    scope.postMessage({ job, error: err instanceof Error ? err.message : String(err) });
  }
};
