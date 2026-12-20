import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeWav } from '@wubl/engine';
import { readAudio, type ReadingInput } from '../src/analysis/render-readings.ts';
import { summariseFresh, type SummaryInput } from '../src/analysis/render-summary.ts';
import { runRenderJob, type RenderJob, type RenderReply } from '../src/audio/render-job.ts';

const workers: HeldWorker[] = [];
let startup: 'ready' | 'throw' | 'error' | 'silent';

/** Real transfers, with startup, DSP and delivery separately under the test's control. */
class HeldWorker {
  onmessage: ((e: MessageEvent<RenderReply>) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  jobs: RenderJob[] = [];
  transfers: number[] = [];
  terminate = vi.fn();

  constructor() {
    if (startup === 'throw') throw new Error('workers disabled');
    workers.push(this);
    queueMicrotask(() => {
      if (startup === 'ready') this.send({ kind: 'ready' });
      if (startup === 'error') this.fail();
    });
  }

  postMessage(job: RenderJob, transfer: Transferable[]) {
    this.jobs.push(structuredClone(job, { transfer }));
    this.transfers.push(transfer.length);
  }
  send(data: RenderReply) { this.onmessage?.(new MessageEvent('message', { data })); }
  async finish() { this.send(await runRenderJob(this.jobs.at(-1)!)); }
  fail() { this.onerror?.(Object.assign(new Event('error'), { message: 'worker crashed' })); }
}

vi.mock('../src/audio/render.worker.ts?worker', () => ({ default: HeldWorker }));

beforeEach(() => {
  vi.resetModules();
  workers.length = 0;
  startup = 'ready';
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function submitted(index = 0, count = 1) {
  await vi.waitFor(() => expect(workers[index]?.jobs).toHaveLength(count), { interval: 1 });
  return workers[index]!;
}

function audio() {
  const song = Float32Array.from({ length: 2050 }, (_, i) => 1.1 * Math.sin(i / 17));
  return song.subarray(1, song.length - 1);
}

function preview(master = audio()): SummaryInput {
  return {
    id: 'preview', label: 'verse', sampleRate: 48000, master, firstBar: 2, bars: [0, master.length / 2],
    stems: [{ chain: 0, name: 'kick', pcm: audio(), bus: false }], ms: 14, loop: false, notRunning: [],
  };
}

describe('render worker audio and attachments', () => {
  it('transfers exactly the owned PCM view, including its offset, for a byte-identical dithered WAV', async () => {
    const { encodeRender } = await import('../src/audio/render-worker.ts');
    const pcm = audio();
    const expected = encodeWav(pcm, 32000, 's16');
    const file = encodeRender(pcm, 32000);
    const w = await submitted();
    expect(pcm.buffer.byteLength).toBe(0);
    await w.finish();
    const wav = await file;
    expect(wav.type).toBe('audio/wav');
    expect(new Uint8Array(await wav.arrayBuffer())).toEqual(expected);
  });

  it('keeps cached master and stem audio available and returns exactly the same summary', async () => {
    const { analyseRender } = await import('../src/audio/render-worker.ts');
    const input = preview();
    const expected = summariseFresh(input);
    const analysis = analyseRender(input);
    const w = await submitted();
    const job = w.jobs[0];
    if (job?.kind !== 'analyse') throw new Error('missing analysis');
    expect(w.transfers).toEqual([2]);
    expect(job.input.master).toEqual(input.master);
    expect(job.input.stems[0]?.pcm).toEqual(input.stems[0]?.pcm);
    await w.finish();
    expect(await analysis).toEqual(expected);
    expect(input.master).toEqual(audio());
    expect(input.stems[0]?.pcm).toEqual(audio());
  });

  it('compares copies of each retained version and leaves both renders intact', async () => {
    const { readRender } = await import('../src/audio/render-worker.ts');
    const a = audio(), b = audio().reverse();
    const input: ReadingInput = {
      kind: 'compare', pcm: a, others: [b], sampleRate: 48000,
      versions: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
    };
    const expected = readAudio(input);
    const reading = readRender(input);
    const w = await submitted();
    expect(w.transfers).toEqual([2]);
    expect(w.jobs[0]).toMatchObject({ kind: 'read', input: { pcm: a, others: [b] } });
    await w.finish();
    expect(await reading).toEqual(expected);
    expect(a).toEqual(audio());
    expect(b).toEqual(audio().reverse());
  });

  it.each([
    { kind: 'mono', step: 3 }, { kind: 'spectrogram', bars: [0, 1024], firstBar: 1 }, { kind: 'stereo' },
  ] as const)('transfers $kind attachment audio with the right ownership', async options => {
    const { renderAttachment } = await import('../src/audio/render-worker.ts');
    const pcm = audio();
    const file = renderAttachment({ ...options, pcm, sampleRate: 48000 });
    const w = await submitted();
    expect(w.transfers).toEqual([1]);
    expect(w.jobs[0]).toMatchObject({ kind: 'attachment', input: { ...options, pcm: audio() } });
    if (options.kind === 'stereo') expect(pcm.buffer.byteLength).toBe(0);
    else expect(pcm).toEqual(audio());
    w.send({ kind: 'attachment', data: 'YWJj' });
    expect(await file).toBe('YWJj');
  });

  it('reports an asynchronous attachment failure to the caller and keeps the queue moving', async () => {
    const { renderAttachment, encodeRender } = await import('../src/audio/render-worker.ts');
    const attachments = await import('../src/analysis/render-attachment.ts');
    vi.spyOn(attachments, 'makeAttachment').mockRejectedValueOnce(new Error('could not compress the image'));
    const file = renderAttachment({ kind: 'spectrogram', pcm: audio(), sampleRate: 48000, bars: [0, 1024], firstBar: 1 });
    const next = encodeRender(audio(), 48000);
    const w = await submitted();
    // Load the real worker's reply handler against an isolated endpoint.
    vi.stubGlobal('self', { postMessage: (data: RenderReply) => { if (data.kind !== 'ready') w.send(data); } });
    await import('../src/audio/render.worker.ts');
    await self.onmessage?.(new MessageEvent('message', { data: w.jobs[0] }));
    await expect(file).rejects.toThrow('could not compress the image');
    await submitted(0, 2);
    await w.finish();
    expect((await next).type).toBe('audio/wav');
  });
});

describe('render worker lifecycle and cancellation', () => {
  it('can cancel between chunks of a retained buffer, before dispatch', async () => {
    const { analyseRender } = await import('../src/audio/render-worker.ts');
    const master = new Float32Array(2 * 1024 * 1024);
    const read = vi.spyOn(master, 'subarray');
    const abort = new AbortController();
    let elapsed = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => elapsed += 4);
    vi.stubGlobal('scheduler', { yield: async () => abort.abort() });
    await expect(analyseRender(preview(master), abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).toHaveBeenCalledOnce();
    expect(read.mock.calls[0]?.[1]).toBeLessThan(master.length);
    expect(workers[0]?.jobs).toHaveLength(0);
  });

  it.each(['throw', 'error'] as const)('falls back before transferring anything on a startup %s', async mode => {
    startup = mode;
    const { encodeRender, analyseRender } = await import('../src/audio/render-worker.ts');
    const pcm = audio();
    const expected = encodeWav(pcm, 48000, 's16');
    const wav = await encodeRender(pcm, 48000);
    expect(new Uint8Array(await wav.arrayBuffer())).toEqual(expected);
    expect(pcm).toEqual(audio());
    const input = preview();
    expect(await analyseRender(input)).toEqual(summariseFresh(input));
    expect(workers.flatMap(w => w.jobs)).toHaveLength(0);
  });

  it('falls back even if a worker never acknowledges startup', async () => {
    vi.useFakeTimers();
    startup = 'silent';
    const { encodeRender } = await import('../src/audio/render-worker.ts');
    const wav = encodeRender(audio(), 48000);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await wav).size).toBe(44 + 2 * audio().length);
    expect(workers[0]?.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('removes queued work immediately without transferring PCM or interrupting either neighbour', async () => {
    const { encodeRender, analyseRender } = await import('../src/audio/render-worker.ts');
    const first = encodeRender(audio(), 48000);
    const w = await submitted();
    const abort = new AbortController();
    const pcm = audio();
    const queued = encodeRender(pcm, 44100, abort.signal);
    const analysis = analyseRender(preview(), abort.signal);
    const last = encodeRender(audio(), 24000);
    abort.abort();
    await expect(queued).rejects.toBe(abort.signal.reason);
    await expect(analysis).rejects.toBe(abort.signal.reason);
    await expect(encodeRender(pcm, 48000, abort.signal)).rejects.toBe(abort.signal.reason);
    expect(pcm).toEqual(audio());
    expect(w.jobs).toHaveLength(1);
    await w.finish();
    await first;
    expect(await submitted(0, 2)).toBe(w);
    expect(w.jobs[1]).toMatchObject({ kind: 'encode', sampleRate: 24000 });
    await w.finish();
    await last;
    expect(w.terminate).not.toHaveBeenCalled();
  });

  it('cancels the active render and all its queued stems while a different render continues', async () => {
    const { encodeRender } = await import('../src/audio/render-worker.ts');
    const abort = new AbortController();
    const current = encodeRender(audio(), 48000, abort.signal);
    const skipped = encodeRender(audio(), 48000, abort.signal);
    const other = encodeRender(audio(), 16000);
    const old = await submitted();
    abort.abort();
    await expect(current).rejects.toBe(abort.signal.reason);
    await expect(skipped).rejects.toBe(abort.signal.reason);
    expect(old.terminate).toHaveBeenCalledOnce();
    const next = await submitted(1);
    old.send({ kind: 'error', error: 'late reply' });
    await next.finish();
    expect((await other).type).toBe('audio/wav');
    expect(next.jobs[0]).toMatchObject({ sampleRate: 16000 });
  });

  it('allows cancellation during startup without permanently disabling workers', async () => {
    const { encodeRender } = await import('../src/audio/render-worker.ts');
    startup = 'silent';
    const abort = new AbortController();
    const first = encodeRender(audio(), 48000, abort.signal);
    abort.abort();
    await expect(first).rejects.toBe(abort.signal.reason);
    expect(workers[0]?.terminate).toHaveBeenCalledOnce();
    startup = 'ready';
    const file = encodeRender(audio(), 48000);
    const restarted = await submitted(1);
    await restarted.finish();
    await file;
  });

  it('rejects a crash after transfer without reusing detached audio and restarts for the next job', async () => {
    const { encodeRender } = await import('../src/audio/render-worker.ts');
    const failed = encodeRender(audio(), 48000);
    const next = encodeRender(audio(), 48000);
    (await submitted()).fail();
    await expect(failed).rejects.toThrow('worker crashed');
    const restarted = await submitted(1);
    await restarted.finish();
    expect((await next).size).toBe(44 + 2 * audio().length);
  });
});
