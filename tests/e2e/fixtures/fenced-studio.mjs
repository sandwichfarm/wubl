// The studio as the Nostr e2e checks drive it (profile.mjs, feed.mjs): its own `--mode e2e` build served on
// 127.0.0.1, a headless page that cannot reach anything but this machine, PASS / FAIL lines, screenshots that stay
// under 600 KB, and signing in with a key.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const MAX_SHOT = 600 * 1024;
/** Anything web that is not this machine. */
export const OFFSITE = /^(https?|wss?):\/\/(?!(127\.0\.0\.1|localhost)[:/])/;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const waitFor = async (fn, cap = 15000) => { for (const end = Date.now() + cap; Date.now() < end; await sleep(100)) if (fn()) return true; return !!fn(); };

/** PASS / FAIL / INFO lines and the count of failures. */
export function checks() {
  let failures = 0;
  const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
  const info = (text) => console.log(`INFO  ${text}`);
  return { check, info, failures: () => failures };
}

export function build(dist, shots, check) {
  mkdirSync(shots, { recursive: true });
  const built = spawnSync('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'build', '--mode', 'e2e', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
  check('the e2e build builds', built.status === 0, built.status === 0 ? '' : 'run node scripts/build-devices.mjs first');
  if (built.status !== 0) process.exit(1);
}

export async function preview(port, dist) {
  const server = spawn(join(root, 'apps/studio/node_modules/.bin/vite'), ['preview', '--host', '127.0.0.1', '--port', port, '--strictPort', '--bypass-lock', '--outDir', dist], { cwd: join(root, 'apps/studio'), stdio: 'ignore' });
  let gone = false;
  server.on('exit', () => { gone = true; });
  process.on('exit', () => server.kill());
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 200 && !gone; i++) { try { if ((await fetch(url)).ok) break; } catch { /* starting */ } await sleep(100); }
  return gone ? null : url;
}

/**
 * A headless browser whose page cannot reach anything but this machine; every refused request lands in `offsite`.
 * `owner`'s settings read `relays` and allow private hints (loopback servers).
 */
export async function fencedPage({ owner, relays, offsite, info }) {
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route(OFFSITE, (r) => { offsite.push(r.request().url()); return r.abort(); });
  await ctx.routeWebSocket(OFFSITE, (ws) => { offsite.push(ws.url()); ws.close(); });
  const values = { relays, lookupRelays: relays, allowPrivateHints: true };
  await ctx.addInitScript((s) => {
    try { for (const key of s.keys) if (!localStorage.getItem(key)) localStorage.setItem(key, s.value); } catch { /* sandboxed module frames have no storage */ }
  }, { keys: [`wubl:nostr:settings:${owner}`], value: JSON.stringify({ version: 1, values }) });
  const page = await ctx.newPage();
  // The Nostr session runs in a worker, whose sockets only this event sees (the resolver rule above refuses them).
  page.on('websocket', (ws) => { if (OFFSITE.test(ws.url())) offsite.push(`ws ${ws.url()}`); });
  page.on('pageerror', (e) => info(`page error: ${String(e?.message ?? e).slice(0, 200)}`));
  return { browser, page };
}

/** The helpers every check uses, bound to one page; screenshots go to `shots` (DPR 2, or DPR 1 when a file would reach 600 KB). */
export function driver(page, shots, check) {
  const until = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
  const text = (sel) => page.locator(sel).first().textContent({ timeout: 5000 }).then((t) => t?.trim() ?? '', () => '');
  const shot = async (file, settle = 300) => {
    const path = join(shots, file);
    await page.waitForTimeout(settle);
    await page.screenshot({ path });
    let size = statSync(path).size, dpr = 2;
    if (size >= MAX_SHOT) { await page.screenshot({ path, scale: 'css' }); size = statSync(path).size; dpr = 1; }
    check(`screenshot ${file} < 600 KB`, size < MAX_SHOT, `${Math.round(size / 1024)} KB, DPR ${dpr}`);
  };
  const step = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, String(e?.message ?? e).split('\n')[0].slice(0, 200)); } };
  return { until, text, shot, step };
}

/** Sign in with a secret key (nsec) and a password; resolves once the account card shows. */
export async function signInWithKey(page, nsec) {
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter="key"]').click();
  await page.locator('[data-nostr-field="key"]').fill(nsec);
  await page.locator('[data-nostr-field="password"]').fill('correct horse battery');
  await page.locator('[data-nostr-field="confirm"]').fill('correct horse battery');
  await page.locator('[data-nostr-action="save"]').click();
  await page.locator('[data-nostr-account]').waitFor({ timeout: 20000 });
}

/** The signer may ask before it signs: approve whatever it asks. */
export async function approve(page, info) {
  const prompt = page.locator('[data-nostr-signer-prompt]');
  if (await prompt.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    info(`the signer asked: ${(await prompt.textContent())?.replace(/\s+/g, ' ').trim().slice(0, 120)}`);
    if (await prompt.locator('[data-nostr-unlock-input]').count()) {
      await prompt.locator('[data-nostr-unlock-input]').fill('correct horse battery');
      await prompt.locator('[data-nostr-unlock]').click();
    }
    await prompt.locator('[data-nostr-sign]').click({ timeout: 10000 });
  }
}
