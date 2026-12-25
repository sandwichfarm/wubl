/** One render job at a time. A cancelled job can stop its worker without disturbing anyone else. */
import type { AttachmentInput } from '../analysis/render-attachment.ts';
import type { ReadingInput } from '../analysis/render-readings.ts';
import type { Summary, SummaryInput } from '../analysis/render-summary.ts';
import { runRenderJob, type RenderJob, type RenderReply } from './render-job.ts';
import RenderWorker from './render.worker.ts?worker';
import { engineWorker } from '@wubl/engine/worker';

const waiting = new Set<() => Promise<void>>();
let busy = false;
let worker: Worker | null = null;
let unavailable = false;

async function drain() {
  if (busy) return;
  busy = true;
  for (const run of waiting) {
    waiting.delete(run);
    await run();
  }
  busy = false;
}

function enqueue(job: RenderJob, signal?: AbortSignal): Promise<RenderReply> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const cancel = () => {
      waiting.delete(run);
      reject(signal?.reason);
    };
    const run = async () => {
      try { resolve(await execute(job, signal)); }
      catch (error) { reject(error); }
      finally { signal?.removeEventListener('abort', cancel); }
    };
    signal?.addEventListener('abort', cancel, { once: true });
    waiting.add(run);
    void drain();
  });
}

interface Dispatch { message: RenderJob; buffers: Transferable[] }

/** With no job, wait for the worker script to have loaded before handing it any buffers. */
function exchange(w: Worker, signal?: AbortSignal, job?: Dispatch): Promise<RenderReply> {
  return new Promise((resolve, reject) => {
    const clear = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      w.onmessage = w.onerror = w.onmessageerror = null;
    };
    const fail = (reason: unknown) => {
      clear();
      w.terminate();
      worker = null;
      reject(reason);
    };
    const cancel = () => fail(signal?.reason);
    const timer = job ? undefined : setTimeout(() => fail(new Error('render worker did not start')), 5000);
    signal?.addEventListener('abort', cancel);
    w.onmessage = ({ data }: MessageEvent<RenderReply>) => {
      clear();
      if (data.kind === 'error') reject(new Error(data.error));
      else resolve(data);
    };
    w.onerror = (e) => {
      e.preventDefault();
      fail(new Error(e.message || 'render worker failed'));
    };
    w.onmessageerror = () => fail(new Error('could not read the render worker reply'));
    if (!job) return;
    try { w.postMessage(job.message, job.buffers); }
    catch (error) { fail(error); }
  });
}

async function start(signal?: AbortSignal): Promise<Worker | null> {
  if (worker || unavailable) return worker;
  try {
    worker = engineWorker(new RenderWorker({ name: 'wubl-render' }));
    const reply = await exchange(worker, signal);
    if (reply.kind !== 'ready') throw new Error('render worker was not ready');
    return worker;
  } catch {
    worker?.terminate();
    worker = null;
    signal?.throwIfAborted();
    unavailable = true;
    return null;
  }
}

const yieldToPage = () => globalThis.scheduler?.yield?.() ?? new Promise<void>(resolve => setTimeout(resolve, 0));

/** Ears keeps the render for comparisons. Transfer its copies in one message, but never copy the song in one task. */
async function prepare(job: RenderJob, signal?: AbortSignal): Promise<Dispatch> {
  if (job.kind === 'encode') return { message: job, buffers: [job.pcm.buffer] };
  if (job.kind === 'attachment' && job.input.kind === 'stereo') return { message: job, buffers: [job.input.pcm.buffer] };

  const buffers: Transferable[] = [];
  const chunk = 256 * 1024; // One MiB of Float32 samples.
  let sliceStart = performance.now();
  const copy = async (pcm: Float32Array) => {
    const out = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i += chunk) {
      out.set(pcm.subarray(i, i + chunk), i);
      if (performance.now() - sliceStart >= 3) {
        await yieldToPage();
        signal?.throwIfAborted();
        sliceStart = performance.now();
      }
    }
    buffers.push(out.buffer);
    return out;
  };
  if (job.kind === 'analyse') {
    const master = await copy(job.input.master);
    const stems = [];
    for (const stem of job.input.stems) stems.push({ ...stem, pcm: await copy(stem.pcm) });
    return { message: { ...job, input: { ...job.input, master, stems } }, buffers };
  }
  const pcm = await copy(job.input.pcm);
  if (job.kind === 'attachment') return { message: { ...job, input: { ...job.input, pcm } }, buffers };
  const input = { ...job.input, pcm };
  if ('others' in input && input.others) {
    const copies = [];
    for (const other of input.others) copies.push(await copy(other));
    input.others = copies;
  }
  return { message: { ...job, input }, buffers };
}

async function execute(job: RenderJob, signal?: AbortSignal): Promise<RenderReply> {
  const w = await start(signal);
  signal?.throwIfAborted();
  if (!w) {
    if (typeof document !== 'undefined') await yieldToPage();
    signal?.throwIfAborted();
    // Without a worker a long song must still yield and honour cancellation.
    return runRenderJob(job, async () => {
      await yieldToPage();
      signal?.throwIfAborted();
    });
  }
  const message = await prepare(job, signal);
  signal?.throwIfAborted();
  return exchange(w, signal, message);
}

export async function analyseRender(input: SummaryInput, signal?: AbortSignal): Promise<Summary> {
  const reply = await enqueue({ kind: 'analyse', input }, signal);
  if (reply.kind !== 'analyse') throw new Error('expected a render analysis');
  return reply.summary;
}

export async function readRender(input: ReadingInput, signal?: AbortSignal): Promise<object> {
  const reply = await enqueue({ kind: 'read', input }, signal);
  if (reply.kind !== 'read') throw new Error('expected an audio reading');
  return reply.reading;
}

/** Stereo inputs belong to the attachment. Render previews remain available for other readings. */
export async function renderAttachment(input: AttachmentInput, signal?: AbortSignal): Promise<string> {
  const reply = await enqueue({ kind: 'attachment', input }, signal);
  if (reply.kind !== 'attachment') throw new Error('expected a render attachment');
  return reply.data;
}

/** Takes ownership of the PCM buffer. Callers must not use it again, including other views of it. */
export async function encodeRender(pcm: Float32Array, sampleRate: number, signal?: AbortSignal): Promise<Blob> {
  const reply = await enqueue({ kind: 'encode', pcm, sampleRate }, signal);
  if (reply.kind !== 'encode') throw new Error('expected a WAV file');
  return reply.blob;
}
