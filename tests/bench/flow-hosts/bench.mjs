import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { chromium, here, prepare, sha } from './assets.mjs';
import { counters } from './metrics.mjs';
import { root, runDirectory } from './output.mjs';

const dir = runDirectory(process.argv[2]);
mkdirSync(root, { recursive: true, mode: 0o700 });
mkdirSync(dir, { mode: 0o700 });
const persist = (name, data) => writeFileSync(join(dir, name + '.json'), JSON.stringify(data, null, 2), { mode: 0o600 });
const rows = join(dir, 'rows.jsonl');
const save = row => appendFileSync(rows, JSON.stringify(row) + '\n', { mode: 0o600 });
const now = () => new Date().toISOString();
const start = now();
const quick = process.env.QUICK === '1';
const repetitions = Number(process.env.PAIRS || (quick ? 1 : 8));
assert(Number.isInteger(repetitions) && repetitions > 0 && repetitions <= 12);
const trials = [16, 64, 128];
const browserOptions = { headless: true, channel: 'chromium', args: [
  '--mute-audio', '--use-mock-keychain', '--password-store=basic', '--disable-background-networking',
] };

function plan() {
  const order = [];
  for (let pair = 0; pair < repetitions; ++pair) {
    for (let i = 0; i < trials.length; ++i) {
      const n = (pair + i) % trials.length;
      const count = trials[n];
      const variants = (pair + n) % 2 ? ['rust', 'web'] : ['web', 'rust'];
      const modes = (Math.floor(pair / 2) + n) % 2 ? ['burst', 'paced'] : ['paced', 'burst'];
      const batches = { paced: quick ? 72 : 750, burst: (quick ? 4096 : 32768) / count };
      for (const variant of variants) {
        const phases = modes.map(mode => ({ mode, batches: batches[mode] }));
        order.push({ trial: order.length + 1, pair: pair + 1, count, variant, phases });
      }
    }
  }
  return order;
}

async function provision(page, files, faults, loaded) {
  const origin = 'https://kehto.test';
  let offline = false;
  page.on('pageerror', e => faults.push(String(e.stack || e)));
  page.on('crash', () => faults.push('renderer crashed'));
  await page.context().routeWebSocket('**/*', ws => { faults.push('unexpected WebSocket'); return ws.close(); });
  await page.context().route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    const key = url.pathname.substring(1);
    if (offline || url.origin !== origin || req.method() !== 'GET' || req.frame() !== page.mainFrame() ||
        !Object.hasOwn(files, key) || url.search) {
      faults.push('unexpected request ' + req.url());
      return route.abort();
    }
    loaded.push(key);
    const contentType = !key ? 'text/html' : key.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
    return route.fulfill({ contentType, headers: { 'Referrer-Policy': 'no-referrer' }, body: files[key] });
  });
  await page.goto(origin);
  const loadMs = await page.evaluate(async () => {
    const start = performance.now();
    window.makeFixture = (await import('./fixture.js')).makeFixture;
    return performance.now() - start;
  });
  offline = true;
  await page.context().setOffline(true);
  assert.deepEqual([...loaded].sort(), Object.keys(files).sort());
  return loadMs;
}
async function run(spec, input, row) {
  const browser = await chromium.launch(browserOptions);
  try {
    row.version = browser.version();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    row.loadMs = await provision(page, input.assets[spec.variant], row.faults, row.loaded);
    const measure = await counters(browser, page);
    row.setup = await page.evaluate(async fixture => {
      window.trial = await window.makeFixture(fixture);
      return window.trial.setup;
    }, { count: spec.count, ...input.doc });
    row.warmup = [];
    for (const config of [{ mode: 'burst', batches: (quick ? 1024 : 4096) / spec.count },
      { mode: 'paced', batches: quick ? 10 : 30 }]) {
      row.warmup.push(await page.evaluate(async config => {
        await window.trial.measure(config);
        return window.trial.summary();
      }, config));
    }
    for (const config of spec.phases) {
      assert.deepEqual(row.faults, []);
      row[config.mode] = await measure(config);
    }
    row.receipts = await page.evaluate(() => window.trial.finish());
    await context.close();
    assert.deepEqual(row.faults, []);
  } finally { await browser.close(); }
}

async function main() {
  const order = plan();
  const sources = {};
  for (const name of ['bench', 'assets', 'guest', 'web-host', 'fixture', 'workload', 'metrics', 'report', 'output']) {
    const source = name + '.mjs';
    copyFileSync(join(here, source), join(dir, source));
    sources[source] = sha(readFileSync(join(dir, source)));
  }
  const input = await prepare();
  writeFileSync(join(dir, 'web-bundle.js'), input.assets.web['host.js'], { mode: 0o600 });
  persist('publication', input.doc);
  const machine = { platform: platform(), release: release(), arch: arch(),
    model: cpus()[0].model, cores: cpus().length, ram: totalmem() };
  persist('manifest', { start, quick, repetitions, order, machine, browserOptions, sources, ...input.metadata });
  for (const spec of order) {
    const row = { ...spec, start: now(), faults: [], loaded: [] };
    try {
      await run(spec, input, row);
      row.ok = true;
    } catch (error) {
      row.error = String(error.stack || error);
      row.ok = false;
      throw error;
    } finally {
      row.end = now();
      save(row);
    }
  }
  persist('complete', { start, end: now(), rows: order.length, sha256: sha(readFileSync(rows)) });
}
main().catch(error => {
  persist('failure', { start, end: now(), error: String(error.stack || error) });
  process.exitCode = 1;
});
