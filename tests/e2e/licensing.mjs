// Headless check of song licences against a local world: one in-process NIP-01 relay (ws) and one in-process Blossom
// stub (http), nothing else. SETTINGS › SHARING holds the default licence (all rights reserved) and its picker (music
// shortlist first, SPDX search); a new project is stamped with the default and PROJECT INFO shows it; signed in with a
// throwaway key, PUBLISH under all rights reserved asks first (BACK closes the prompt), and every DRY RUN event carries
// exactly one license tag. A song from someone else under CC BY-ND is NOT YOURS (PUBLISH disabled); one under
// CC BY-SA keeps its licence (the picker is locked). Nothing is ever signed or sent: DRY RUN only.
// Any request or WebSocket off 127.0.0.1/localhost is aborted and fails the run. Never opens a visible window.
// Screenshots (WUBL_SHOTS=1): docs/licensing/*.png at 1440 × 900, DPR 2.
//
//   node tests/e2e/licensing.mjs      (builds its own `--mode e2e` copy of the studio; WUBL_PORT overrides 4398)
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { WebSocketServer } = createRequire(join(root, 'packages/nostr/package.json'))('ws');

const PORT = process.env.WUBL_PORT ?? '4398';
const E2E_DIST = 'node_modules/.e2e-dist-licensing';
const SHOTS = process.env.WUBL_SHOTS === '1' ? join(root, 'docs/licensing') : null;
const DEBUG = process.env.WUBL_DEBUG_SHOTS; // a folder for a screenshot of each failed step
const ARR = 'LicenseRef-All-Rights-Reserved';
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------- a local relay (NIP-01: REQ EVENT CLOSE, OK, EOSE)
const matches = (f, e) => (!f.ids || f.ids.includes(e.id)) && (!f.authors || f.authors.includes(e.pubkey)) && (!f.kinds || f.kinds.includes(e.kind))
  && Object.entries(f).filter(([k]) => /^#[a-zA-Z]$/.test(k)).every(([k, vals]) => e.tags.some((t) => t[0] === k.slice(1) && vals.includes(t[1])));

async function relay() {
  const r = { events: [], received: [] };
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((res) => wss.on('listening', res));
  wss.on('connection', (ws) => ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(String(raw)); } catch { return; }
    const [verb, id, ...filters] = msg;
    if (verb === 'REQ') {
      for (const e of r.events.filter((x) => filters.some((f) => matches(f, x)))) ws.send(JSON.stringify(['EVENT', id, e]));
      ws.send(JSON.stringify(['EOSE', id]));
    } else if (verb === 'EVENT') {
      // Nothing in this run should ever publish: keep it, refuse it.
      r.received.push(id);
      ws.send(JSON.stringify(['OK', id?.id, false, 'blocked: licensing e2e publishes nothing']));
    }
  }));
  r.url = `ws://127.0.0.1:${wss.address().port}/`;
  r.close = () => { for (const c of wss.clients) c.terminate(); wss.close(); };
  return r;
}

// A Blossom stub: every blob is missing (HEAD/GET 404) and uploads are refused. DRY RUN never uploads.
async function blossom() {
  const b = { puts: 0 };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-SHA-256' };
  const server = createServer((req, res) => {
    if (req.method === 'PUT') b.puts++;
    res.writeHead(req.method === 'OPTIONS' ? 204 : req.method === 'PUT' ? 403 : 404, cors);
    res.end();
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  b.url = `http://127.0.0.1:${server.address().port}`;
  b.close = () => { server.closeAllConnections(); server.close(); };
  return b;
}

const person = (name) => {
  const sk = generateSecretKey(), pk = getPublicKey(sk);
  return { name, sk, pk, sign: (e) => finalizeEvent({ created_at: now() - 60, ...e, pubkey: pk }, sk) };
};
const me = person('tester'), other = person('someone');
const relayA = await relay();
const server = await blossom();
relayA.events.push(
  me.sign({ kind: 0, tags: [], content: JSON.stringify({ name: me.name }) }),
  me.sign({ kind: 10002, tags: [['r', relayA.url, 'write']], content: '' }),
  me.sign({ kind: 10063, tags: [['server', server.url]], content: '' }),
);

// ---------------------------------------------------------------- the e2e build and its preview server
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const built = spawnSync('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'build', '--mode', 'e2e', '--outDir', E2E_DIST, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
check('the e2e build builds', built.status === 0);
const vite = join(root, 'apps/studio/node_modules/.bin/vite');
const preview = spawn(vite, ['preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort', '--bypass-lock', '--outDir', E2E_DIST], { cwd: join(root, 'apps/studio'), stdio: 'ignore' });
process.on('exit', () => preview.kill());
const url = `http://127.0.0.1:${PORT}/`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch { /* starting */ } await sleep(150); }

// ---------------------------------------------------------------- the fence: nothing leaves this machine
const OFFSITE = /^(https?|wss?):\/\/(?!(127\.0\.0\.1|localhost)[:/])/;
const offsite = [];
const settingsFor = (pk) => ({ key: `wubl:nostr:settings:${pk}`, value: JSON.stringify({ version: 1, values: { lookupRelays: [], relays: [relayA.url], allowPrivateHints: true } }) });
const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await ctx.route(OFFSITE, (r) => { offsite.push(r.request().url()); return r.abort(); });
await ctx.routeWebSocket(OFFSITE, (ws) => { offsite.push(ws.url()); ws.close(); });
await ctx.addInitScript((s) => { try { if (!localStorage.getItem(s.key)) localStorage.setItem(s.key, s.value); } catch { /* sandboxed module frames have no storage */ } }, settingsFor(me.pk));
await ctx.addInitScript((relays) => { try { localStorage.setItem('wubl:e2e:pairing-relays', JSON.stringify(relays)); } catch { /* sandboxed frames */ } }, [relayA.url]);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log(`INFO  page error: ${String(e?.message ?? e).slice(0, 200)}`));
page.on('websocket', (ws) => { if (OFFSITE.test(ws.url())) offsite.push(`ws ${ws.url()}`); });

const ev = (fn, arg) => page.evaluate(fn, arg);
const until = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
const shot = async (file, opts = {}) => {
  if (!SHOTS) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, file), ...opts });
  console.log(`SHOT  docs/licensing/${file}`);
};
const step = async (name, fn) => {
  try { await fn(); } catch (e) {
    check(name, false, String(e?.message ?? e).split('\n')[0].slice(0, 200));
    if (DEBUG) await page.screenshot({ path: join(DEBUG, `${name.replace(/\W+/g, '-')}.png`) }).catch((err) => console.log(`INFO  debug shot: ${err.message}`));
  }
};
const text = (sel) => page.locator(sel).first().innerText().catch(() => '');
const attr = (sel, a) => page.locator(sel).first().getAttribute(a).catch(() => null);
const rowIds = (scope) => page.locator(`${scope} [data-license-row]`).evaluateAll((els) => els.map((e) => e.getAttribute('data-license-row')));
// Whether an element lies inside the viewport and is not cut by any scrolling or clipping ancestor.
const unclipped = (sel) => page.locator(sel).first().evaluate((el) => {
  const r = el.getBoundingClientRect();
  if (r.bottom > innerHeight || r.right > innerWidth || r.top < 0 || r.left < 0) return false;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (!/(hidden|auto|scroll|clip)/.test(s.overflow + s.overflowX + s.overflowY)) continue;
    const q = p.getBoundingClientRect();
    if (r.bottom > q.bottom + 1 || r.right > q.right + 1 || r.top < q.top - 1 || r.left < q.left - 1) return false;
  }
  return true;
});
// Each window takes Escape from inside itself: focus it, press Escape, and fail the step if it stays.
const WINDOWS = ['[data-nostr-signin]', '[data-license-confirm]', '[data-project-info]', '[data-settings]', '[data-nostr-publish-window]'];
const closeAll = async () => {
  for (const sel of WINDOWS) {
    const w = page.locator(sel).first();
    if (!(await w.count())) continue;
    // PUBLISH steps back first (DRY RUN → items → closed).
    for (let i = 0; i < 3 && (await w.count()); i++) { await w.focus(); await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
    await w.waitFor({ state: 'detached', timeout: 3000 });
  }
};
const openInfo = async () => {
  await page.keyboard.press('Meta+Shift+I');
  await page.locator('[data-project-info]').waitFor();
  await page.locator('[data-song-license]').waitFor();
};
/** Put the open song on screen again with these meta fields (the shape stampOrigin gives a song opened from DISCOVER). */
const setMeta = (meta) => ev((m) => { const s = window.__wubl; s.replaceProject({ ...s.project, meta: { ...(s.project.meta ?? {}), ...m } }); }, meta);
const openPublish = async () => {
  await page.keyboard.press('Meta+Shift+P');
  await page.locator('[data-nostr-publish-window]').waitFor();
  await ev(() => window.__wublE2E.replan());
};

// ------------------------------------------------------------ 1. SETTINGS › SHARING: the default licence and its picker
async function settingsDefault() {
  await page.keyboard.press('Meta+,');
  await page.locator('[data-settings-section="sharing"]').click();
  const row = '[data-setting-row="sharing.default_license"]';
  await page.locator(row).waitFor();
  check('SETTINGS › SHARING shows the default licence: all rights reserved', (await attr(`${row} [data-license-picker]`, 'data-license-picker')) === ARR
    && /all rights reserved/i.test(await text(`${row} [data-license-open]`)), await text(`${row} [data-license-open]`));
  await page.locator(`${row} [data-license-open]`).click();
  await page.locator(`${row} [data-license-find]`).waitFor();
  const ids = await rowIds(row);
  const expect = ['CC-BY-4.0', 'CC-BY-SA-4.0', 'CC0-1.0', 'Unlicense'];
  const at = expect.map((id) => ids.indexOf(id));
  check('the list opens on the music shortlist: CC BY, CC BY-SA … CC0, public domain, Unlicense', at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1])), ids.slice(0, 12).join(' '));
  check('the music group comes first', (await text(`${row} .grp`)) === 'MUSIC');
  check('the open list is not clipped by the settings window', await unclipped(`${row} .pop`));
  await shot('01-settings-picker-open.png');
  await page.locator(`${row} [data-license-find]`).fill('gpl');
  await until((r) => [...document.querySelectorAll(`${r} [data-license-row]`)].some((e) => /GPL/.test(e.getAttribute('data-license-row'))), row);
  const found = await rowIds(row);
  check('typing "gpl" finds GPL licences from SPDX', found.length >= 2 && found.every((id) => /gpl/i.test(id)) && found.some((id) => /^GPL-3\.0/.test(id)), found.slice(0, 8).join(' '));
  await shot('02-settings-picker-search-gpl.png');
  await page.locator(`${row} [data-license-find]`).fill('');
  await page.locator(`${row} [data-license-row="CC-BY-SA-4.0"] button.pick`).click();
  const kept = await until(() => JSON.parse(localStorage.getItem('wubl.settings') ?? '{}')['sharing.default_license'] === 'CC-BY-SA-4.0', null, 5000);
  check('picking CC BY-SA 4.0 keeps it as the default', kept && (await attr(`${row} [data-license-picker]`, 'data-license-picker')) === 'CC-BY-SA-4.0');
  await shot('03-settings-default-cc-by-sa.png');
  await closeAll();
}

// ------------------------------------------------------------ 2. a new project is stamped with the default
async function newProjectStamped() {
  const before = await ev(() => window.__wubl.project);
  await page.keyboard.press('Meta+Alt+N');
  await until((b) => window.__wubl.project !== b && window.__wubl.project.meta?.license, before, 10000);
  check('a new project carries the default licence in its meta', (await ev(() => window.__wubl.project.meta?.license)) === 'CC-BY-SA-4.0');
  await openInfo();
  check('PROJECT INFO › LICENCE shows CC BY-SA 4.0', (await attr('[data-song-license]', 'data-song-license')) === 'CC-BY-SA-4.0'
    && /BY-SA/.test(await text('[data-song-license] [data-license-open]')), await text('[data-song-license] [data-license-open]'));
  check('…with no FROM note (the song is yours)', (await page.locator('[data-song-license-rule]').count()) === 0);
  await shot('04-project-info-new-song.png');
  await closeAll();
}

async function signIn() {
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter="key"]').click();
  await page.locator('[data-nostr-field="key"]').fill(nsecEncode(me.sk));
  await page.locator('[data-nostr-field="password"]').fill('correct horse battery');
  await page.locator('[data-nostr-field="confirm"]').fill('correct horse battery');
  await page.locator('[data-nostr-action="save"]').click();
  await page.locator('[data-nostr-account]').waitFor({ timeout: 20000 });
  check('signed in with the throwaway key', await until((npub) => document.querySelector('[data-nostr-npub]')?.getAttribute('title') === npub, npubEncode(me.pk), 10000));
  await closeAll();
}

// ------------------------------------------------------------ 3. PUBLISH under all rights reserved asks first
async function publishAsks() {
  await setMeta({ license: ARR });
  await openPublish();
  check('PUBLISH shows the song\'s licence: all rights reserved', (await attr('[data-nostr-publish-license]', 'data-nostr-publish-license')) === ARR);
  const go = page.locator('[data-nostr-publish]');
  check('PUBLISH is ready', await until(() => !document.querySelector('[data-nostr-publish]')?.disabled, null, 20000));
  await go.click();
  await page.locator('[data-license-confirm]').waitFor({ timeout: 5000 });
  check('PUBLISH under all rights reserved asks first', (await attr('[data-license-confirm]', 'data-license-confirm')) === ARR
    && (await page.locator('[data-license-confirm-go]').count()) === 1, await text('[data-license-confirm]'));
  check('the prompt is not clipped', await unclipped('[data-license-confirm]'));
  await shot('05-publish-confirm-all-rights-reserved.png');
  // CHANGE LICENCE edits the song's licence in place, inside the prompt.
  const change = async (id) => {
    await page.locator('[data-license-confirm-change]').click();
    await page.locator(`[data-license-confirm] [data-license-row="${id}"]`).waitFor({ timeout: 5000 });
    if (id !== ARR) await shot('05b-publish-confirm-change-open.png');
    await page.locator(`[data-license-confirm] [data-license-row="${id}"] button`).click();
    await page.waitForFunction((v) => document.querySelector('[data-license-confirm]')?.getAttribute('data-license-confirm') === v, id, { timeout: 5000 });
  };
  await change('CC-BY-4.0');
  check('CHANGE LICENCE in the prompt switches the song to CC BY 4.0', (await attr('[data-nostr-publish-license]', 'data-nostr-publish-license')) === 'CC-BY-4.0'
    && /PUBLISH UNDER CC BY 4\.0/.test(await text('[data-license-confirm-go]')));
  await shot('05c-publish-confirm-changed-cc-by.png');
  await change(ARR);
  await page.locator('[data-license-confirm-back]').click();
  check('BACK closes the prompt and sends nothing', (await page.locator('[data-license-confirm]').count()) === 0 && relayA.received.length === 0);
}

// ------------------------------------------------------------ 4. DRY RUN: one license tag on every event
// A re-plan (the autosave after an edit) drops the dry run and goes back to the items: let it settle first.
const dryRun = async () => {
  await page.waitForTimeout(1500);
  await ev(() => window.__wublE2E.replan());
  await page.locator('[data-nostr-dry-run]').click();
  await page.locator('[data-nostr-dry-events]').waitFor();
};
async function dryRunTags() {
  await dryRun();
  const n = await page.locator('[data-nostr-dry-event]').count();
  const bad = [];
  for (let i = 0; i < n; i++) {
    const evt = page.locator('[data-nostr-dry-event]').nth(i);
    await evt.click();
    const raw = await page.locator('pre.raw').first().innerText();
    const tags = (JSON.parse(raw).tags ?? []).filter((t) => t[0] === 'license');
    if (tags.length !== 1 || tags[0][1] !== ARR) bad.push(`${await evt.getAttribute('data-nostr-dry-event')}: ${JSON.stringify(tags)}`);
    await evt.click();
  }
  check('every DRY RUN event has exactly one license tag (the song\'s)', n >= 1 && bad.length === 0, bad.length ? bad.slice(0, 3).join('; ') : `${n} events`);
  if (!(await page.locator('[data-nostr-dry-events]').count())) { console.log('INFO  the dry run was re-planned away; running it again'); await dryRun(); }
  await page.locator('[data-nostr-dry-event]').first().click();
  // Scroll the list so the license tag sits in the middle of the view.
  await page.locator('pre.raw').first().evaluate((el) => {
    const at = el.textContent.split('\n').findIndex((l) => l.trim() === '"license",');
    const list = el.closest('[data-nostr-dry-events]');
    const y = el.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop + at * parseFloat(getComputedStyle(el).lineHeight);
    list.scrollTop = Math.max(0, y - list.clientHeight / 2);
  });
  check('relays saw nothing from the dry run', relayA.received.length === 0 && server.puts === 0);
  await shot('06-dry-run-license-tag.png');
  await closeAll();
}

// ------------------------------------------------------------ 5. songs opened from someone else
const origin = (license) => ({ address: `30570:${other.pk}:late-tram`, pubkey: other.pk, license, title: 'late tram home' });
async function originNoDerivatives() {
  await setMeta({ license: 'CC-BY-ND-4.0', origin: origin('CC-BY-ND-4.0') });
  await openInfo();
  check('PROJECT INFO shows the FROM note for a song from someone else', (await page.locator('[data-song-license-rule]').count()) === 1, await text('[data-song-license-rule]'));
  check('the FROM note is one line', await page.locator('[data-song-license-rule]').evaluate((el) => el.getBoundingClientRect().height < 24));
  await shot('07-project-info-from-cc-by-nd.png');
  await closeAll();
  await openPublish();
  check('PUBLISH says NOT YOURS under CC BY-ND', /NOT YOURS/.test(await text('[data-nostr-license-blocked]')), await text('[data-nostr-license-blocked]'));
  check('…and the PUBLISH button is disabled', await page.locator('[data-nostr-publish]').isDisabled());
  await shot('08-publish-not-yours-cc-by-nd.png');
  await closeAll();
}

async function originShareAlike() {
  await setMeta({ license: 'CC-BY-SA-4.0', origin: origin('CC-BY-SA-4.0') });
  await openInfo();
  const open = page.locator('[data-song-license] [data-license-open]');
  check('a song from someone else under CC BY-SA keeps its licence: the picker is locked', await open.isDisabled() && /locked/.test(await open.innerText()), await open.innerText());
  check('…with a FROM note', (await page.locator('[data-song-license-rule]').count()) === 1, await text('[data-song-license-rule]'));
  await shot('09-project-info-from-cc-by-sa-locked.png');
  await closeAll();
  await openPublish();
  check('PUBLISH lets a share-alike song go out under the same licence', !(await page.locator('[data-nostr-license-blocked]').count())
    && (await attr('[data-nostr-publish-license]', 'data-nostr-publish-license')) === 'CC-BY-SA-4.0');
  await closeAll();
}

try {
  await page.goto(`${url}?starter`);
  const booted = await until(() => window.__wubl?.devices.length >= 7 && !!window.__wublE2E, null, 60000);
  check('the starter song boots (e2e build)', booted, await ev(() => `${window.__wubl?.devices.length} devices, hooks ${!!window.__wublE2E}`).catch((e) => e.message));
  await step('SETTINGS › SHARING', settingsDefault);
  await step('new project', newProjectStamped);
  await step('sign in', signIn);
  await step('PUBLISH asks under all rights reserved', publishAsks);
  await step('DRY RUN license tags', dryRunTags);
  await step('origin: CC BY-ND', originNoDerivatives);
  await step('origin: CC BY-SA', originShareAlike);
  check('nothing left this machine', offsite.length === 0, offsite.slice(0, 3).join(' '));
} finally {
  await browser.close();
  relayA.close(); server.close();
  preview.kill();
}
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
