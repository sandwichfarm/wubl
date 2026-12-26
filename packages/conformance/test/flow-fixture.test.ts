import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { runWubl } from '../src/index.ts';

const browser = vi.hoisted(() => ({ evaluate: vi.fn(), close: vi.fn() }));
vi.mock('playwright', () => ({
  chromium: {
    launch: async () => ({
      close: browser.close,
      newPage: async () => ({ route: vi.fn(), goto: vi.fn(), addScriptTag: vi.fn(), evaluate: browser.evaluate }),
    }),
  },
}));

it('passes caller-selected SDK provenance and exact artifact bytes to the isolated page', async () => {
  const html = '<title>Compatibility</title>';
  const digest = createHash('sha256').update(html).digest('hex');
  const protocol = 'flow';
  const options = { protocol, applicationPin: digest } as const;
  await runWubl(html, options);
  expect(browser.evaluate).toHaveBeenLastCalledWith(expect.any(Function), expect.objectContaining({
    digest, applicationPin: digest, source: { html }, currentSdk: undefined, timeoutMs: 8000,
  }));
  await runWubl(html, { ...options, currentSdk: true, helloTimeoutMs: 1500 });
  expect(browser.evaluate).toHaveBeenLastCalledWith(expect.any(Function), expect.objectContaining({
    digest, applicationPin: digest, source: { html }, currentSdk: true, timeoutMs: 1500,
  }));
  const bytes = Uint8Array.of(99, 0, 97, 115, 109, 88).subarray(1, 5);
  await runWubl(bytes, { protocol, budgetMs: 2 });
  expect(browser.evaluate).toHaveBeenLastCalledWith(expect.any(Function), expect.objectContaining({
    digest: createHash('sha256').update(bytes).digest('hex'), source: { wasm: 'AGFzbQ==' }, budgetMs: 2,
  }));
  await expect(runWubl(html + ' ', options)).rejects.toThrow(/pin mismatch/);
  expect(browser.evaluate).toHaveBeenCalledTimes(3);
  expect(browser.close).toHaveBeenCalledTimes(4);
});
