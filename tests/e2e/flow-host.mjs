/** Exercise the production host, worker entries and generated registries without opening an audio device. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { build, preview } from 'vite';
import { rustModules } from '../../apps/studio/wasm.ts';
import { exerciseSurface } from './flow-host-surface.mjs';
import { exerciseHistoricalTorus } from './flow-host-legacy.mjs';
import { buildSampleProof } from './fixtures/sample-proof/build.mjs';
import { assertSampleRejections } from './fixtures/sample-proof/rejections.mjs';

const saved = process.env.WUBL_FLOW_HOST_BUNDLE;
const outDir = saved ? resolve(saved) : await mkdtemp(join(tmpdir(), 'wubl-flow-host-'));
const config = { configFile: false, root: resolve('apps/studio'), logLevel: 'error' };

async function bundle() {
  await mkdir(outDir, { recursive: true });
  await build({
    ...config,
    base: './',
    resolve: { alias: { '@wubl/host': createRequire(resolve('apps/studio/package.json')).resolve('@wubl/host') } },
    plugins: [rustModules()],
    worker: { format: 'es', plugins: () => [rustModules()] },
    build: {
      target: 'es2022', outDir, emptyOutDir: false, copyPublicDir: false,
      minify: saved ? false : 'oxc', sourcemap: saved ? 'hidden' : false,
      rolldownOptions: {
        input: resolve('tests/e2e/flow-host-browser.mjs'),
        output: { entryFileNames: 'assets/flow-host.js' },
      },
    },
  });
  const bytes = buildSampleProof();
  const rejected = assertSampleRejections(bytes);
  const digest = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(outDir, 'assets', digest + '.wasm'), bytes);
  console.log(JSON.stringify({ sampleProof: digest, bytes: bytes.length, rejected }));
  const html = `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="frame-src 'none'">
    <meta name="referrer" content="no-referrer">
    <link rel="icon" href="data:,">
    <title>FLOW host</title><main data-sample-proof="${digest}"></main>
    <script type="module" src="./assets/flow-host.js"></script>`;
  await writeFile(join(outDir, 'index.html'), html);
  return preview({ ...config, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
}

async function exercise(browser, origin) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.route(/^https?:\/\//, route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    errors.push('Unexpected request to ' + url.origin);
    return route.abort();
  });
  await page.goto(origin);
  await page.waitForFunction(() => typeof window.flowHostTest === 'function');
  const modes = {};
  for (const mode of ['main', 'sink', 'combined']) {
    const result = await page.evaluate(place => window.flowHostTest(place), mode);
    assert.deepEqual(result, { chains: mode === 'main' ? 0 : 9, leaks: 0, failures: [] });
    modes[mode] = result;
  }
  await exerciseSurface(page);
  if (browser.browserType().name() === 'chromium') await exerciseHistoricalTorus(page);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ engine: browser.browserType().name(), version: browser.version(), modes }));
  await page.close();
}

function launch(engine = 'chromium') {
  if (engine === 'firefox') return firefox.launch({ headless: true, firefoxUserPrefs: { 'media.volume_scale': '0.0' } });
  if (engine === 'webkit') return webkit.launch({ headless: true });
  assert.equal(engine, 'chromium');
  return chromium.launch({ headless: true, args: ['--mute-audio'] });
}

const engines = process.env.WUBL_FLOW_HOST_BROWSER ||
  (process.env.WUBL_V8_SNAPSHOTS ? 'chromium' : process.env.WUBL_ENGINES || 'chromium');
let server;
try {
  server = await bundle();
  const address = server.httpServer.address();
  for (const name of engines.split(',').map(s => s.trim())) {
    const browser = await launch(name);
    try { await exercise(browser, 'http://127.0.0.1:' + address.port); }
    finally { await browser.close(); }
  }
} finally {
  await server?.close();
  if (!saved) await rm(outDir, { recursive: true, force: true });
}
