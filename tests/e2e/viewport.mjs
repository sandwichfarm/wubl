// Headless check of the minimum viewport: below 1180 × 600 the studio isn't shown (on a small screen it never
// starts), the "too small" screen is, with its three.js field answering to the mouse, taps, tilt and shake.
// Growing the window starts the studio; shrinking it covers it again and keeps keys from reaching it.
// The header fits at every width from 1180 to 2560, signed out and signed in (a fake read-only account with N TO PUBLISH,
// from a `--mode e2e` build this script makes; the production build has no such hook). Requests off localhost are
// aborted and fail the run. Writes the PR screenshots. Never opens a visible window.
//
//   node tests/e2e/viewport.mjs      (expects apps/studio/dist to be built; builds its own e2e copy beside it)
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4317';
const E2E_PORT = process.env.WUBL_E2E_PORT ?? String(Number(PORT) + 10);
const E2E_DIST = 'node_modules/.e2e-dist';
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shots = join(root, 'docs/screenshots');

// The e2e build: the same app with the test hook (window.__wublE2E). The production dist must not carry it.
const built = spawnSync('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'build', '--mode', 'e2e', '--outDir', E2E_DIST, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
check('the e2e build builds', built.status === 0);
const hookIn = (dir) => readdirSync(join(root, 'apps/studio', dir, 'assets')).some((f) => f.endsWith('.js') && readFileSync(join(root, 'apps/studio', dir, 'assets', f), 'utf8').includes('__wublE2E'));
check('the production build has no e2e hook (the e2e build does)', !hookIn('dist') && hookIn(E2E_DIST));

// vite itself, not through pnpm, so kill() stops the server; two previews of one project need --bypass-lock.
const vite = join(root, 'apps/studio/node_modules/.bin/vite');
const preview = (port, ...more) => spawn(vite, ['preview', '--host', '127.0.0.1', '--port', port, '--strictPort', '--bypass-lock', ...more], { cwd: join(root, 'apps/studio'), stdio: 'ignore' });
const server = preview(PORT);
const e2eServer = preview(E2E_PORT, '--outDir', E2E_DIST);

/** Abort every request that leaves this machine and remember it: the run fails if there is any. */
const OFFSITE = /^(https?|wss?):\/\/(?!(127\.0\.0\.1|localhost)[:/])/;
const offsite = [];
const fence = async (p) => {
  await p.route(OFFSITE, (r) => { offsite.push(r.request().url()); return r.abort(); });
  await p.routeWebSocket(OFFSITE, (ws) => { offsite.push(ws.url()); ws.close(); });
};

// Chromium supplies the events, but the two iOS permission prompts need a
// device boundary. Keep the actual button, sensor listeners and scene live.
async function motionPrompt(browser, url, watch, scenario) {
  const page = await browser.newPage({ ...devices['iPhone 13'], reducedMotion: 'reduce' });
  try {
    watch(page);
    await fence(page);
    await page.addInitScript(({ orientation, motion }) => {
      const requests = [];
      window.__motionRequests = requests;
      const ask = (sensor, answer) => async () => {
        requests.push({ sensor, gesture: navigator.userActivation.isActive });
        if (answer === 'reject') throw new DOMException('Permission unavailable', 'NotAllowedError');
        return answer;
      };
      Object.defineProperty(DeviceOrientationEvent, 'requestPermission', { value: ask('orientation', orientation) });
      if (motion) Object.defineProperty(DeviceMotionEvent, 'requestPermission', { value: ask('motion', motion) });
    }, scenario);
    await page.goto(url);
    const button = page.getByRole('button', { name: 'LET IT FEEL THE TILT' });
    await button.waitFor();
    await page.waitForFunction(() => window.__gate?.stats.frames > 0);
    const before = await page.evaluate(() => window.__motionRequests.length);
    await button.click();
    await button.waitFor({ state: 'detached' });
    const { calls, frame } = await page.evaluate(() => ({ calls: window.__motionRequests, frame: window.__gate.stats.frames }));
    await page.waitForFunction(last => window.__gate.stats.frames > last, frame);
    const requested = calls.map(call => call.sensor).join(',');
    check(scenario.label, before === 0 && calls.every(call => call.gesture) && requested === scenario.expected, JSON.stringify(calls));
    if (scenario.orientation === 'granted' && scenario.motion !== 'denied') {
      await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { gamma: -35, beta: 80 })));
      await page.waitForFunction(() => window.__gate.stats.tilt.x < -0.1 && window.__gate.stats.tilt.y > 0.1);
    }
  } finally {
    await page.close();
  }
}

const sceneChunk = '**/assets/scene-*.js';

async function outgrowScene(browser, url, watch) {
  const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
  const held = Promise.withResolvers();
  try {
    watch(page);
    await fence(page);
    await page.route(sceneChunk, async route => { await held.promise; await route.continue(); });
    const [request] = await Promise.all([page.waitForRequest(sceneChunk), page.goto(url, { waitUntil: 'commit' })]);
    const gate = page.locator('[data-too-small]');
    await gate.waitFor();
    await page.setViewportSize({ width: 1180, height: 600 });
    await gate.waitFor({ state: 'detached' });
    held.resolve();
    const response = await request.response();
    await response?.finished();
    await page.waitForFunction(() => window.__wubl?.devices.length >= 7);
    const started = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(!!window.__gate))));
    check('a late scene download cannot start a second drawing loop after resize', response?.ok() && !started);
  } finally {
    held.resolve();
    await page.close();
  }
}

async function withoutScene(browser, url, failure) {
  const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
  const errors = [];
  let missing;
  try {
    await fence(page);
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      // Only the specific failed resource or context should report an error.
      if (missing && message.location().url === missing && message.text().includes('ERR_FAILED')) return;
      if (failure === 'WebGL' && message.text().endsWith('THREE.WebGLRenderer: Error creating WebGL context.')) return;
      errors.push(message.text());
    });
    if (failure === 'download') {
      await page.route(sceneChunk, route => {
        missing = route.request().url();
        return route.abort('failed');
      });
    } else await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
        if (kind === 'webgl2') return null;
        return get.call(this, kind, ...options);
      };
    });
    await page.goto(url);
    const gate = page.getByRole('dialog');
    await gate.getByText('wubl.one/app').waitFor();
    const hidden = await gate.locator('canvas.off').count() === 1 && await gate.locator('canvas').isHidden();
    const idle = await page.evaluate(() => !window.__gate && !window.__wubl);
    const cause = failure === 'WebGL' ? 'missing WebGL' : 'failed scene download';
    check(cause + ' shows the bookmark and hides the canvas', hidden && idle && (failure === 'WebGL' || missing) && !errors.length, errors.join(' · '));
  } finally {
    await page.close();
  }
}

/** Header widths to check: every 20 px from the minimum to 1800, then 1920 and 2560, and the last pixel of each of the header's tiers. */
const WIDTHS = [...Array.from({ length: (1800 - 1180) / 20 + 1 }, (_, i) => 1180 + i * 20), 1339, 1479, 1799, 1920, 1959, 1960, 2560].sort((a, b) => a - b);
const LONG_NAME = 'A Rather Long Project Name For Tests';

/**
 * Does the header fit at this width? Its natural (max-content) width must fit, so nothing is squeezed or clipped;
 * no control may overflow its own box (the ellipsised project name excepted), leave the header, or overlap its neighbour.
 */
const headerFits = (p) => p.evaluate(() => {
  const h = document.querySelector('header');
  const bad = [];
  const was = h.style.width;
  h.style.width = 'max-content';
  const need = Math.ceil(h.getBoundingClientRect().width);
  h.style.width = was;
  if (need > h.clientWidth) bad.push(`needs ${need}`);
  if (h.scrollWidth > h.clientWidth) bad.push(`scroll ${h.scrollWidth}>${h.clientWidth}`);
  const hr = h.getBoundingClientRect();
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const name = (el) => el.getAttribute('aria-label') || el.getAttribute('data-menu') || (typeof el.className === 'string' && el.className.split(' ')[0]) || el.tagName;
  for (const el of h.querySelectorAll('button, .chip, nav, .transport, .right, .beats, .midi')) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.left < hr.left - 0.5 || r.right > hr.right + 0.5) bad.push(`${name(el)} outside`);
    if (el.scrollWidth > el.clientWidth + 1 && !el.closest('.pname')) bad.push(`${name(el)} clipped ${el.scrollWidth}>${el.clientWidth}`);
  }
  for (const row of [h, h.querySelector('.right'), h.querySelector('nav'), h.querySelector('.transport')]) {
    const kids = [...row.querySelectorAll(':scope > *')].flatMap((k) => getComputedStyle(k).display === 'contents' ? [...k.children] : [k]).filter(shown);
    for (let i = 1; i < kids.length; i++) {
      const a = kids[i - 1].getBoundingClientRect(), b = kids[i].getBoundingClientRect();
      if (b.left < a.right - 0.5 && getComputedStyle(kids[i]).position !== 'absolute' && getComputedStyle(kids[i]).position !== 'fixed') bad.push(`${name(kids[i - 1])}/${name(kids[i])} overlap`);
    }
  }
  return bad;
});

const sweep = async (p) => {
  const over = [];
  for (const w of WIDTHS) {
    await p.setViewportSize({ width: w, height: 800 });
    await p.waitForTimeout(60);
    const bad = await headerFits(p);
    if (bad.length) over.push(`${w}: ${bad.join(' ')}`);
  }
  return over;
};

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); };

  // ---------------------------------------------------------------- a small desktop window
  const page = await browser.newPage({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 2 });
  const mixers = [];
  page.on('request', request => {
    if (/\/mixer-[^/]+\.wasm$/.test(request.url())) mixers.push(request.url());
  });
  watch(page);
  await fence(page);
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
  check('the size gate leaves the Web mixer unloaded', mixers.length === 0, mixers.join(' '));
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
  check('the studio fetches the mixer once after resizing', mixers.length === 1, mixers.join(' '));

  // The header fits at every width from the minimum up (signed out, the production build, a long project name).
  await page.evaluate((n) => { window.__wubl.project.name = n; return document.fonts.ready; }, LONG_NAME);
  const over = await sweep(page);
  check('signed out: the header fits at 1180–1800 every 20 px, 1920 and 2560', over.length === 0, over.slice(0, 4).join(' · '));
  check('DISCOVER is an icon beside SIGN IN at every width', await page.evaluate(() => { const d = document.querySelector('[data-nostr-discover-open]'); return !!d && d.getAttribute('title') === 'Discover ⌘⇧D' && d.getAttribute('aria-label') === 'Discover' && d.nextElementSibling?.hasAttribute('data-nostr-signin-open'); }));
  check('the production page has no e2e hook', await page.evaluate(() => !('__wublE2E' in window)));
  // ⌘⇧U opens the publish queue (and back); the app keeps ⌘⇧P, ⌘⇧D and ⌘⇧U from the browser; ⌘⇧Q (Log Out on macOS) it leaves alone.
  const press = (code) => page.evaluate((code) => { const e = new KeyboardEvent('keydown', { code, key: code.slice(3).toLowerCase(), metaKey: true, shiftKey: true, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; }, code);
  const chords = { u: await press('KeyU') };
  chords.opened = await page.waitForSelector('[data-nostr-queue]', { timeout: 3000 }).then(() => true, () => false);
  chords.u2 = await press('KeyU');
  chords.closed = await page.waitForSelector('[data-nostr-queue]', { state: 'detached', timeout: 3000 }).then(() => true, () => false);
  chords.q = await press('KeyQ');
  // ⌘⇧P and ⌘⇧D from the / FIND box (a text field: it used to reach the browser), each twice (open, close).
  await page.evaluate(() => { window.__wubl.finder = true; });
  await page.waitForSelector('[aria-label="Find"] input, input[aria-label="Find"]');
  chords.fromText = await page.evaluate(() => ['KeyP', 'KeyP', 'KeyD', 'KeyD'].map((code) => { const t = document.activeElement; const e = new KeyboardEvent('keydown', { code, key: code.slice(3).toLowerCase(), metaKey: true, shiftKey: true, bubbles: true, cancelable: true }); t.dispatchEvent(e); return t.tagName === 'INPUT' && e.defaultPrevented; }));
  await page.evaluate(() => { window.__wubl.finder = false; });
  check('⌘⇧U opens and closes the publish queue (the browser never sees it); ⌘⇧Q is left to the system', chords.u && chords.opened && chords.u2 && chords.closed && !chords.q, JSON.stringify(chords));
  check('⌘⇧P and ⌘⇧D are the app’s from a text field too (/ FIND)', chords.fromText.every(Boolean), JSON.stringify(chords.fromText));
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

  // ---------------------------------------------------------------- signed in (the e2e build): avatar, DISCOVER and N TO PUBLISH
  const e2eUrl = `http://127.0.0.1:${E2E_PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(e2eUrl)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const signed = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  watch(signed);
  await fence(signed);
  await signed.goto(`${e2eUrl}?starter`);
  await signed.waitForFunction(() => window.__wubl && window.__wublE2E, null, { timeout: 20000 });
  await signed.evaluate(() => document.fonts.ready);
  await signed.evaluate((n) => { window.__wubl.project.name = n; }, LONG_NAME);
  const outE2E = await sweep(signed);
  check('signed out (e2e build): the header fits at every width', outE2E.length === 0, outE2E.slice(0, 4).join(' · '));
  // Worst case: a long project name, a three-digit count, no picture (initials).
  await signed.evaluate(() => window.__wublE2E.signIn({ name: 'Somebody', toPublish: 123 }));
  await signed.waitForTimeout(200);
  const ui = await signed.evaluate(() => ({ acct: !!document.querySelector('[data-nostr-account-button]'), chip: document.querySelector('[data-nostr-to-publish]')?.getAttribute('data-nostr-to-publish'), disc: !!document.querySelector('[data-nostr-discover-open]') }));
  check('signed in: account button, DISCOVER and 123 TO PUBLISH are in the header', ui.acct && ui.chip === '123' && ui.disc, JSON.stringify(ui));
  const inOver = await sweep(signed);
  check('signed in with TO PUBLISH: the header fits at 1180–1800 every 20 px, 1920 and 2560', inOver.length === 0, inOver.slice(0, 4).join(' · '));
  await signed.evaluate(() => window.__wublE2E.signIn({ name: 'Somebody', toPublish: 0 }));
  const zero = await sweep(signed);
  check('signed in, nothing to publish: the header fits at every width', zero.length === 0, zero.slice(0, 4).join(' · '));

  for (const scenario of [
    { label: 'a tap grants both sensor requests in order', orientation: 'granted', motion: 'granted', expected: 'orientation,motion' },
    { label: 'tilt works when only orientation needs permission', orientation: 'granted', expected: 'orientation' },
    { label: 'denying motion dismisses the prompt and keeps the scene alive', orientation: 'granted', motion: 'denied', expected: 'orientation,motion' },
    { label: 'a rejected orientation request does not trigger a second prompt', orientation: 'reject', motion: 'granted', expected: 'orientation' },
  ]) await motionPrompt(browser, url, watch, scenario);
  await outgrowScene(browser, url, watch);
  await withoutScene(browser, url, 'WebGL');
  await withoutScene(browser, url, 'download');

  check('nothing left this machine (every off-localhost request aborted)', offsite.length === 0, offsite.slice(0, 3).join(' '));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
  e2eServer.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
