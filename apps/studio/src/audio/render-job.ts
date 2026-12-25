/** The worker and the fallback run the very same analysis and dithered encoder. */
import { wavParts } from '@wubl/engine';
import { makeAttachment, type AttachmentInput } from '../analysis/render-attachment.ts';
import { readAudio, type ReadingInput } from '../analysis/render-readings.ts';
import { summariseFresh, type Summary, type SummaryInput } from '../analysis/render-summary.ts';

export type RenderJob =
  | { kind: 'analyse'; input: SummaryInput }
  | { kind: 'read'; input: ReadingInput }
  | { kind: 'attachment'; input: AttachmentInput }
  | { kind: 'encode'; pcm: Float32Array; sampleRate: number };

type Result =
  | { kind: 'analyse'; summary: Summary }
  | { kind: 'read'; reading: object }
  | { kind: 'attachment'; data: string }
  | { kind: 'encode'; blob: Blob };
export type RenderReply = Result | { kind: 'ready' } | { kind: 'error'; error: string };

export async function runRenderJob(job: RenderJob, pause?: () => Promise<void>): Promise<Result> {
  if (job.kind === 'analyse') return { kind: job.kind, summary: summariseFresh(job.input) };
  if (job.kind === 'read') return { kind: job.kind, reading: readAudio(job.input) };
  if (job.kind === 'attachment') return { kind: job.kind, data: await makeAttachment(job.input) };
  // Making the Blob here also keeps the browser's immutable copy off the UI thread.
  const parts: ArrayBuffer[] = [];
  let started = performance.now();
  for (const bytes of wavParts(job.pcm, job.sampleRate)) {
    parts.push(bytes);
    if (pause && performance.now() - started >= 3) {
      await pause();
      started = performance.now();
    }
  }
  return { kind: job.kind, blob: new Blob(parts, { type: 'audio/wav' }) };
}
