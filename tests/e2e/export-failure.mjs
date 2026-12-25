// Headless check that an export never passes off a broken render as a good one. Faults are put into the running studio:
// the render's transport is stopped partway (how a six-minute song came out silent from 3:56), a module holds back its
// blocks for longer than the stall time and then answers (the export waits, then finishes with identical bytes), a
// module never answers (START OVER restarts it and the file is identical), and a module that cannot run
// (nothing is saved unless EXPORT WITHOUT IT is chosen).
//
//   node tests/e2e/export-failure.mjs      (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 WUBL_SHOT_DIR=… also writes export-*.png there
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { holdReplies, prepareReplyHold } from './fixtures/flow.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1' ? process.env.WUBL_SHOT_DIR ?? join(root, 'docs/screenshots') : null;
const server = await startPreview();
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
let browser;
try {
  const url = `${previewOrigin}/`;
  browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  await page.addInitScript(prepareReplyHold);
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
  await ev(() => {
    const s = window.__wubl;
    s.setBpm(40);
    // A follow STOP on an unrelated empty row cannot excuse a cut-off export.
    s.edit((p) => ({ ...p, scenes: p.scenes.map((row, i) => i === p.scenes.length - 1
      ? { ...row, follow: { action: 'stop', bars: 1 } } : row) }));
  });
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
    const send = d.handle.send;
    d.handle.send = (m) => { if (m.type !== 'render') send.call(d.handle, m); };
  });
  await start();
  await partway();
  const instance = await ev(() => window.__wubl.devices.find(d => d.slot === 0 && d.track === 0).instanceId);
  const resume = await holdReplies(page, instance);
  await page.waitForSelector('[data-export-waiting]', { timeout: 30000 });
  const note = await page.locator('[data-export-waiting]').innerText();
  check('a module gone quiet holds the export and is named', /on track 1 stopped answering at \d+:\d\d of \d+:\d\d/.test(note), note);
  check('held, not failed and not saved', (await ev(() => window.__wubl.studio.exporting)) && downloads.length === 2);
  await shot('waiting');
  // Cross the live timeout even if the UI displayed its warning a tick early.
  await page.waitForTimeout(1000);
  const held = await resume();
  check('the guest held actual FLOW replies beyond the live deadline', held.ms >= 5000 && held.count > 0, JSON.stringify(held));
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
  if (shots) await win.screenshot({ path: join(shots, 'export-recovery.png') });
  // The first choice covers the missing drums alone. A later failure must
  // still be reported before a file can be downloaded without both tracks.
  await ev(() => {
    const s = window.__wubl.studio;
    const second = [...s.devices.values()].find((x) => x.info.slot === 0 && x.info.track === 1);
    s.stopDevice(second, 'a second instrument stopped');
  });
  await page.locator('[data-export-without]').click();
  await win.locator('[role="alert"]').filter({ hasText: /on track 2 could not run/ }).waitFor();
  check('omitting track 1 does not authorize omitting track 2', downloads.length === had && /NOT SAVED/.test(await win.innerText()));
  await page.locator('[data-export-without]').click();
  await stage('done');
  const missing = await page.locator('[data-export-missing]').getAttribute('title');
  check('EXPORT WITHOUT IT saves the rest and marks both omissions INCOMPLETE', /on track 1/.test(missing) && /on track 2/.test(missing) && /INCOMPLETE/.test(await win.innerText()), missing);
  await shot('incomplete');
  await ev(() => { const s = window.__wubl.studio; s.recover = window.__recover; delete s.autoRecover; });
  await page.locator('[data-export-retry]').click();
  await stage('rendering');
  await stage('done');
  check('RETRY brings it back and gives the whole song, byte for byte', (await saved(6)) && (await page.locator('[data-export-missing]').count()) === 0 && (await sha(downloads[5])) === plain);

  // ---- a hidden job remains reviewable, but its choices cannot export a newly opened project.
  await close();
  await ev(() => {
    const s = window.__wubl, studio = s.studio;
    const instrument = [...studio.devices.values()].find((d) => d.info.track === 0 && d.info.slot === 0);
    s.edit((p) => ({ ...p, name: 'Retry Source' }));
    studio.autoRecover = () => {};
    studio.stopDevice(instrument, 'a test stopped it');
    const recover = studio.recover;
    studio.recover = () => new Promise((resolve) => {
      window.finishExportRecovery = () => { studio.recover = recover; resolve([]); };
    });
  });
  const savedBeforeSwitch = downloads.length;
  await start();
  await page.waitForFunction(() => typeof window.finishExportRecovery === 'function');
  await win.locator('[data-export-hide]').click();
  await win.waitFor({ state: 'hidden' });
  await ev(() => window.finishExportRecovery());
  const failedChip = page.locator('[data-export-chip="failed"]');
  await failedChip.waitFor();
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New project/ }).click();
  await page.waitForFunction(() => window.__wubl.project.name === 'untitled' && window.__wubl.project.tracks.every((t) => !t.instrument));
  await failedChip.click();
  await stage('failed');
  check('a background failure can be reviewed after opening another project', /Couldn.t export Retry Source/.test(await win.innerText()));
  check('the old failure cannot retry or export without a module in the new project', await win.locator('[data-export-retry], [data-export-without]').count() === 0 && downloads.length === savedBeforeSwitch);
  await win.locator('[data-export-again]').click();
  await stage('options');
  check('a fresh export opens the current project options', /Export untitled/.test(await win.innerText()));
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await browser?.close();
  await server.close();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
