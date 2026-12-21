import { expect, it, vi } from 'vitest';
import { emptyClip } from '@wubl/engine';
import { song } from './agent-session.ts';
import { runTool } from '../src/agent/tools.ts';
import * as audio from '../src/export.ts';
import { RENDER_REASON } from '../src/live-render.ts';

const mix = { what: 'song', as: 'mix', tail: 2 } as const;

it('cancels the encoding job without disturbing the live render that followed it', async () => {
  const store = song();
  store.setClip(0, 0, emptyClip());
  const cancel = vi.fn();
  const pending = Promise.withResolvers<Blob>();
  const encode: typeof store.studio.exportWav = (_, _tail, progress, opts) => {
    progress?.(1);
    opts?.signal?.addEventListener('abort', () => pending.reject(opts.signal?.reason));
    return pending.promise;
  };
  Object.assign(store.studio, { exportWav: encode, cancelRender: cancel });
  const { exportJobs } = await import('../src/export-job.svelte.ts');
  const saving = exportJobs.start(store, mix);
  expect(exportJobs.job?.stage).toBe('encoding');
  expect(store.exportProgress).toBeNull();
  store.studio.onRender?.(0.2);
  store.exportProgress = 0.2;
  exportJobs.cancel();
  await saving;
  expect(exportJobs.active).toBe(false);
  expect(store.liveRender).toBe(true);
  expect(store.exportProgress).toBe(0.2);
  expect(cancel).not.toHaveBeenCalled();
});

it.each(['project', 'export_stems'])('passes the agent stop signal through %s to the renderer', async name => {
  const store = song();
  store.setClip(0, 0, emptyClip());
  const pending = Promise.withResolvers<Blob>();
  const exportWav = vi.fn<typeof store.studio.exportWav>().mockReturnValue(pending.promise);
  Object.assign(store.studio, { exportWav });
  const stop = new AbortController();
  const input = name === 'project' ? { action: 'export_audio', download: false } : { as: 'mix', download: false };
  const call = runTool(store, name, input, stop.signal);
  await vi.waitFor(() => expect(exportWav).toHaveBeenCalledOnce());
  expect(exportWav.mock.calls[0]?.[3]?.signal).toBe(stop.signal);
  stop.abort();
  pending.reject(stop.signal.reason);
  expect(await call).toEqual({ ok: false, error: expect.stringMatching(/cancelled/) });
  expect(store.exportProgress).toBeNull();
});

it('keeps a failed export available for retry when another render starts', async () => {
  const store = song();
  const { exportJobs } = await import('../src/export-job.svelte.ts');
  const render = vi.spyOn(audio, 'exportAndDownload').mockRejectedValueOnce(new Error('module stopped')).mockResolvedValue([]);
  await exportJobs.start(store, mix);
  const failed = exportJobs.job;
  expect(failed?.stage).toBe('failed');

  store.studio.onRender?.(0.42);
  await exportJobs.retry(store);
  await exportJobs.start(store, { ...mix, as: 'stems' });
  expect(render).toHaveBeenCalledTimes(1);
  expect(store.status).toBe(RENDER_REASON);
  expect(exportJobs.job).toBe(failed);

  store.studio.onRender?.(null);
  await exportJobs.retry(store);
  expect(render).toHaveBeenCalledTimes(2);
  expect(exportJobs.job).toMatchObject({ stage: 'done', options: mix });
  exportJobs.hide();
});

it('brings back a hidden export even while it holds the modules', async () => {
  const store = song();
  const { exportJobs } = await import('../src/export-job.svelte.ts');
  const pending = Promise.withResolvers<audio.ExportFile[]>();
  const render = vi.spyOn(audio, 'exportAndDownload').mockReturnValue(pending.promise);
  const running = exportJobs.start(store, mix);
  store.studio.onRender?.(0);
  exportJobs.hide();
  try {
    expect(exportJobs.start(store, mix)).toBe(running);
    expect(exportJobs.open).toBe(true);
    expect(render).toHaveBeenCalledTimes(1);
  } finally {
    store.studio.onRender?.(null);
    pending.resolve([]);
    await running;
    exportJobs.hide();
  }
});
