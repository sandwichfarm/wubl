// Headless check that the EXPORT dialog (⌘E) fits the window however many tracks the song has: with a full song
// the dialog stops at the window's bottom edge, the track list scrolls, and the EXPORT button stays on screen
// and exports. Checked at a laptop-sized window and at the studio's minimum (1180 × 600). Never opens a visible window.
//
//   node tests/e2e/export-dialog.mjs      (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 also writes docs/screenshots/export-dialog-*.png
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { RING_TRACKS as TRACKS } from '../../packages/engine/src/mix.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1' ? join(root, 'docs/screenshots') : null;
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

  for (const [w, h] of [[1440, 900], [1180, 600]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, acceptDownloads: true });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${url}?starter`);
    await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
    await page.reload();
    await page.mouse.click(w / 2, h / 2);
    await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
    await page.evaluate((n) => { const s = window.__wubl; while (s.project.tracks.length < n && s.addTrack({ at: s.project.tracks.length }) !== null); }, TRACKS);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+e');
    const dlg = page.locator('[role="dialog"][aria-label="Export"]');
    await dlg.waitFor({ timeout: 5000 });
    await page.locator('.export button', { hasText: /^STEMS$/ }).click();

    const m = await page.evaluate(() => {
      const d = document.querySelector('.export');
      const list = d.querySelector('.tracks');
      const go = d.querySelector('.foot .hot');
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
    const go = page.locator('.export .foot .hot');
    const dl = page.waitForEvent('download', { timeout: 60000 }).catch(() => null);
    await go.click({ timeout: 3000 }).catch((e) => errors.push(`click EXPORT: ${e.message.split('\n')[0]}`));
    const file = await dl;
    check(`${at}: EXPORT downloads a WAV`, !!file && /\.wav$/i.test(file.suggestedFilename()), file?.suggestedFilename() ?? 'no download');
    await page.close();
  }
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
