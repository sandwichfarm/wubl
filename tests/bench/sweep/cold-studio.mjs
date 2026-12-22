// Compare two complete static directories in fresh, muted browser processes.
// WASM_DELAY_MS delays only each Wasm response, to isolate serial initialization.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assets } from '../../../apps/desktop/asset-digest.mjs';
import { ready } from '../../../apps/desktop/test/session.mjs';
import { distribution } from '../../e2e/fixtures/static-distribution.mjs';
import { launchBrowser, observeStudio } from '../../e2e/fixtures/static-probe.mjs';
import { startupWorkers, workerStart } from '../../e2e/fixtures/worker-exchange.mjs';

const [before, after, out, mode] = process.argv.slice(2);
assert(before && after && out && (!mode || mode === '--workers' || mode === '--shared-workers'),
  'Usage: node tests/bench/sweep/cold-studio.mjs BEFORE_DIST AFTER_DIST OUT.jsonl [--workers|--shared-workers]');
assert(!existsSync(out), 'Use a new output file for every comparison');
const trials = Number(process.env.TRIALS ?? 3);
const engines = (process.env.WUBL_ENGINES ?? 'chromium,firefox,webkit').split(',');
const hold = Number(process.env.WASM_DELAY_MS ?? 0);
assert(Number.isSafeInteger(trials) && trials > 0 && Number.isFinite(hold) && hold >= 0);
const builds = [before, after].map(path => ({ directory: resolve(path), digest: assets(resolve(path)) }));

async function load(page, host, row) {
  const started = performance.now();
  const wasm = [];
  await page.route(/\.wasm$/, async route => {
    const file = new URL(route.request().url()).pathname.split('/').pop();
    wasm.push({ file, ms: performance.now() - started });
    if (hold) await delay(hold);
    await route.fallback();
  });
  await page.goto(host.url);
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  row.uiMs = await page.evaluate(() => performance.now());
  row.initialRequests = wasm.length;
  await page.keyboard.press('Shift');
  await ready(page, 16);
  const proof = await page.evaluate(() => {
    const s = window.__wubl.studio;
    return {
      readyMs: performance.now(), frame: s.audibleFrame, driver: s.audio.driver,
      muted: window.__staticProof.muted, isolated: crossOriginIsolated, error: s.audioError,
    };
  });
  Object.assign(row, proof, { requests: host.requests, wasm });
  assert(proof.muted && !proof.isolated && !proof.error && proof.frame > 0);
  assert.equal(proof.driver, 'AudioWorklet');
}

async function trial(engine, number, index) {
  const { directory, digest } = builds[index];
  const row = { arm: index ? 'feature' : 'baseline', digest, engine, trial: number, wasmDelayMs: hold, errors: [] };
  const host = await distribution(directory, '/app/');
  let browser;
  try {
    browser = await launchBrowser(engine);
    row.version = browser.version();
    if (mode) {
      const handoff = mode === '--shared-workers' && index ? 'share' : 'cold';
      row.workers = [];
      for (const name of startupWorkers) {
        row.workers.push(await workerStart({ browser, name, dist: directory, host, hold, handoff }));
      }
      return;
    }
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 }, proxy: host.proxy, serviceWorkers: 'block',
    });
    await host.fence(context);
    await context.addInitScript(observeStudio);
    const page = await context.newPage();
    page.on('pageerror', error => row.errors.push(error.message));
    await load(page, host, row);
    assert.deepEqual(host.denied, []);
    assert.deepEqual(row.errors, []);
    await context.close();
  } catch (error) {
    row.failed = true;
    console.error(row.arm, engine, number, error);
    process.exitCode = 1;
  } finally {
    appendFileSync(out, JSON.stringify(row) + '\n');
    host.close();
    await browser?.close();
  }
}

for (let n = 1; n <= trials; n++) {
  for (const engine of engines) {
    for (const index of n % 2 ? [0, 1] : [1, 0]) await trial(engine, n, index);
  }
}
