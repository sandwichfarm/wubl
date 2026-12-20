// Headless check of the EXPORT window (⌘E). With all track slots filled, it fits the window, the file list
// scrolls, and EXPORT stays on screen: at a laptop-sized window and at the studio's minimum (1180 × 600). Then: an
// export hidden while it runs goes on and comes back, edits and SPACE meanwhile don't reach its file (byte for byte)
// but are kept, and CANCEL stops it with nothing saved and the next export works. Never opens a visible window.
//
//   node tests/e2e/export-dialog.mjs      (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 also writes docs/screenshots/export-*.png (or into WUBL_SHOT_DIR)
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { RING_TRACKS as TRACKS } from '../../packages/engine/src/mix.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1' ? process.env.WUBL_SHOT_DIR ?? join(root, 'docs/screenshots') : null;
const shotName = process.env.WUBL_SHOT_NAME ?? 'export-dialog';
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async (w, h) => {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, acceptDownloads: true });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${url}?starter`);
    await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
    await page.reload();
    await page.mouse.click(w / 2, h / 2);
    await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
    return page;
  };

  for (const [w, h] of [[1440, 900], [1180, 600]]) {
    const page = await open(w, h);
    await page.evaluate((n) => { const s = window.__wubl; while (s.project.tracks.length < n && s.addTrack({ at: s.project.tracks.length }) !== null); }, TRACKS);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+e');
    const dlg = page.locator('[role="dialog"][aria-label="Export"]');
    await dlg.waitFor({ timeout: 5000 });
    await page.locator('.export button', { hasText: /^STEMS$/ }).click();

    const m = await page.evaluate(() => {
      const d = document.querySelector('.export');
      const list = d.querySelector('.tracks');
      const go = d.querySelector('[data-export-go]');
      return {
        rows: list.querySelectorAll('.tr').length, vh: innerHeight,
        bottom: Math.round(d.getBoundingClientRect().bottom), goBottom: Math.round(go.getBoundingClientRect().bottom),
        scrolls: list.scrollHeight > list.clientHeight + 1,
      };
    });
    const at = `${w} × ${h}`;
    check(`${at}: ${TRACKS} tracks listed`, m.rows >= TRACKS, `${m.rows} rows`);
    check(`${at}: the dialog ends inside the window`, m.bottom <= m.vh, `bottom ${m.bottom} / ${m.vh}`);
    check(`${at}: the EXPORT button is on screen`, m.goBottom <= m.vh, `button bottom ${m.goBottom} / ${m.vh}`);
    check(`${at}: the track list scrolls`, m.scrolls);
    if (shots) await page.screenshot({ path: join(shots, `${shotName}-${w}x${h}.png`) });

    // The last track can be reached by scrolling the list, and toggled.
    const last = page.locator('.export .tracks .tr').last();
    await last.scrollIntoViewIfNeeded();
    const lastBox = await last.boundingBox();
    check(`${at}: the last track scrolls into view`, !!lastBox && lastBox.y + lastBox.height <= h, JSON.stringify(lastBox));

    // EXPORT works: back to MIX (empty added tracks have no instrument, so they are not stems) and export.
    await page.locator('.export button', { hasText: /^MIX$/ }).click();
    const go = page.locator('[data-export-go]');
    const dl = page.waitForEvent('download', { timeout: 60000 }).catch(() => null);
    await go.click({ timeout: 3000 }).catch((e) => errors.push(`click EXPORT: ${e.message.split('\n')[0]}`));
    const file = await dl;
    check(`${at}: EXPORT downloads a WAV`, !!file && /\.wav$/i.test(file.suggestedFilename()), file?.suggestedFilename() ?? 'no download');
    await page.close();
  }
  // ---- hide, bring back, edit meanwhile, cancel
  const page = await open(1440, 900);
  const shot = (name) => (shots ? page.screenshot({ path: join(shots, `export-${name}.png`) }) : null);
  const win = page.locator('[role="dialog"][aria-label="Export"]');
  const ev = (f, a) => page.evaluate(f, a);
  const sha = async (d) => createHash('sha256').update(await readFile(await d.path())).digest('hex');
  const rendering = () => page.waitForFunction(() => window.__wubl.studio.exporting && (window.__wubl.exportProgress ?? 0) > 0.02, null, { timeout: 20000 });
  const idle = () => page.waitForFunction(() => !window.__wubl.studio.exporting && window.__wubl.exportProgress === null, null, { timeout: 120000 });
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  // Long enough to hide, edit and cancel in: the scenes' bars stay, at a slow tempo.
  await ev(() => window.__wubl.setBpm(40));
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+e');
  await win.waitFor();
  await shot('options-mix');
  await page.getByRole('button', { name: 'MIX + STEMS', exact: true }).click();
  await shot('options-stems');
  await page.getByRole('button', { name: 'MIX', exact: true }).click();

  const start = async () => { await page.keyboard.press('ControlOrMeta+e'); await win.waitFor(); await page.locator('[data-export-go]').click(); await rendering(); };
  await page.locator('[data-export-go]').click();
  await page.waitForEvent('download', { timeout: 120000 });
  await page.waitForSelector('[data-export-stage="done"]');
  await shot('done');
  check('a finished export lists its file as saved', /SAVED/.test(await win.innerText()));
  const plain = await sha(downloads[0]);
  await page.locator('[data-export-close]').click();

  await start();
  check('while it renders the window offers HIDE and CANCEL', (await page.locator('[data-export-hide]').count()) === 1 && (await page.locator('[data-export-cancel]').count()) === 1);
  await page.locator('[data-export-hide]').click();
  await win.waitFor({ state: 'detached' });
  check('hidden, the export goes on', await ev(() => window.__wubl.studio.exporting));
  check('hidden, the status bar shows progress and reopens the export', /^RENDERING · \d+%$/.test((await page.locator('[data-render-status]').innerText()).trim())
    && (await page.locator('[data-export-chip]').innerText()).trim() === 'SHOW EXPORT');
  check('hidden, the header button still works', await page.locator('[data-export-open]').isEnabled());
  // Edits, an undo, SPACE, a launch and a live note while it renders.
  const during = await ev(() => {
    const s = window.__wubl;
    const ref = s.project.tracks[0].instrument;
    const spec = s.hello(ref).params.find((p) => !p.options);
    s.setParam(ref.id, spec.id, spec.max);
    s.setTrack?.(1, { mute: true });
    s.edit((p) => ({ ...p, masterVolume: -20, tracks: p.tracks.map((t, i) => (i === 1 ? { ...t, mute: true, effects: [] } : t)) }));
    s.setBpm(41); s.undo();
    s.togglePlay(); s.launch(0, 0); s.launchScene(0); s.noteOn(60); s.noteOff(60);
    return { exporting: s.studio.exporting, playing: s.studio.scheduler.playing, status: s.status, param: [ref.id, spec.id, spec.max], snapshot: s.studio.project.masterVolume ?? 0 };
  });
  await page.keyboard.press('Space');
  check('SPACE and launches wait for the render, and say so', during.exporting && !during.playing && /rendering/.test(during.status), JSON.stringify(during));
  check('the render keeps the song it started with', during.snapshot !== -20);
  await shot('hidden');
  await page.locator('[data-export-chip]').click();
  await win.waitFor();
  check('the chip brings the running export back', (await win.getAttribute('data-export-stage')) === 'rendering');
  await shot('running');
  await page.keyboard.press('Escape');
  await page.locator('[data-export-open]').click();
  check('so does the header button', (await win.getAttribute('data-export-stage')) === 'rendering');
  await page.keyboard.press('ControlOrMeta+e');
  await win.waitFor({ state: 'detached' });
  await idle();
  await page.waitForSelector('[data-export-chip="done"]');
  check('edits and SPACE meanwhile never reach the file', downloads.length === 2 && (await sha(downloads[1])) === plain, `${downloads.length} downloads`);
  const after = await ev(([id, k]) => {
    const s = window.__wubl;
    return { master: s.project.masterVolume, engine: s.studio.project.masterVolume, mute: s.studio.project.tracks[1].mute, param: s.studio.project.tracks[0].instrument.params[k], same: s.studio.project === s.project };
  }, during.param);
  check('the edits are kept and the engine has them afterwards', after.same && after.master === -20 && after.mute && after.param === during.param[2], JSON.stringify(after));
  const gone = await page.waitForFunction((tracks) => {
    const s = window.__wubl;
    const ids = s.project.tracks.flatMap((t) => [t.instrument, ...t.effects]).filter(Boolean).map((d) => d.id);
    return s.studio.deviceInfos().every((d) => d.track >= tracks || ids.includes(d.instanceId));
  }, TRACKS, { timeout: 5000 }).then(() => true, () => false);
  check('modules removed meanwhile close once it ends', gone);
  // The disturbed song renders differently: the comparison above can tell.
  await start();
  await page.locator('[data-export-hide]').click();
  await page.waitForSelector('[data-export-chip="done"]', { timeout: 120000 });
  check('the next export has the edits', downloads.length === 3 && (await sha(downloads[2])) !== plain);

  const before = downloads.length;
  await start();
  const t0 = Date.now();
  await page.locator('[data-export-cancel]').click();
  await idle();
  check('CANCEL stops the render at once', Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  await page.waitForSelector('[data-export-stage="options"]');
  check('after CANCEL the options are back', (await page.locator('[data-export-go]').count()) === 1);
  check('a cancelled export says so', /export cancelled/.test(await ev(() => window.__wubl.status)));
  await page.locator('[data-export-go]').click();
  await page.waitForSelector('[data-export-stage="done"]', { timeout: 120000 });
  check('nothing was saved by the cancelled one, and the next export works', downloads.length === before + 1 && (await sha(downloads[before])) === (await sha(downloads[2])), `${downloads.length - before} downloads`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  check('playback works again', await page.waitForFunction(() => window.__wubl.playing, null, { timeout: 5000 }).then(() => true, () => false));
  await page.close();
  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
