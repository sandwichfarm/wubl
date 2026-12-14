// Needs headless Chromium (npx playwright install chromium). Run with: pnpm test:tooling
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { runConformance } from '../../packages/conformance/src/index.ts';

const fx = (f: string) => join(import.meta.dirname, 'fixtures', f);
let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(async () => { await browser.close(); });

describe('@wubl/conformance', () => {
  it('passes a built SDK module on both passes, including the outside-wubl notice', async () => {
    const r = await runConformance(join(import.meta.dirname, '../../devices/acid/dist/device.html'), { browser, budgetMs: 5 });
    expect(r.wubl.checks.filter((c) => !c.ok)).toEqual([]);
    expect('ok' in r.upstream && r.upstream.ok).toBe(true);
    expect(r.module?.name).toBe('acid');
    expect(r.ok).toBe(true);
  }, 60_000);

  it('passes a hand-written module (the shape @wubl/cvm asks a CVM for); the notice is only a warning', async () => {
    const r = await runConformance(fx('handwritten.html'), { browser, budgetMs: 5 });
    expect(r.wubl.checks.filter((c) => !c.ok && c.severity === 'error')).toEqual([]);
    expect(r.wubl.checks.find((c) => c.name.includes('notice'))).toMatchObject({ ok: false, severity: 'warning' });
    expect(r.ok).toBe(true);
  }, 60_000);

  it('fails a module that answers a render twice', async () => {
    const r = await runConformance(fx('broken.html'), { browser, upstream: false });
    expect(r.ok).toBe(false);
    expect(r.wubl.checks.find((c) => c.name === 'one block per render, right shape')).toMatchObject({ ok: false });
  }, 60_000);
});
