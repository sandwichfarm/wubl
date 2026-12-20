import { expect, it, vi } from 'vitest';
import { song } from './agent-session.ts';
import * as audio from '../src/export.ts';
import { RENDER_REASON } from '../src/live-render.ts';

const mix = { what: 'song', as: 'mix', tail: 2 } as const;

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
