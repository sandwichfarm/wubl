import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeWav } from '@wubl/engine';
import { clock, renderBounds } from '../src/audio/render-watch.ts';
import type { RenderReply } from '../src/audio/render-job.ts';

let fault: 'startup' | 'stale' | 'unreadable' | 'error' | 'transfer';

class BrokenWorker {
  onmessage?: (message: MessageEvent<RenderReply>) => void;
  onmessageerror?: () => void;
  onerror?: (event: Event) => void;
  terminate = vi.fn();

  constructor() {
    queueMicrotask(() => this.reply(fault === 'startup' ? { kind: 'read', reading: {} } : { kind: 'ready' }));
  }
  reply(data: RenderReply) {
    this.onmessage?.(new MessageEvent('message', { data }));
  }
  postMessage() {
    if (fault === 'transfer') throw new DOMException('invalid transfer', 'DataCloneError');
    if (fault === 'error') this.onerror?.(new Event('error'));
    if (fault === 'unreadable') this.onmessageerror?.();
    if (fault === 'stale') this.reply({ kind: 'ready' });
  }
}

vi.mock('../src/audio/render.worker.ts?worker', () => ({ default: BrokenWorker }));

beforeEach(() => {
  vi.resetModules();
  fault = 'startup';
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('cancels the Rust encoder between fallback chunks and starts the next render with a fresh seed', async () => {
  const { encodeRender } = await import('../src/audio/render-worker.ts');
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now += 4);
  const stop = new AbortController();
  const pcm = new Float32Array(1024 * 1024);
  const read = vi.spyOn(pcm, 'subarray');
  vi.stubGlobal('scheduler', { yield: async () => {
    if (read.mock.calls.length) stop.abort();
  } });
  const first = encodeRender(pcm, 48000, stop.signal);
  const second = encodeRender(Float32Array.of(0.5, -0.5), 44100);
  await expect(first).rejects.toBeInstanceOf(DOMException);
  expect(read).toHaveBeenCalledOnce();
  expect(pcm.buffer.byteLength).toBe(4 * pcm.length);
  const bytes = new Uint8Array(await (await second).arrayBuffer());
  expect(bytes).toEqual(encodeWav(Float32Array.of(0.5, -0.5), 44100));
});

it('yields to the page on an unexpected startup reply even without scheduler.yield', async () => {
  const { encodeRender } = await import('../src/audio/render-worker.ts');
  vi.stubGlobal('document', {});
  vi.stubGlobal('scheduler', undefined);
  const pcm = Float32Array.of(1, -1);
  const file = await encodeRender(pcm, 48000);
  expect(file.size).toBe(48);
  expect(pcm.length).toBe(2);
});

it.each([
  ['transfer', 'invalid transfer'], ['unreadable', 'could not read the render worker reply'], ['error', 'render worker failed'],
] as const)('reports a %s failure after startup', async (mode, message) => {
  fault = mode;
  const { encodeRender } = await import('../src/audio/render-worker.ts');
  await expect(encodeRender(Float32Array.of(1, -1), 48000)).rejects.toThrow(message);
});

it('rejects stale worker replies for each type of job', async () => {
  fault = 'stale';
  const { analyseRender, encodeRender, readRender, renderAttachment } = await import('../src/audio/render-worker.ts');
  const pcm = Float32Array.of(1, -1);
  const sampleRate = 48000;
  await expect(encodeRender(pcm, sampleRate)).rejects.toThrow('expected a WAV file');
  await expect(renderAttachment({ kind: 'stereo', pcm, sampleRate })).rejects.toThrow('expected a render attachment');
  await expect(readRender({ kind: 'reference', id: 'ref', pcm, sampleRate, name: null })).rejects.toThrow('expected an audio reading');
  await expect(analyseRender({
    id: 'a', label: 'title', sampleRate, master: pcm, stems: [], bars: [0, 1], firstBar: 1, ms: 1, loop: false, notRunning: [],
  })).rejects.toThrow('expected a render analysis');
});

it('converts non-Error worker failures to a structured reply', async () => {
  const worker = { postMessage: vi.fn() };
  vi.stubGlobal('self', worker);
  const jobs = await import('../src/audio/render-job.ts');
  vi.spyOn(jobs, 'runRenderJob').mockRejectedValueOnce('port closed');
  await import('../src/audio/render.worker.ts');
  await self.onmessage?.(new MessageEvent('message', { data: { kind: 'encode', pcm: new Float32Array(), sampleRate: 48000 } }));
  expect(worker.postMessage).toHaveBeenLastCalledWith({ kind: 'error', error: 'port closed' });
});

it('validates ranges before reserving modules and preserves the exact scene sequence', () => {
  const sequence = [{ row: 3, lengthTicks: 7 }, { row: 0, bars: 2 }];
  expect(renderBounds(sequence).sequence).toBe(sequence);
  expect(renderBounds({ startTick: -90, endTick: 2 })).toEqual({ startTick: 0, endTick: 2, sequence: [] });
  expect(() => renderBounds({ startTick: 10, endTick: 10 })).toThrow('nothing to export');
  expect(() => renderBounds([])).toThrow('nothing to export');
  expect(clock(3661.9)).toBe('61:01');
});
