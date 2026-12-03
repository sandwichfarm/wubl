// Headless check of the minimum viewport: below 1180 × 600 the studio isn't shown (on a small screen it never
// starts), the "too small" screen is, with its three.js field answering to the mouse, taps, tilt and shake.
// Growing the window starts the studio; shrinking it covers it again and keeps keys from reaching it.
// The header fits at every width from the minimum up. Writes the PR screenshots. Never opens a visible window.
//
//   node tests/e2e/viewport.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shots = join(root, 'docs/screenshots');

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); };

  // ---------------------------------------------------------------- a small desktop window
  const page = await browser.newPage({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 2 });
  watch(page);
  await page.goto(`${url}?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.waitForFunction(() => (window.__gate?.stats.frames ?? 0) > 10, null, { timeout: 15000 }).catch(() => {});
  const g = await page.evaluate(() => ({
    gate: !!document.querySelector('[data-too-small]'), title: document.querySelector('#gate-title')?.textContent,
    studio: !!window.__wubl, frames: document.querySelectorAll('iframe[data-instance]').length, w: document.querySelector('[data-gate-w]')?.textContent,
    drawn: window.__gate?.stats.frames ?? 0,
  }));
  check('1000 × 640: the "too small" screen, not the studio', g.gate && !g.studio && g.frames === 0, JSON.stringify(g));
  check('on a desktop it says viewport, and shows the size against the minimum', g.title?.includes('viewport') && g.w === '1000 / 1180', `${g.title} · ${g.w}`);
  check('the three.js field is drawing', g.drawn > 10, `${g.drawn} frames`);
  const r0 = await page.evaluate(() => window.__gate.stats.ripples);
  await page.mouse.move(300, 500);
  await page.mouse.move(800, 420, { steps: 6 });
  await page.mouse.click(620, 520);
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({ ripples: window.__gate.stats.ripples, tilt: window.__gate.stats.tilt }));
  check('moving and clicking make ripples and swing the camera', after.ripples > r0 + 1 && Math.abs(after.tilt.x) > 0.05, JSON.stringify(after));
  await page.screenshot({ path: join(shots, 'viewport-gate-desktop.png') });

  // ---------------------------------------------------------------- grow it: the studio starts
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 20000 }).catch(() => {});
  const grown = await page.evaluate(() => ({ gate: !!document.querySelector('[data-too-small]'), studio: !!window.__wubl, gateRunning: !!document.querySelector('[data-too-small] canvas') }));
  check('growing past the minimum lifts the screen and starts the studio', !grown.gate && grown.studio, JSON.stringify(grown));

  // The header fits at every width from the minimum up.
  const over = [];
  for (const w of [1180, 1200, 1240, 1280, 1320, 1360, 1400, 1440, 1480, 1600]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.waitForTimeout(150);
    const r = await page.evaluate(() => { const h = document.querySelector('header'); return { need: h.scrollWidth, have: h.clientWidth }; });
    if (r.need > r.have) over.push(`${w}: ${r.need}>${r.have}`);
  }
  check('the header fits at every width from 1180 to 1600', over.length === 0, over.join(', '));
  await page.setViewportSize({ width: 1180, height: 600 });
  await page.waitForTimeout(200);
  check('exactly 1180 × 600 shows the studio', await page.evaluate(() => !document.querySelector('[data-too-small]')));

  // ---------------------------------------------------------------- shrink it again: covered, and deaf to keys
  await page.mouse.click(700, 400);
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.waitForTimeout(600);
  const playing0 = await page.evaluate(() => window.__wubl.studio.scheduler.playing);
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  const cov = await page.evaluate(() => ({ gate: !!document.querySelector('[data-too-small]'), playing: window.__wubl.studio.scheduler.playing, drawn: window.__gate?.stats.frames ?? 0 }));
  check('shrinking below covers the studio again (the field runs again)', cov.gate && cov.drawn > 0, JSON.stringify(cov));
  check('keys don’t reach the studio behind it (SPACE does not play)', cov.playing === playing0);
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.waitForTimeout(300);
  check('and growing again uncovers it, state intact', await page.evaluate(() => !document.querySelector('[data-too-small]') && window.__wubl.project.tracks[0].name === 'KIT'));

  // ---------------------------------------------------------------- a phone
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 3 });
  const phone = await ctx.newPage();
  watch(phone);
  await phone.goto(url);
  await phone.waitForFunction(() => (window.__gate?.stats.frames ?? 0) > 10, null, { timeout: 15000 }).catch(() => {});
  const p = await phone.evaluate(() => ({ title: document.querySelector('#gate-title')?.textContent, studio: !!window.__wubl, frames: document.querySelectorAll('iframe[data-instance]').length, meter: !!document.querySelector('[data-gate-w]') }));
  check('a phone gets the screen (it says screen), and the studio never starts', p.title?.includes('screen') && !p.studio && p.frames === 0 && !p.meter, JSON.stringify(p));
  await phone.evaluate(() => {
    for (let k = 0; k < 30; k++) window.dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha: 0, beta: 70, gamma: 30 }));
  });
  await phone.waitForTimeout(600);
  const tilt = await phone.evaluate(() => window.__gate.stats.tilt);
  check('tilting the phone swings the field', tilt.x > 0.3 && tilt.y > 0.2, JSON.stringify(tilt));
  await phone.evaluate(() => {
    const jolt = (x) => window.dispatchEvent(Object.assign(new Event('devicemotion'), { accelerationIncludingGravity: { x, y: 9.8, z: 0 } }));
    jolt(0); jolt(25);
  });
  await phone.waitForTimeout(100);
  check('shaking it bursts', await phone.evaluate(() => window.__gate.stats.shakes) >= 1);
  const rp = await phone.evaluate(() => window.__gate.stats.ripples);
  await phone.touchscreen.tap(195, 500);
  await phone.waitForTimeout(400);
  check('tapping the bars ripples', await phone.evaluate(() => window.__gate.stats.ripples) > rp);
  await phone.screenshot({ path: join(shots, 'viewport-gate-phone.png') });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
