// Headless end-to-end check of the unified key store in the built studio: on desktop every secret (API keys, a nostr
// key on this computer) is kept by the system keystore with nothing to type, credentials from before move in, and
// without a keystore one passphrase covers them all. Never opens a visible window.
//
// The desktop preload bridge (window.wublKeystore) is a fake installed before the studio loads; what it "keeps" lives
// here in Node, so it survives a reload as the real keystore survives a restart. Nothing leaves the machine: every
// websocket is closed and the one provider request (TEST) is answered here.
//
//  1. a new install: a key is saved with no passphrase, reopens after a restart, and still works;
//  2. keys stored unencrypted before: sealed at startup, said once;
//  3. a passphrase vault from before: one last unlock moves it to the keystore, then no more prompts; a nostr key in
//     the app's own file beside it keeps signing without a new prompt, and moves in with the vault;
//  4. a nostr key on this computer: no passphrase; one kept in the app's own file before moves into the vault;
//  5. no system keystore: the sign-in's passphrase is the keys passphrase, and one unlock opens both;
//  6. the keystore lost the key: said plainly, and RESET KEYS starts again;
//  7. the browser (no bridge) is as before: a passphrase.
//
//   WUBL_PORT=4393 node tests/e2e/keystore.mjs     (expects apps/studio/dist to be built; WUBL_SHOTS: where screenshots go)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4393';
const shotDir = process.env.WUBL_SHOTS ?? join(tmpdir(), 'wubl-keystore-shots');
mkdirSync(shotDir, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

const PASS = 'correct horse battery staple';
const API_KEY = 'sk-ant-e2e-SECRET-key-8f3Q';
const NSEC_HEX = '5f'.repeat(32);
const url = `http://127.0.0.1:${PORT}/`;

/** One fake computer: what its keystore keeps, whether it has one, and the nostr key files of an older app. */
function computer({ available = true } = {}) {
  return { available, kept: null, saves: 0, legacy: new Map(), legacyReads: 0 };
}

let browser;
const errors = [];
const seen = []; // x-api-key headers the provider mock received
/** A window of the desktop app on `pc`. `bridge: false` is the browser. */
async function context(pc, { bridge = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.routeWebSocket(/.*/, (ws) => ws.close());
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => {
    const req = r.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (!req.url().startsWith('https://api.anthropic.com/')) return r.abort();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    seen.push(req.headers()['x-api-key'] ?? '');
    return r.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ data: [{ id: 'claude-test-1', display_name: 'Claude Test', type: 'model' }], has_more: false }) });
  });
  if (bridge) {
    await ctx.exposeBinding('__ks', (_src, op, arg) => {
      if (op === 'available') return pc.available;
      if (op === 'save') { if (!pc.available) throw new Error('No system keystore'); pc.saves++; pc.kept = arg; return true; }
      if (op === 'open') { if (pc.kept && !pc.available) throw new Error('No system keystore'); return pc.kept; }
      if (op === 'remove') { pc.kept = null; return true; }
      if (op === 'legacy-open') { pc.legacyReads++; return pc.legacy.get(arg) ?? null; }
      if (op === 'legacy-remove') { pc.legacy.delete(arg); return true; }
      throw new Error(`unknown keystore op ${op}`);
    });
    await ctx.addInitScript(() => {
      if (window.top !== window) return; // module frames get no bridge, as in the app
      const call = (op, arg) => window.__ks(op, arg);
      window.wublAgent = { mcp: async () => null, copy: async () => {}, serve: () => {} };
      window.wublKeystore = {
        available: () => call('available'), save: (k) => call('save', k), open: () => call('open'), remove: () => call('remove'),
        legacy: { open: (p) => call('legacy-open', p), remove: (p) => call('legacy-remove', p) },
      };
    });
  }
  return ctx;
}
async function openAgent(p) {
  await p.waitForFunction(() => !!window.__wubl, null, { timeout: 30000 });
  // A reload can require a new gesture before the sound overlay releases the unlock form.
  await p.keyboard.press('Shift');
  await p.locator('.wake').waitFor({ state: 'hidden' });
  await p.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await p.locator('[data-agent]').waitFor({ timeout: 10000 });
}
async function start(ctx, seed = null) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(`${url}?starter`);
  if (seed) { await p.evaluate((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, seed); await p.reload(); }
  await openAgent(p);
  return p;
}
/** The app restarts: memory is gone, its storage and the keystore are not. */
async function restart(p) { await p.reload(); await openAgent(p); }
const shot = async (p, name, locator = null) => { await p.waitForTimeout(250); await (locator ?? p).screenshot({ path: join(shotDir, name) }); };
const stored = (p) => p.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
const vaultFile = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('wubl.vault') ?? 'null'));
const text = async (l) => ((await l.textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const panel = (p) => p.locator('[data-agent]');
const connections = async (p) => { if (!(await p.locator('[data-conn-page]').count())) await p.locator('[data-connections]').click(); await p.locator('[data-conn-page]').waitFor(); };
async function addConnection(p, key = API_KEY) {
  await connections(p);
  await p.locator('[data-conn-page] [data-conn-new]').click();
  await p.locator('[data-conn-form] [data-key]').fill(key);
}
const status = (p, name = 'claude') => text(p.locator(`[data-conn-card="${name}"] .tag`).first());
/** Open the saved connection and press TEST: the key the provider receives is the one that was typed. */
async function testKey(p, name = 'claude') {
  seen.length = 0;
  await connections(p);
  await p.locator(`[data-conn-card="${name}"]`).dblclick();
  await p.locator('[data-conn-form] [data-test]').click();
  await p.waitForFunction(() => /key works|could not/.test(document.querySelector('[data-test-result]')?.textContent ?? ''), null, { timeout: 15000 });
  const result = await text(p.locator('[data-test-result]'));
  await p.locator('[data-conn-form] button', { hasText: 'CANCEL' }).click();
  return { result, key: seen.at(-1) ?? '' };
}
const openKeys = async (p) => { await connections(p); await p.locator('.foot button.lnk').click(); };
async function openSignIn(p) {
  await p.locator('[data-nostr-signin-open]').first().click();
  await p.locator('[data-nostr-signin]').waitFor();
  await p.locator('[data-nostr-adapter="key"]').waitFor({ timeout: 15000 });
}
/** The account view of a signed-in (restored) account. */
async function openAccount(p) {
  await p.locator('[data-nostr-account-button]').click({ timeout: 20000 });
  await p.locator('[data-nostr-account]').waitFor({ timeout: 15000 });
}
const closeSignIn = (p) => p.locator('[data-nostr-close]').click({ timeout: 3000 }).catch(() => p.keyboard.press('Escape'));

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  browser = await chromium.launch({ headless: true, args: ['--headless=new'] });

  // ======== 1. A new install on a computer with a keystore
  {
    const pc = computer();
    const ctx = await context(pc);
    const p = await start(ctx);
    check('new install: the vault is made by the keystore, with no question', pc.saves === 1 && !!pc.kept && (await vaultFile(p))?.keystore === true, JSON.stringify(await vaultFile(p)));
    check('new install: no setup page, no lock, no prompt', !(await p.locator('[data-vault-setup], [data-unlock], [data-locked], [data-protect]').count()) && (await p.locator('[data-keystore]').count()) === 1);
    await addConnection(p);
    const note = await text(p.locator('[data-conn-form] p.note', { hasText: 'sent only to' }));
    check('connection form: the key is sealed by the keystore, and no passphrase is asked', /sealed by this computer’s keystore/.test(note) && !(await p.locator('[data-form-pass], [data-plan-pass]').count()), note);
    await shot(p, '01-new-connection-no-passphrase.png', panel(p));
    await p.locator('[data-conn-form] [data-save]').click();
    await p.locator('[data-conn-card="claude"]').waitFor();
    const all = await stored(p);
    check('the key is saved sealed: READY, and nowhere in storage in the clear', (await status(p)) === 'READY' && !all.includes(API_KEY) && !all.includes(pc.kept), await status(p));
    check('the footer says where keys are', /sealed by this computer’s keystore/.test(await text(p.locator('[data-keys-keystore]'))));
    await restart(p);
    await connections(p);
    check('after a restart: READY at once, nothing typed', (await status(p)) === 'READY' && !(await p.locator('[data-unlock], [data-locked]').count()) && pc.saves === 1);
    const t = await testKey(p);
    check('the sealed key still opens: TEST sends the key that was typed', /key works/.test(t.result) && t.key === API_KEY, t.result);
    await openKeys(p);
    await p.locator('[data-vault-keystore]').waitFor();
    const keys = await text(p.locator('[data-vault-keystore]'));
    check('KEYS: sealed by the keystore, 1 secret, no passphrase controls', /Sealed by this computer's keystore/.test(keys) && /1 secret\b/.test(keys) && !/CHANGE PASSPHRASE|LOCK NOW|ADD A PASSKEY/.test(keys), keys.slice(0, 120));
    await shot(p, '02-keys-system-keystore.png', panel(p));

    // ---- 4. a nostr key on this computer, in the same vault
    await openSignIn(p);
    check('sign-in: the key row says system keystore', /system keystore/i.test(await text(p.locator('[data-nostr-adapter="key"]'))));
    await p.locator('[data-nostr-adapter="key"]').click();
    await p.locator('[data-nostr-field="key"]').waitFor();
    const fields = await p.locator('[data-nostr-field]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nostr-field')));
    check('sign-in: no new passphrase to choose', !fields.includes('confirm'), fields.join(','));
    await p.locator('[data-nostr-field="key"]').fill(NSEC_HEX);
    await shot(p, '03-nostr-key-on-this-computer.png', p.locator('[data-nostr-signin]'));
    await p.locator('[data-nostr-action="save"]').click();
    await p.locator('[data-nostr-account]').waitFor({ timeout: 15000 });
    const pubkey = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('wubl.vault.nostr') ?? '{}'))[0] ?? '');
    const after = await stored(p);
    check('the nostr key is sealed in the vault, not in the clear', /^[0-9a-f]{64}$/.test(pubkey) && !after.includes(NSEC_HEX) && !after.includes('ncryptsec1'), pubkey.slice(0, 12));
    check('signed in as "key on this computer", not locked', /key on this computer/.test(await text(p.locator('[data-nostr-method]'))) && !(await p.locator('[data-nostr-unlock-input]').count()));
    await restart(p);
    await openAccount(p);
    check('after a restart: still signed in, nothing to unlock', !(await p.locator('[data-nostr-unlock-input]').count()));
    await closeSignIn(p);
    await openKeys(p);
    check('KEYS counts both: 2 secrets', /2 secrets/.test(await text(p.locator('[data-vault-keystore]'))), (await text(p.locator('[data-vault-keystore]'))).slice(0, 80));

    // ---- a nostr key the app kept in its own file before: moved in at startup, file removed
    await p.evaluate(() => localStorage.removeItem('wubl.vault.nostr'));
    pc.legacy.set(pubkey, NSEC_HEX);
    await restart(p);
    await openAccount(p);
    await p.waitForFunction(() => !!localStorage.getItem('wubl.vault.nostr'), null, { timeout: 10000 }).catch(() => {});
    check('an old nostr key file moves into the vault and is removed', (await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('wubl.vault.nostr') ?? '{}')).length)) === 1 && pc.legacy.size === 0 && !(await stored(p)).includes(NSEC_HEX));
    await ctx.close();
  }

  // ======== 2. Keys stored unencrypted before (vault skipped)
  {
    const pc = computer();
    const ctx = await context(pc);
    const conn = { id: 'c1', name: 'claude', provider: 'anthropic', model: '', baseURL: '', effort: 'medium', color: '#FF6B1A', secret: { plain: API_KEY } };
    const p = await start(ctx, { 'wubl.connections': { list: [conn], def: 'c1' }, 'wubl.vault.skip': '1' });
    await p.waitForFunction((k) => !(localStorage.getItem('wubl.connections') ?? '').includes(k), API_KEY, { timeout: 15000 }).catch(() => {});
    check('unencrypted keys are sealed at startup, with no question', !(await stored(p)).includes(API_KEY) && !(await p.locator('[data-vault-setup], [data-protect]').count()));
    const t = await testKey(p);
    check('the moved key works', /key works/.test(t.result) && t.key === API_KEY, t.result);
    await openKeys(p);
    const moved = await text(p.locator('[data-moved]'));
    check('KEYS says once what moved', /moved into this computer's keystore/.test(moved) && /1 key that was stored unencrypted is now sealed/.test(moved), moved);
    await shot(p, '04-moved-unencrypted-keys.png', panel(p));
    await ctx.close();
  }

  // ======== 3. A passphrase vault from before
  {
    const pc = computer({ available: false });
    const ctx = await context(pc);
    const p = await start(ctx);
    await addConnection(p);
    await p.locator('[data-conn-form] [data-save]').click();
    await p.locator('[data-conn-card="claude"]').waitFor();
    await p.locator('[data-conn-page] [data-protect]').click();
    await p.locator('[data-pass1]').fill(PASS);
    await p.locator('[data-pass2]').fill(PASS);
    await p.locator('[data-encrypt]').click();
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('wubl.vault') ?? 'null')?.wrapped, null, { timeout: 30000 });
    check('without a keystore: a passphrase vault, as before', (await vaultFile(p))?.v === 1 && pc.saves === 0);
    // What an install from before has: API keys under a passphrase, and a nostr key in the app's own keystore file.
    await openSignIn(p);
    await p.locator('[data-nostr-adapter="key"]').click();
    await p.locator('[data-nostr-field="key"]').fill(NSEC_HEX);
    await p.locator('[data-nostr-action="save"]').click();
    await p.locator('[data-nostr-account]').waitFor({ timeout: 15000 });
    await closeSignIn(p);
    const pubkey = await p.evaluate(() => { const pk = Object.keys(JSON.parse(localStorage.getItem('wubl.vault.nostr') ?? '{}'))[0] ?? ''; localStorage.removeItem('wubl.vault.nostr'); return pk; });
    pc.legacy.set(pubkey, NSEC_HEX);
    pc.available = true;
    await restart(p);
    await p.locator('[data-unlock]').waitFor({ timeout: 10000 });
    await openAccount(p);
    check('the nostr key from the old file asks for nothing new while the vault waits', !(await p.locator('[data-nostr-unlock-input], [data-nostr-keystore-unavailable]').count()) && pc.legacy.size === 1, await text(p.locator('[data-nostr-method]')));
    await closeSignIn(p);
    const ask = await text(p.locator('[data-unlock]'));
    check('with a keystore: asked one last time, and told why', /One last time/.test(ask) && /never asks for it again/.test(ask) && pc.saves === 0, ask.slice(0, 90));
    await shot(p, '05-one-last-passphrase.png', panel(p));
    await p.locator('[data-unlock] input').fill('not the passphrase');
    await p.locator('[data-unlock-go]').click();
    await p.locator('[data-unlock] .err').waitFor({ timeout: 30000 });
    check('a wrong passphrase moves nothing', pc.saves === 0 && (await vaultFile(p))?.v === 1, await text(p.locator('[data-unlock] .err')));
    await p.locator('[data-unlock] input').fill(PASS);
    await p.locator('[data-unlock-go]').click();
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('wubl.vault') ?? 'null')?.keystore === true, null, { timeout: 30000 });
    const f = await vaultFile(p);
    check('the vault moved: the keystore has the key and the passphrase wrap is gone', pc.saves === 1 && !!pc.kept && f.v === 2 && !('wrapped' in f) && !('salt' in f), JSON.stringify(f));
    await p.waitForFunction(() => !!localStorage.getItem('wubl.vault.nostr'), null, { timeout: 10000 }).catch(() => {});
    check('the old nostr key file moved in with it', pc.legacy.size === 0 && (await p.evaluate((pk) => pk in JSON.parse(localStorage.getItem('wubl.vault.nostr') ?? '{}'), pubkey)) && !(await stored(p)).includes(NSEC_HEX));
    await openKeys(p);
    const moved = await text(p.locator('[data-moved]'));
    check('KEYS says the passphrase is no longer needed', /passphrase is no longer needed/.test(moved), moved);
    await shot(p, '06-moved-from-passphrase.png', panel(p));
    await restart(p);
    await connections(p);
    check('after a restart: READY, no prompt', (await status(p)) === 'READY' && !(await p.locator('[data-unlock], [data-locked]').count()));
    const t = await testKey(p);
    check('the key sealed under the passphrase vault still opens', /key works/.test(t.result) && t.key === API_KEY, t.result);
    await ctx.close();
  }

  // ======== 5. No system keystore: one passphrase for every secret
  {
    const pc = computer({ available: false });
    const ctx = await context(pc);
    const p = await start(ctx);
    await addConnection(p);
    await p.locator('[data-conn-form] [data-save]').click();
    await p.locator('[data-conn-card="claude"]').waitFor();
    await openSignIn(p);
    check('no keystore: the key row says it is kept with the other keys', /with your other keys/.test(await text(p.locator('[data-nostr-adapter="key"]'))));
    await p.locator('[data-nostr-adapter="key"]').click();
    await p.locator('[data-nostr-field="confirm"]').waitFor();
    check('no keystore: the form says the passphrase is shared', /same passphrase protects your API keys/.test(await text(p.locator('[data-nostr-signin]'))));
    await p.locator('[data-nostr-field="password"]').fill(PASS);
    await p.locator('[data-nostr-field="confirm"]').fill(PASS);
    await shot(p, '07-no-keystore-one-passphrase.png', p.locator('[data-nostr-signin]'));
    await p.locator('[data-nostr-action="save"]').click();
    await p.locator('[data-nostr-account]').waitFor({ timeout: 30000 });
    await closeSignIn(p);
    await p.waitForFunction((k) => !(localStorage.getItem('wubl.connections') ?? '').includes(k), API_KEY, { timeout: 15000 }).catch(() => {});
    const all = await stored(p);
    check('the sign-in passphrase set up the one vault: the API key is sealed by it too', (await vaultFile(p))?.v === 1 && !all.includes(API_KEY) && !all.includes('ncryptsec1') && !!JSON.parse(all)['wubl.vault.nostr']);
    await restart(p);
    await p.locator('[data-unlock]').waitFor({ timeout: 10000 });
    await openAccount(p);
    check('after a restart both are locked', (await p.locator('[data-nostr-unlock-input]').count()) === 1 && /keys passphrase/i.test(await text(p.locator('.unlock .lb').first())));
    await closeSignIn(p);
    await p.locator('[data-unlock] input').fill(PASS);
    await p.locator('[data-unlock-go]').click();
    await p.locator('[data-unlock]').waitFor({ state: 'detached', timeout: 30000 });
    await openAccount(p);
    await p.waitForFunction(() => !document.querySelector('[data-nostr-unlock-input]'), null, { timeout: 5000 }).catch(() => {});
    check('one unlock (in the agent panel) opens the nostr key too', !(await p.locator('[data-nostr-unlock-input]').count()));
    await ctx.close();
  }

  // ======== 6. The keystore lost the key
  {
    const pc = computer();
    const ctx = await context(pc);
    const p = await start(ctx);
    await addConnection(p);
    await p.locator('[data-conn-form] [data-save]').click();
    await p.locator('[data-conn-card="claude"]').waitFor();
    pc.kept = null;
    await restart(p);
    await p.locator('[data-keystore-unavailable]').first().waitFor({ timeout: 10000 });
    const why = await text(p.locator('[data-keystore-unavailable]').first());
    check('a lost key is said plainly; no passphrase is asked for', /can't be opened/.test(why) && /no longer has the key/.test(why) && !(await p.locator('[data-unlock] input').count()), why.slice(0, 110));
    await openKeys(p);
    await shot(p, '08-keystore-lost-the-key.png', panel(p));
    await p.locator('[data-vault-keystore] [data-reset]').click();
    await p.locator('[data-reset-yes]').click();
    // Leaving KEYS clears the warning before the replacement vault is open.
    await p.waitForFunction(() => !!document.querySelector('[data-keystore]') && !document.querySelector('[data-keystore-unavailable]'), null, { timeout: 10000 });
    check('RESET KEYS: a new vault, the connection kept without its key', !!pc.kept && (await status(p)) === 'NO KEY', await status(p));
    await ctx.close();
  }

  // ======== 7. The browser: unchanged
  {
    const pc = computer();
    const ctx = await context(pc, { bridge: false });
    const p = await start(ctx);
    await addConnection(p);
    const note = await text(p.locator('[data-conn-form] p.note', { hasText: 'sent only to' }));
    await p.locator('[data-conn-form] [data-save]').click();
    await p.locator('[data-conn-card="claude"]').waitFor();
    check('browser: no keystore is claimed; keys are as typed until a passphrase is set', /stored unencrypted/.test(note) && (await vaultFile(p)) === null && (await p.locator('[data-conn-page] [data-protect]').count()) === 1 && pc.saves === 0, note.slice(0, 80));
    await p.locator('[data-conn-page] [data-protect]').click();
    await p.locator('[data-pass1]').fill(PASS);
    await p.locator('[data-pass2]').fill(PASS);
    await p.locator('[data-encrypt]').click();
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('wubl.vault') ?? 'null')?.wrapped, null, { timeout: 30000 });
    check('browser: a passphrase vault seals the key', !(await stored(p)).includes(API_KEY) && (await vaultFile(p)).v === 1);
    await restart(p);
    await p.locator('[data-unlock]').waitFor({ timeout: 10000 });
    const ask = await text(p.locator('[data-unlock]'));
    check('browser: a reload starts locked, with the usual prompt (nothing about moving)', /Keys are locked/.test(ask) && !/One last time/.test(ask) && (await text(p.locator('[data-unlock-go]'))) === 'UNLOCK');
    await p.locator('[data-unlock] input').fill('not the passphrase');
    await p.locator('[data-unlock-go]').click();
    await p.locator('[data-unlock] .err').waitFor({ timeout: 30000 });
    check('browser: a wrong passphrase is refused', /wrong passphrase/.test(await text(p.locator('[data-unlock] .err'))));
    await p.locator('[data-unlock] input').fill(PASS);
    await p.locator('[data-unlock-go]').click();
    await p.locator('[data-unlock]').waitFor({ state: 'detached', timeout: 30000 });
    const t = await testKey(p);
    check('browser: unlocked, the key opens and the vault stays a passphrase vault', /key works/.test(t.result) && t.key === API_KEY && (await vaultFile(p)).v === 1 && (await p.locator('[data-lock-menu]').count()) === 1, t.result);
    await connections(p);
    await p.locator('[data-lock-now]').click();
    await p.locator('[data-locked]').waitFor({ timeout: 5000 });
    check('browser: LOCK NOW locks', (await status(p)) === 'LOCKED', await status(p));
    await ctx.close();
  }

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('the run finished', false, String(e?.stack ?? e).slice(0, 600));
} finally {
  await browser?.close();
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
console.log(`screenshots: ${shotDir}`);
process.exit(failures ? 1 : 0);
