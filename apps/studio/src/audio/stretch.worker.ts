/// <reference lib="webworker" />
/**
 * Time-stretch off the main thread: the engine's offline WSOLA `stretch`, then
 * the content address of the result. One job per message.
 */
export {};

interface Job { readonly job: number; readonly pcm: Float32Array; readonly ratio: number }

// Subscribe before loading Wasm. Messages sent while a static import awaited
// initialization would otherwise arrive before this handler was registered.
self.onmessage = async (e: MessageEvent<Job>) => {
  const { job, pcm, ratio } = e.data;
  try {
    const { sampleId, stretch } = await import('@wubl/engine/audio');
    const out = stretch(pcm, ratio);
    const id = await sampleId(out);
    self.postMessage({ job, pcm: out, id }, [out.buffer]);
  } catch (err) {
    self.postMessage({ job, error: err instanceof Error ? err.message : String(err) });
  }
};
