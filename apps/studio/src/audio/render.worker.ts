/// <reference lib="webworker" />
import { runRenderJob, type RenderJob, type RenderReply } from './render-job.ts';

self.onmessage = async ({ data }: MessageEvent<RenderJob>) => {
  try {
    self.postMessage(await runRenderJob(data));
  } catch (error) {
    self.postMessage({ kind: 'error', error: error instanceof Error ? error.message : String(error) } satisfies RenderReply);
  }
};

// The caller can still fall back until it transfers the job's audio.
self.postMessage({ kind: 'ready' } satisfies RenderReply);
