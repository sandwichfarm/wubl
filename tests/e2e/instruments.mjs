// Headless e2e for the living instruments (LI-001): one studio preview server and one headless Chromium,
// shared by every test in tests/e2e/instruments/. Never opens a visible window.
//
//   node tests/e2e/instruments.mjs              every test, in file order
//   node tests/e2e/instruments.mjs foundation   one test by id (its file name without .mjs)
//   WUBL_PORT=5310 node tests/e2e/instruments.mjs   use (and require) that port for the preview server
//
// Expects apps/studio/dist to be built (pnpm test:e2e builds it first). Each test file exports
//   export const title = 'what it shows';
//   export async function run(ctx) { ... }
// where ctx = { url, root, browser, check(name, ok, detail?), open(query?) → { page, errors, context } }.
// `open` gives a fresh studio page (empty storage, the starter song, every device streaming); pages and their
// contexts are closed after the test. A test fails if any check fails or it throws.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const dir = join(root, 'tests/e2e/instruments');
const only = process.argv[2];
const files = readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort().filter((f) => !only || basename(f, '.mjs') === only);
if (!files.length) { console.error(only ? `no instrument test "${only}" in tests/e2e/instruments` : 'no instrument tests'); process.exit(1); }

const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

let failures = 0;
let browser;
try {
  const url = `http://127.0.0.1:${PORT}/`;
  let up = false;
  for (let i = 0; i < 300 && !up; i++) { try { up = (await fetch(url)).ok; } catch {} if (!up) await new Promise((r) => setTimeout(r, 100)); }
  if (!up) throw new Error(`preview server did not start on ${PORT}\n${serverLog}`);
  browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });

  for (const file of files) {
    const id = basename(file, '.mjs');
    const mod = await import(pathToFileURL(join(dir, file)).href);
    console.log(`\n── ${id}${mod.title ? `: ${mod.title}` : ''}`);
    let local = 0;
    const contexts = [];
    const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) local++; };
    const open = async (query = '?starter') => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      contexts.push(context);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(`${url}${query}`);
      await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
      await page.reload();
      await page.mouse.click(700, 450);
      await page.waitForFunction(() => window.__wubl?.devices.length > 0 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
      return { page, errors, context };
    };
    try {
      await mod.run({ url, root, browser, check, open });
    } catch (e) {
      check(`${id} ran to the end`, false, e?.stack ?? String(e));
    } finally {
      for (const c of contexts) await c.close().catch(() => {});
    }
    console.log(local ? `${id}: ${local} failed` : `${id}: ok`);
    failures += local;
  }
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await browser?.close();
  server.kill();
}
console.log(failures ? `\n${failures} instrument check(s) failed` : '\nall instrument checks passed');
process.exit(failures ? 1 : 0);
