import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { distribution } from './static-distribution.mjs';
import { observeStudio } from './static-probe.mjs';

const root = process.env.WUBL_ROOT || fileURLToPath(new URL('../../..', import.meta.url));
const dist = resolve(root, process.env.WUBL_DIST || process.env.DIST || 'apps/studio/dist');

export async function wake(page) {
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.__wubl.studio.ctx.state === 'running');
}

/** Separate profile, origin and static file allowlist for every browser and base path. */
export async function visitStudio(browser, base, test) {
  const host = await distribution(dist, base);
  const errors = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 }, proxy: host.proxy, serviceWorkers: 'block',
    });
    try {
      await host.fence(context);
      await context.addInitScript(observeStudio, []);
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(host.url);
      await wake(page);
      const result = await test(page, host);
      assert.deepEqual(errors, []);
      assert.deepEqual(host.denied, []);
      return result;
    } finally { await context.close(); }
  } finally { host.close(); }
}
