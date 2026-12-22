// Run outside the timed comparisons. The file host rejects all undeclared
// requests, including worker sockets. No measurement here uses real output.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { distribution } from '../../e2e/fixtures/static-distribution.mjs';
import { launchBrowser, observeStudio } from '../../e2e/fixtures/static-probe.mjs';
import { ready, starter, exportScene } from '../../../apps/desktop/test/session.mjs';
import { checkPorts, starterWave } from './session.mjs';

const [reference, builds, out] = process.argv.slice(2);
const arms = {
  web: resolve(reference, 'apps/studio/dist'),
  wasm: resolve(builds, 'wasm/studio'),
};

async function activate(page, count) {
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.keyboard.press('Shift');
  await ready(page, count);
  assert.ok(await page.evaluate(() => window.__staticProof.muted && !crossOriginIsolated));
}

async function probe(page, host, row) {
  await page.goto(host.url);
  await activate(page, 16);
  row.ports = await checkPorts(page, row.arm);
  await starter(page);
  row.first = await exportScene(page);
  assert.equal(row.first.sha, starterWave);
  await page.context().setOffline(true);
  const requests = host.requests;
  await page.evaluate(() => window.__wubl.launchScene(1));
  await page.waitForFunction(() => window.__wubl.playing && Math.max(...window.__wubl.meters.master) > .01);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !window.__wubl.playing);
  row.offline = await exportScene(page);
  assert.equal(row.offline.sha, starterWave);
  await page.evaluate(() => window.__wubl.setBpm(137.25));
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  assert.equal(host.requests, requests);
  await page.context().setOffline(false);
  await page.reload();
  await activate(page, 7);
  assert.equal(await page.evaluate(() => window.__wubl.project.bpm), 137.25);
  row.wasm = await host.verifyWasm();
  assert.equal(row.wasm.some(url => url.includes('/router_bg-')), row.arm === 'wasm');
}

async function check(engine, arm, base) {
  const host = await distribution(arms[arm], base);
  const browser = await launchBrowser(engine);
  const row = { arm, target: engine, base, version: browser.version(), denied: host.denied, errors: [] };
  try {
    const context = await browser.newContext({ proxy: host.proxy, serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
    await host.fence(context);
    await context.addInitScript(observeStudio);
    const page = await context.newPage();
    page.on('pageerror', error => row.errors.push(error.message));
    await probe(page, host, row);
    assert.deepEqual(row.denied, []);
    assert.deepEqual(row.errors, []);
    await context.close();
  } catch (error) {
    Object.assign(row, { failed: true, error: String(error.stack ?? error) });
    process.exitCode = 1;
  } finally {
    appendFileSync(out, JSON.stringify(row) + '\n');
    host.close();
    await browser.close();
  }
}

for (const engine of ['chromium', 'firefox', 'webkit']) {
  for (const base of ['/', '/app/']) {
    for (const arm of Object.keys(arms)) await check(engine, arm, base);
  }
}
