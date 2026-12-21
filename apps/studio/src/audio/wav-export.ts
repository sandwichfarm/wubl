import { encodeRender } from './render-worker.ts';
import type { ExportOpts, RenderWhat, Studio } from './studio.ts';

interface WavExport {
  what: RenderWhat;
  tailSeconds: number;
  onProgress?: (p: number) => void;
  outs: readonly (ReadonlySet<number> | null)[];
  opts: ExportOpts;
}

/** Mix all outputs together, then give the worker one file at a time once the live modules are free. */
export async function exportWavs(studio: Pick<Studio, 'renderBuffers'>, job: WavExport): Promise<Blob[]> {
  const { what, tailSeconds, onProgress, outs, opts } = job;
  const taps = outs.map(only => ({ only, tap: 'master' as const }));
  const result = await studio.renderBuffers(what, tailSeconds, taps, onProgress, { ...opts, allowMissing: opts.allowMissing ?? [] });
  if (result.skipped.length) opts.onMissing?.(result.skipped);
  const files: Blob[] = [];
  for (const pcm of result.pcm) files.push(await encodeRender(pcm, result.sampleRate, opts.signal));
  return files;
}
