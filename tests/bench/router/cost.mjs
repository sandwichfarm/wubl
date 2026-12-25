// Measure only dispatch from a port snapshot to a checked delivery hook.
// Run after the router trial build and wasm-bindgen on the handoff example.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser } from '../../e2e/fixtures/static-probe.mjs';

const [generated, probe, out, alternate] = process.argv.slice(2);
assert(generated && probe && out, 'Expected generated directory, probe directory, new output file and optional comparison directory');
const fixtures = new Map([['/dispatch.mjs', join(import.meta.dirname, 'dispatch.mjs')]]);
for (const name of ['adapter.mjs', 'reference.mjs', 'inc.mjs', 'router.js', 'router_bg.wasm'])
  fixtures.set('/' + name, join(generated, name));
for (const name of ['handoff.js', 'handoff_bg.wasm']) fixtures.set('/' + name, join(probe, name));
if (alternate) {
  for (const name of ['alternate.js', 'alternate_bg.wasm']) fixtures.set('/' + name, join(alternate, name));
}
const hashes = Object.fromEntries([...fixtures].map(([name, path]) =>
  [name, createHash('sha256').update(readFileSync(path)).digest('hex')]));
const rounds = Number(process.env.TRIALS ?? (alternate ? 12 : 10)), iterations = Number(process.env.ITERATIONS ?? 60000);
for (const n of [rounds, iterations]) assert(Number.isSafeInteger(n) && n > 0);
const url = 'https://bench.invalid';
const results = [];
const engines = (process.env.WUBL_ENGINES ?? 'chromium').split(',');
for (const engine of engines) {
  const browser = await launchBrowser(engine);
  try {
    for (const [kind, links] of [['render', 1], ['render', 30], ['insert', 30], ['block', 30]]) {
      const page = await browser.newPage({ serviceWorkers: 'block' });
      await page.route('**/*', route => {
        const { origin, pathname } = new URL(route.request().url());
        if (origin !== url) return route.abort();
        if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="data:,">' });
        const path = fixtures.get(pathname);
        if (!path) return route.abort();
        return route.fulfill({ path, contentType: path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
      });
      await page.goto(url);
      const rows = await page.evaluate(async opts => {
        const { compare } = await import('./dispatch.mjs');
        return compare(opts);
      }, { kind, links, rounds, iterations, alternate: !!alternate });
      for (const row of rows) {
        assert(Number.isFinite(row.us) && row.us > 0, 'Raise ITERATIONS for ' + JSON.stringify(row));
        results.push({ engine, version: browser.version(), ...row });
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
assert.equal(results.length, engines.length * 4 * (alternate ? 6 : 5) * rounds);
writeFileSync(out, JSON.stringify({ hashes, results }) + '\n', { flag: 'wx' });
