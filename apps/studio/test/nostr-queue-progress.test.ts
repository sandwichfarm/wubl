import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { Blossom, stallReason, type BlossomClient, type UploadProgress, type UploadResult } from '../src/nostr/blossom.ts';
import { matrixOf } from '../src/nostr/derive.ts';
import { fakeBlossom, harness, RELAY_A, SERVER_S, SERVER_T, testAsset, until } from './nostr/fakes.ts';

describe('upload progress feeds the rate while a file uploads', () => {
  it('the published rate rises before the upload resolves; progress events alone do not publish state', async () => {
    let progress: UploadProgress | undefined;
    let finish: ((r: UploadResult) => void) | undefined;
    let sha = '';
    const client: BlossomClient = {
      has: async () => false,
      upload: (_s, _b, x, _m, _p, _signal, onProgress) => { sha = x; progress = onProgress; return new Promise(r => { finish = r; }); },
    };
    const ticks: (() => void)[] = [];
    let stopped = 0;
    const h = await harness({ relays: [RELAY_A], servers: [SERVER_S], deps: {
      blossom: client, every: (_ms, fn) => { ticks.push(fn); return () => { stopped++; }; },
    } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'sample:a', assets: [testAsset('sample', 'sample:a', ['RIFF-' + 'a'.repeat(400_000)])] });
    await until(() => !!progress, 'upload to start');
    expect(ticks).toHaveLength(1);

    let emissions = 0;
    const stop = h.queue.subscribe(() => emissions++);
    emissions = 0;
    progress!(100_000);
    h.clock.advance(250);
    progress!(200_000);
    h.clock.advance(250);
    progress!(300_000);
    expect(emissions).toBe(0);
    expect(h.queue.getState().rate ?? 0).toBe(0);

    ticks[0]!();
    expect(emissions).toBe(1);
    const rising = h.queue.getState().rate ?? 0;
    expect(rising).toBeGreaterThan(0);
    expect(h.queue.getState().jobs.find(j => j.id === job.id)!.files[0]!.servers[SERVER_S]!.status).toBe('uploading');

    // Bytes stop flowing: the tick decays the published rate.
    for (let i = 0; i < 10; i++) { h.clock.advance(400); ticks[0]!(); }
    expect(h.queue.getState().rate ?? 0).toBeLessThan(rising);
    stop();

    finish!({ ok: true, descriptor: { url: SERVER_S + '/' + sha, sha256: sha, size: 1 } });
    await h.queue.settled(job.id);
    expect(stopped).toBe(1);
    expect(h.queue.getState().rate).toBe(0);
    expect(h.queue.job(job.id)!.stage).toBe('published');
  });

  it('on the real interval the rate shows mid-upload, and STOP returns it to 0', async () => {
    let progress: UploadProgress | undefined;
    const client: BlossomClient = {
      has: async () => false,
      upload: (_s, _b, _x, _m, _p, signal, onProgress) => {
        progress = onProgress;
        return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
    };
    const h = await harness({ relays: [RELAY_A], servers: [SERVER_S], deps: { blossom: client, rateTickMs: 5 } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'sample:a', assets: [testAsset('sample', 'sample:a', ['RIFF-' + 'a'.repeat(400_000)])] });
    await until(() => !!progress, 'upload to start');
    progress!(100_000);
    h.clock.advance(250);
    progress!(300_000);
    await until(() => (h.queue.getState().rate ?? 0) > 0, 'rate to publish');
    h.queue.cancel(job.id);
    await h.queue.settled(job.id);
    expect(h.queue.getState().rate).toBe(0);
  });
});

describe('upload stall timeout', () => {
  it('a server that hangs ends failed with a TIMEOUT cell while the other succeeds (PARTIAL); RETRY still works', async () => {
    let hang = true;
    const fake = fakeBlossom({ hang: (server, method) => hang && server === SERVER_T && method === 'PUT' });
    const h = await harness({ relays: [RELAY_A], servers: [SERVER_S, SERVER_T], blossom: fake,
      deps: { blossom: new Blossom(fake.fetch, { stallMs: 30, hasTimeoutMs: 30 }) } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'sample:a', assets: [testAsset('sample', 'sample:a', ['RIFF-a'])] });
    await h.queue.settled(job.id);
    const j = h.queue.job(job.id)!;
    expect(j.stage).toBe('partial');
    expect(j.files[0]!.servers[SERVER_S]!.status).toBe('uploaded');
    expect(j.files[0]!.servers[SERVER_T]).toEqual({ status: 'failed', reason: stallReason(30) });
    const cell = matrixOf(j).rows[0]!.cells[1]!;
    expect(cell).toMatchObject({ text: 'TIMEOUT', tone: 'timeout' });

    hang = false;
    await h.queue.retry(job.id);
    const again = h.queue.job(job.id)!;
    expect(again.files[0]!.servers[SERVER_T]!.status).toBe('uploaded');
    expect(again.stage).toBe('published');
  });

  it('a HEAD that hangs does not leave the cell on checking: the upload goes ahead', async () => {
    const fake = fakeBlossom({ hang: (server, method) => server === SERVER_T && method === 'HEAD' });
    const h = await harness({ relays: [RELAY_A], servers: [SERVER_S, SERVER_T], blossom: fake,
      deps: { blossom: new Blossom(fake.fetch, { hasTimeoutMs: 20 }) } });
    const job = await h.queue.enqueue({ title: 't', projectKey: 'sample:a', assets: [testAsset('sample', 'sample:a', ['RIFF-a'])] });
    await h.queue.settled(job.id);
    const j = h.queue.job(job.id)!;
    expect(j.files[0]!.servers[SERVER_T]!.status).toBe('uploaded');
    expect(j.stage).toBe('published');
  });
});
