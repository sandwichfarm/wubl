import { afterEach, describe, expect, it, vi } from 'vitest';

interface Job { job: number; pcm: Float32Array; ratio: number }
interface Reply { job: number; pcm?: Float32Array; id?: string; error?: string }

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('@wubl/engine/audio');
  vi.doUnmock('../src/audio/stretch.worker.ts?worker');
  vi.resetModules();
});

function installScope() {
  const scope = {
    onmessage: null as null | ((event: { data: Job }) => Promise<void>),
    postMessage: vi.fn<(reply: Reply, transfer?: Transferable[]) => void>(),
  };
  vi.stubGlobal('self', scope);
  return scope;
}

describe('cold stretch worker', () => {
  it('subscribes before the first Wasm load and finishes both initial jobs', async () => {
    const scope = installScope();
    vi.doMock('@wubl/engine/audio', async (load) => {
      // A static import with top-level await loses messages sent during startup.
      expect(scope.onmessage).toBeTypeOf('function');
      return load<typeof import('@wubl/engine/audio')>();
    });
    await import('../src/audio/stretch.worker.ts');
    const pcm = Float32Array.of(0, 0.5, 1, 0);
    const submit = (job: number, ratio: number) => scope.onmessage!({ data: { job, ratio, pcm } });
    await Promise.all([submit(1, 1), submit(2, 1.5)]);
    const calls = [...scope.postMessage.mock.calls].sort(([a], [b]) => a.job - b.job);
    expect(calls.map(([r]) => [r.job, r.pcm?.length])).toEqual([[1, 4], [2, 6]]);
    for (const [result, transfer] of calls) {
      expect(result.id).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(transfer?.[0]).toBe(result.pcm?.buffer);
      expect(result.pcm?.buffer).not.toBe(pcm.buffer);
    }
  });

  it.each([new Error('load failed'), 'load failed'])('reports processing failures to the right job', async (failure) => {
    const scope = installScope();
    vi.doMock('@wubl/engine/audio', () => ({
      sampleId: vi.fn(),
      stretch: () => { throw failure; },
    }));
    await import('../src/audio/stretch.worker.ts');
    await scope.onmessage!({ data: { job: 17, pcm: new Float32Array(2), ratio: 2 } });
    expect(scope.postMessage).toHaveBeenCalledWith({ job: 17, error: 'load failed' });
  });
});

async function host(unavailable = false) {
  const worker = {
    onmessage: null as null | ((event: { data: Reply }) => void),
    onerror: null as null | ((event: { message: string }) => void),
    postMessage: vi.fn<(job: Job, transfer: Transferable[]) => void>(),
    terminate: vi.fn(),
  };
  let created = 0;
  vi.doMock('../src/audio/stretch.worker.ts?worker', () => ({
    default: class {
      constructor() {
        created++;
        if (unavailable) throw new Error('workers unavailable');
        return worker;
      }
    },
  }));
  const { stretchPcm } = await import('../src/audio/stretcher.ts');
  return { worker, stretchPcm, creations: () => created };
}

describe('stretch job handoff', () => {
  it('copies the cached source before transfer and resolves out-of-order replies by job', async () => {
    const { worker, stretchPcm, creations } = await host();
    const pcm = Float32Array.of(0.25, 0.5);
    const first = stretchPcm(pcm, 2);
    const second = stretchPcm(pcm, 1);
    expect(creations()).toBe(1);
    const [request, transfer] = worker.postMessage.mock.calls[0]!;
    expect(request.pcm).toEqual(pcm);
    expect(request.pcm.buffer).not.toBe(pcm.buffer);
    expect(transfer[0]).toBe(request.pcm.buffer);
    worker.onmessage!({ data: { job: 99 } });
    worker.onmessage!({ data: { job: 2, pcm, id: 'b' } });
    worker.onmessage!({ data: { job: 1, error: 'bad input' } });
    await expect(first).rejects.toThrow('bad input');
    await expect(second).resolves.toEqual({ pcm, id: 'b' });
    const third = stretchPcm(pcm, 1);
    worker.onmessage!({ data: { job: 3 } });
    await expect(third).rejects.toThrow('stretch failed');
  });

  it.each(['crash', ''])('rejects pending jobs and falls back after a worker fault', async (message) => {
    const { worker, stretchPcm, creations } = await host();
    const pcm = Float32Array.of(0.25, 0.5);
    const pending = stretchPcm(pcm, 2);
    worker.onerror!({ message });
    await expect(pending).rejects.toThrow(message || 'stretch worker failed');
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect((await stretchPcm(pcm, 1)).pcm).toEqual(pcm);
    expect(creations()).toBe(1);
  });

  it('uses the same engine when construction is unavailable', async () => {
    const { stretchPcm } = await host(true);
    const pcm = Float32Array.of(0.25, 0.5);
    const result = await stretchPcm(pcm, 1);
    expect(result.id).toMatch(/^sha256:/);
    expect(result.pcm).toEqual(pcm);
  });
});
