// Checks the composed site (dist-site) the way wubl.one serves it: the homepage at /, the studio at /app/.
// Headless Chromium only; never opens a visible window.
//
//   pnpm build:site && node tests/site/check.mjs [--shots <dir>]
//
// --shots writes one screenshot per scene (and a phone view) for the PR and the docs.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const dir = join(root, 'dist-site');
const PORT = Number(process.env.SITE_PORT ?? 4392);
const shotsAt = process.argv.indexOf('--shots');
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

// Layout of the deploy.
for (const f of ['index.html', '404.html', 'favicon.svg', 'app/index.html', 'stems/stems.json', 'stems/air.mp3', 'stems/drums.mp3', 'stems/bass.mp3', 'stems/keys.mp3', 'stems/lead.mp3']) check(`dist-site/${f} exists`, existsSync(join(dir, f)));
const home = readFileSync(join(dir, 'index.html'), 'utf8');
check('homepage facts are filled in', !/%[A-Z]+%/.test(home), (home.match(/%[A-Z]+%/g) ?? []).join(' '));
check('homepage never says napplet', !/napplet|NIP-5D|NAP-[A-Z]+|kehto|kernl/i.test(home));
for (const href of ['/app/']) check(`homepage links ${href}`, home.includes(`href="${href}"`));
check('studio is the unchanged build', readFileSync(join(dir, 'app/index.html'), 'utf8') === readFileSync(join(root, 'apps/studio/dist/index.html'), 'utf8'));

const server = await serve(dir, PORT);
const base = `http://127.0.0.1:${PORT}`;
const browser = await chromium.launch({
  headless: true,
  args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--use-mock-keychain',
    '--disable-background-networking', '--use-fake-device-for-media-stream', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
async function localContext(options = {}) {
  const ctx = await browser.newContext({ ...options, serviceWorkers: 'block' });
  await ctx.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await ctx.routeWebSocket('**/*', socket => socket.close());
  return ctx;
}
try {
  // Every internal link and asset on the homepage resolves.
  const refs = [...new Set([...home.matchAll(/(?:href|src)="(\/[^"#]*)"/g)].map((m) => m[1]))];
  for (const r of refs) { const res = await fetch(base + r); check(`GET ${r}`, res.ok, String(res.status)); }
  const miss = await fetch(`${base}/no-such-page`);
  check('a miss serves 404.html with status 404', miss.status === 404 && (await miss.text()).includes('Nothing plays here'));

  // The homepage: no errors, every scene reachable on the scroll timeline, sound plays.
  {
    const ctx = await localContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${base}/#capture`);
    await page.waitForFunction(() => !!window.__home?.tl);
    const names = await page.evaluate(() => Object.keys(window.__home.tl.labels));
    check('nine scenes on the timeline', names.length === 9, names.join(' '));
    if (shots) mkdirSync(shots, { recursive: true });
    for (const [i, name] of names.entries()) {
      await page.evaluate((n) => window.scrollTo(0, window.__home.scrollTo(n)), name);
      await page.waitForTimeout(1600);
      const shown = await page.evaluate(() => document.querySelector('#scn')?.textContent);
      check(`scroll to ${name}`, shown === name, `status says ${shown}`);
      if (shots) await page.screenshot({ path: join(shots, `${String(i).padStart(2, '0')}-${name.toLowerCase()}.png`) });
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);
    await page.click('#sound');
    await page.waitForFunction(() => document.querySelector('#sound')?.getAttribute('aria-pressed') === 'true', null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const playing = await page.evaluate(() => document.querySelector('#sound')?.getAttribute('aria-pressed'));
    check('SOUND turns on and the stems load', playing === 'true');
    check('homepage has no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // Old links to the studio still land in it.
  {
    const ctx = await localContext();
    const page = await ctx.newPage();
    await page.goto(`${base}/?starter`);
    await page.waitForURL(/\/app\/\?starter$/, { timeout: 5000 }).catch(() => {});
    check('/?starter goes on to /app/?starter', page.url() === `${base}/app/?starter`, page.url());
    await page.goto(`${base}/app`);
    await page.waitForURL(/\/app\/$/, { timeout: 5000 }).catch(() => {});
    check('/app goes on to /app/', page.url() === `${base}/app/`, page.url());
    await ctx.close();
  }

  // The studio boots from /app/: its modules start and stream.
  {
    const ctx = await localContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}/app/?starter`);
    await page.mouse.click(700, 450);
    const ok = await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 60000 }).then(() => true, () => false);
    const detail = ok ? '' : JSON.stringify(await page.evaluate(() => window.__wubl?.devices.map((d) => d.status) ?? 'no studio'));
    check('studio at /app/ starts and every module streams', ok, detail);
    const transports = await page.evaluate(() => window.__wubl?.devices.map(d => d.hello?.transport ?? 'unknown') ?? []);
    check('each starter module reports direct FLOW', transports.length >= 7 && transports.every(t => t === 'flow'), transports.join(', '));
    check('studio has no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    if (shots) await page.screenshot({ path: join(shots, 'studio-at-app.png') });
    await ctx.close();
  }

  // A phone: the words and the art share the screen.
  if (shots) {
    const ctx = await localContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(`${base}/#capture`);
    await page.waitForFunction(() => !!window.__home?.tl);
    for (const name of ['RING', 'MIX']) {
      await page.evaluate((n) => window.scrollTo(0, window.__home.scrollTo(n)), name);
      await page.waitForTimeout(1600);
      await page.screenshot({ path: join(shots, `phone-${name.toLowerCase()}.png`) });
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall site checks passed');
process.exit(failures ? 1 : 0);
