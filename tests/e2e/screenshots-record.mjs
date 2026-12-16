// Screenshots of the RECORD view in the real studio, for docs/audio.md and the PR.
// Headless only (never opens a window); Chromium's fake microphone; 1440×900 at 2× into docs/screenshots/record-*.png.
//
//   node tests/e2e/screenshots-record.mjs      (expects apps/studio/dist to be built; WUBL_PORT overrides 4343)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4343';
const BASE = `http://127.0.0.1:${PORT}`;
const out = join(root, 'docs/screenshots');
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`${BASE}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await context.grantPermissions(['microphone'], { origin: BASE });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${BASE}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-samples'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 5 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const shot = async (name) => { await page.mouse.move(1, 1); await page.waitForTimeout(300); await page.screenshot({ path: join(out, `record-${name}.png`) }); console.log(`record-${name}.png`); };

  await page.keyboard.press('5');
  await page.waitForFunction(() => window.__wubl.live === 'on', null, { timeout: 10000 });
  await page.waitForTimeout(2500);
  await shot('ready');
  await page.click('[data-record-bars="2"]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__wubl.take?.phase === 'waiting', null, { timeout: 10000 });
  await page.waitForTimeout(600);
  await shot('count-in');
  await page.waitForFunction(() => window.__wubl.take?.phase === 'recording' && window.__wubl.take.seconds > 2.2, null, { timeout: 15000 });
  await shot('recording');
  await page.waitForFunction(() => !window.__wubl.take && window.__wubl.reviewTake, null, { timeout: 20000 });
  if (await page.evaluate(() => window.__wubl.playing)) await page.evaluate(() => window.__wubl.togglePlay());
  await page.waitForTimeout(800);
  await shot('review');
  await browser.close();
} finally { server.kill(); }
