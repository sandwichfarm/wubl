// Headless check that an export never passes off a broken render as a good one. Faults are put into the running studio:
// the render's transport is stopped partway (how a six-minute song came out silent from 3:56), a module holds back its
// blocks for longer than the stall time and then answers (the export waits, then finishes with identical bytes), a
// module never answers (START OVER restarts it and the file is identical), and a module that cannot run
// (nothing is saved unless EXPORT WITHOUT IT is chosen).
//
//   node tests/e2e/export-failure.mjs      (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 WUBL_SHOT_DIR=… also writes export-*.png there
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1' ? process.env.WUBL_SHOT_DIR ?? join(root, 'docs/screenshots') : null;
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: 'ignore' });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
let browser;
try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  const errors = [], downloads = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('download', (d) => downloads.push(d));
  const ev = (f, a) => page.evaluate(f, a);
  const stage = (s, timeout = 120000) => page.waitForSelector(`[data-export-stage="${s}"]`, { timeout });
  const shot = (name) => (shots ? page.screenshot({ path: join(shots, `export-${name}.png`) }) : null);
  const win = page.locator('[role="dialog"][aria-label="Export"]');
  const sha = async (d) => createHash('sha256').update(await readFile(await d.path())).digest('hex');
  const saved = async (n) => { for (let i = 0; i < 100 && downloads.length < n; i++) await page.waitForTimeout(50); return downloads.length === n; };
  const partway = () => page.waitForFunction(() => window.__wubl.studio.exporting && window.__wubl.exportProgress > 0.3, null, { timeout: 60000, polling: 5 });

  await page.goto(`${url}?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(720, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  await ev(() => window.__wubl.setBpm(40));
  await page.keyboard.press('Escape');
  const start = async () => { await page.keyboard.press('ControlOrMeta+e'); await win.waitFor(); await page.locator('[data-export-go]').click(); };
  const close = () => page.locator('[data-export-close]').click();

  await start();
  await stage('done');
  check('a whole export is saved', await saved(1));
  const plain = await sha(downloads[0]);
  await close();

  // ---- the transport of the render stops partway
  await start();
  await partway();
  await ev(() => window.__wubl.studio.renderScheduler.stop());
  await stage('failed');
  const why = await win.locator('[role="alert"]').innerText();
  check('a render that ends early fails and says where', /stopped at \d+:\d\d of \d+:\d\d/.test(why), why);
  check('nothing was saved', downloads.length === 1 && /NOT SAVED/.test(await win.innerText()));
  check('the status does not say exported', !/^exported/.test(await ev(() => window.__wubl.status)), await ev(() => window.__wubl.status));
  await shot('failed');
  await close();
  await page.keyboard.press('ControlOrMeta+e');
  await stage('options');
  await page.locator('[data-export-go]').click();
  await partway();
  await ev(() => window.__wubl.studio.renderScheduler.stop());
  await stage('failed');
  await page.locator('[data-export-retry]').click();
  await stage('done');
  check('RETRY gives the whole song, byte for byte', (await saved(2)) && (await sha(downloads[1])) === plain);
  await close();

  // ---- a module goes quiet, then answers
  const mute = () => ev(() => {
    const s = window.__wubl.studio, d = [...s.devices.values()].find((x) => x.info.slot === 0 && x.info.track === 0);
    const send = d.handle.send, kept = [];
    d.handle.send = (m) => { if (m.type === 'render') kept.push(m); else send.call(d.handle, m); };
    window.__answer = () => { d.handle.send = send; for (const m of kept) send.call(d.handle, m); };
  });
  await start();
  await partway();
  await mute();
  await page.waitForSelector('[data-export-waiting]', { timeout: 30000 });
  const note = await page.locator('[data-export-waiting]').innerText();
  check('a module gone quiet holds the export and is named', /on track 1 stopped answering at \d+:\d\d of \d+:\d\d/.test(note), note);
  check('held, not failed and not saved', (await ev(() => window.__wubl.studio.exporting)) && downloads.length === 2);
  await shot('waiting');
  await ev(() => window.__answer());
  await stage('done');
  check('once it answers the export goes on, byte for byte the same', (await saved(3)) && (await sha(downloads[2])) === plain);
  await close();

  // ---- a module never answers: START OVER
  await start();
  await partway();
  await mute();
  await page.waitForSelector('[data-export-waiting]', { timeout: 30000 });
  await page.locator('[data-export-retry]').click();
  await stage('done');
  check('START OVER restarts the module and gives the whole song, byte for byte', (await saved(4)) && (await sha(downloads[3])) === plain);
  await close();

  // ---- a module that cannot run is named
  await ev(() => {
    const s = window.__wubl.studio, d = [...s.devices.values()].find((x) => x.info.slot === 0 && x.info.track === 0);
    window.__recover = s.recover; s.recover = async () => [];
    s.autoRecover = () => {};
    s.stopDevice(d, 'a test stopped it');
  });
  const had = downloads.length;
  await start();
  await stage('failed');
  const cannot = await win.locator('[role="alert"]').innerText();
  check('a module that cannot run fails the export and is named', /on track 1 could not run/.test(cannot), cannot);
  check('nothing was saved without it', downloads.length === had && /NOT SAVED/.test(await win.innerText()));
  await shot('module');
  await page.locator('[data-export-without]').click();
  await stage('done');
  const missing = await page.locator('[data-export-missing]').innerText().catch(() => '');
  check('EXPORT WITHOUT IT saves the rest and says INCOMPLETE', /on track 1/.test(missing) && /INCOMPLETE/.test(await win.innerText()), missing);
  await shot('incomplete');
  await ev(() => { const s = window.__wubl.studio; s.recover = window.__recover; delete s.autoRecover; });
  await page.locator('[data-export-retry]').click();
  await stage('rendering');
  await stage('done');
  check('RETRY brings it back and gives the whole song, byte for byte', (await saved(6)) && (await page.locator('[data-export-missing]').count()) === 0 && (await sha(downloads[5])) === plain);
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await browser?.close();
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
