// Headless e2e: a song that uses modules written here travels with them. Never opens a visible window.
//
// Profile A writes two modules (FUZZSAW, an instrument, and SOFTLP, an effect), puts them on track 1 and saves
// with ⌘S: the download is a .wubl.zip with the modules inside. Profile B (empty, a fresh browser profile) opens
// the project JSON alone, the old way: both modules stay stopped ("module bytes are not on this machine"). Profile C
// (empty too) opens the zip: both modules are kept, run, join the LOAD list and play.
//
//   node tests/e2e/song-file.mjs                (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 node tests/e2e/song-file.mjs   also writes docs/song-file/*.png
import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { FUZZSAW, SOFTLP } from './fixtures/modules.mjs';
import { DEVICE_RUNTIME } from '../../apps/studio/src/generated/device-runtime.ts';
import { wrapModule } from '../../apps/studio/src/module-source.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
// fflate is the studio's dependency, not the root's.
const { strFromU8, unzipSync } = createRequire(join(root, 'apps/studio/package.json'))('fflate');
const shots = process.env.WUBL_SHOTS === '1';
const SHOTS = join(root, 'docs/song-file');
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shot = async (page, name) => { if (shots) { await mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };

async function profile(browser, url, query = '') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${url}${query}`);
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length > 0 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  return { context, page, errors };
}

/** Open a song file through FILE → Open (the hidden file input). */
async function openFile(page, path) {
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles(path);
}

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });

  // A: write two modules, put them on track 1, save.
  const a = await profile(browser, url, '?starter');
  const fuzz = wrapModule('FUZZSAW', FUZZSAW, DEVICE_RUNTIME);
  const lp = wrapModule('SOFTLP', SOFTLP, DEVICE_RUNTIME);
  const put = await a.page.evaluate(async ([fuzz, lp]) => {
    const s = window.__wubl;
    s.edit((p) => ({ ...p, name: 'night bus' }));
    const r1 = await s.loadBytes(fuzz, { title: 'FUZZSAW', track: 0, source: 'fuzzsaw' });
    const r2 = await s.loadBytes(lp, { title: 'SOFTLP', track: 0 });
    return [r1, r2];
  }, [fuzz, lp]);
  check('A: both modules written and placed', put.every((r) => r.ok), JSON.stringify(put.map((r) => r.ok ? r.kind.slice(0, 15) : r.reason)));
  const kinds = put.map((r) => r.kind);
  await a.page.waitForFunction((kinds) => kinds.every((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming')), kinds, { timeout: 20000 });
  const json = await a.page.evaluate(() => JSON.stringify(window.__wubl.project));
  const dl = a.page.waitForEvent('download');
  await a.page.keyboard.press('Meta+Shift+s');
  const download = await dl;
  const zipPath = join(root, 'test-results/song-file/night-bus.wubl.zip');
  await mkdir(dirname(zipPath), { recursive: true });
  await download.saveAs(zipPath);
  check('A: ⌘⇧S downloads a .wubl.zip', download.suggestedFilename() === 'night-bus.wubl.zip', download.suggestedFilename());
  await a.page.waitForTimeout(150);
  const flash = await a.page.evaluate(() => window.__wubl.status);
  console.log(`      flash: ${flash}`);
  await shot(a.page, 'save-zip');
  const files = unzipSync(new Uint8Array(await readFile(zipPath)));
  const names = Object.keys(files).sort();
  console.log(`      zip: ${names.join(', ')}`);
  check('A: the zip holds the project and both modules', names.includes('project.json') && names.includes('modules.json') && kinds.every((k) => names.includes(`modules/${k.slice(7)}.html`)));
  check('A: the modules in the zip are the bytes written', strFromU8(files[`modules/${kinds[0].slice(7)}.html`]) === fuzz);
  const meta = JSON.parse(strFromU8(files['modules.json']));
  check('A: modules.json keeps titles and source', meta[kinds[0]]?.title === 'FUZZSAW' && meta[kinds[0]]?.source === 'fuzzsaw', JSON.stringify(meta[kinds[0]]));
  check('A: no page errors', a.errors.length === 0, a.errors.slice(0, 2).join(' | '));
  await a.context.close();

  // B: a fresh profile opens the project JSON alone (what Save wrote before): the modules can't run.
  const jsonPath = join(root, 'test-results/song-file/night-bus.wubl.json');
  await (await import('node:fs/promises')).writeFile(jsonPath, json);
  const b = await profile(browser, url);
  await openFile(b.page, jsonPath);
  await b.page.waitForFunction((kinds) => kinds.every((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'stopped')), kinds, { timeout: 20000 });
  const bErr = await b.page.evaluate((k) => window.__wubl.devices.find((d) => d.kind === k)?.error, kinds[0]);
  check('B: JSON alone in a fresh profile leaves the modules stopped', /not on this machine/.test(bErr ?? ''), bErr);
  await b.page.waitForTimeout(300);
  await shot(b.page, 'open-json-fresh-profile');
  await b.context.close();

  // C: a fresh profile opens the zip: the modules come with it.
  const c = await profile(browser, url);
  await openFile(c.page, zipPath);
  await c.page.waitForFunction((kinds) => kinds.every((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming')), kinds, { timeout: 20000 });
  const cState = await c.page.evaluate((kinds) => {
    const s = window.__wubl;
    return {
      name: s.project.name,
      hello: kinds.map((k) => s.devices.find((d) => d.kind === k)?.hello?.name),
      loaded: kinds.map((k) => s.loaded.find((m) => m.address === k)),
    };
  }, kinds);
  check('C: the zip opens in a fresh profile', cState.name === 'night bus', cState.name);
  check('C: both modules run', cState.hello.join() === 'FUZZSAW,SOFTLP', cState.hello.join());
  check('C: both join the LOAD list with their role', cState.loaded[0]?.role === 'instrument' && cState.loaded[1]?.role === 'effect', JSON.stringify(cState.loaded.map((m) => m?.role)));
  // They play: a note on track 1 reaches the master meter.
  const peak = await c.page.evaluate(async () => {
    const s = window.__wubl;
    s.pick(0);
    let max = 0;
    s.noteOn(48, 0.9);
    for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 20)); max = Math.max(max, ...s.meters.master); }
    s.noteOff(48);
    return max;
  });
  check('C: FUZZSAW from the zip makes sound', peak > 0.01, peak.toFixed(3));
  await c.page.waitForTimeout(400);
  await openFile(c.page, zipPath); // again, for the flash in the screenshot
  await c.page.waitForFunction((kinds) => kinds.every((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming')), kinds, { timeout: 20000 });
  await c.page.waitForTimeout(150);
  await shot(c.page, 'open-zip-fresh-profile');
  check('C: no page errors', c.errors.length === 0, c.errors.slice(0, 2).join(' | '));
  await c.context.close();
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
