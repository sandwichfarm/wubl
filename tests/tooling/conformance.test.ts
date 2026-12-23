// Needs headless Chromium (npx playwright install chromium). Run with: pnpm test:tooling
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { runConformance, runWubl } from '../../packages/conformance/src/index.ts';

const fx = (f: string) => join(import.meta.dirname, 'fixtures', f);
let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true, args: ['--mute-audio'] }); });
afterAll(async () => { await browser.close(); });

describe('@wubl/conformance', () => {
  it('passes a built SDK module on both passes, including the outside-wubl notice', async () => {
    const r = await runConformance(join(import.meta.dirname, '../../devices/acid/dist/device.html'), { browser, budgetMs: 5 });
    expect(r.wubl.checks.filter((c) => !c.ok)).toEqual([]);
    expect('ok' in r.upstream && r.upstream.ok).toBe(true);
    expect(r.module?.name).toBe('acid');
    expect(r.ok).toBe(true);
  }, 60_000);

  it('runs an unchanged hand-written 0.3.0 module through the guest adapter', async () => {
    const r = await runConformance(fx('handwritten.html'), { browser, budgetMs: 5 });
    expect(r.module).toMatchObject({ protocol: '0.3.0', transport: 'legacy' });
    expect(r.wubl.checks.filter((c) => !c.ok && c.severity === 'error')).toEqual([]);
    expect(r.wubl.checks.find((c) => c.name.includes('notice'))).toMatchObject({ ok: false, severity: 'warning' });
    expect(r.ok).toBe(true);
  }, 60_000);

  it('runs a direct hand-written FLOW module with timed pulls and transferred output', async () => {
    const r = await runConformance(fx('flow.html'), { browser, budgetMs: 5 });
    expect(r.module).toMatchObject({ protocol: '0.6.0', transport: 'flow' });
    expect('ok' in r.upstream && r.upstream.ok).toBe(true);
    expect(r.wubl.checks.filter(c => !c.ok).map(c => c.severity)).toEqual(['warning']);
    expect(r.ok).toBe(true);
  }, 60_000);

  it('releases the check page in a reused browser when the module overwrites the bootstrap', async () => {
    const before = browser.contexts().length;
    await expect(runWubl('<script>delete window.__wublOpen</script>', { browser })).rejects.toThrow('frame did not boot');
    expect(browser.contexts()).toHaveLength(before);
  });

  it.each(['f32', 'i16b64'])('preserves %s effect input and snapshots output before reuse', async encoding => {
    const effect = `<script>
      window.napplet?.flow?.onOpened(flow => {
        const encoding = '${encoding}';
        flow.onSignal(m => {
          if (m.type === 'configure' && m.encoding === encoding) flow.signal({ type: 'ready' });
        });
        flow.onPull(({ id, start, length, payload }) => {
          const input = payload.input;
          if (input && (encoding === 'f32' ? !(input instanceof Float32Array) : typeof input !== 'string')) {
            return flow.fail(id, 'unexpected input encoding in device realm');
          }
          const samples = new Float32Array(length * 2 + 1).subarray(1);
          if (input instanceof Float32Array) samples.set(input);
          const pcm = encoding === 'f32' ? samples : input || btoa('\\0'.repeat(length * 4));
          flow.reply(id, { type: 'block', t0: start, frames: length, pcm });
          samples.fill(NaN);
          if (!samples.byteLength) flow.signal({ type: 'fault', message: 'scratch buffer detached' });
        });
        flow.signal({ type: 'hello', protocol: '0.3.0', name: 'copy', role: 'effect',
          encodings: [encoding], params: [], pages: [] });
      });
    </script>`;
    const r = await runWubl(effect, { browser, budgetMs: 5 });
    expect(r.hello?.transport).toBeUndefined();
    expect(r.checks.filter(c => !c.ok && c.severity === 'error')).toEqual([]);
  }, 60_000);

  it('fails a module that answers a render twice', async () => {
    const r = await runConformance(fx('broken.html'), { browser, upstream: false });
    expect(r.ok).toBe(false);
    expect(r.wubl.checks.find((c) => c.name === 'one block per render, right shape')).toMatchObject({ ok: false });
  }, 60_000);
});
