// Headless check of DISCOVER against a synthetic Nostr network of 43 local relays and about 220 people (see
// fixtures/relay-world.mjs: outboxes one selection of 20 relays cannot cover, relays that refuse, stall, lag or drop,
// people with no relay list or one only a lookup relay has, and 130 newer manifests of other apps on a bootstrap relay).
//   FOLLOWS and + THEIR FOLLOWS list every author who can be reached, each read with an empty catalogue, and FOLLOWS
//   again with the relay lists already cached, when people have published more since;
//   GLOBAL lists the owner's own module and every wubl item on the bootstrap relays, and lists them again after a
//   reopen, after switching tabs and after a reload; items that reach a relay late are found by the next read and by a
//   live feed; the page never holds more than MAX_SOCKETS open relay sockets; nothing leaves 127.0.0.1.
// Every wait is for a condition, up to a cap. Times are printed as information. Never opens a visible window.
// Screenshots: docs/screenshots/nostr/30-discovery-*.png at 1440 × 900 (DPR 2, or DPR 1 when a file would reach 600 KB).
//
//   node scripts/build-devices.mjs                 (once: the studio build needs its output)
//   node tests/e2e/discovery-world.mjs             (builds its own `--mode e2e` copy of the studio)
// WUBL_PORT: preview port (4373). WUBL_RELAY_BASE: first of 43 relay ports (24400). WUBL_SHOTS: another folder for the
// screenshots. WUBL_BEFORE=1: for a studio without the `lookupRelays` setting, which refuses settings it does not know.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { nsecEncode } from 'nostr-tools/nip19';

/**
 * The most relay sockets the page may have open at one moment: 20 for a read's results (settings.maxRelays), up to 20
 * of people's own relays read for their follow and relay lists (the planner's directory budget), 3 configured relays
 * (two bootstrap, one lookup) and 4 for the open item's detail.
 */
const MAX_SOCKETS = 20 + 20 + 3 + 4;
/** How long a read may take. The client gives a relay 60 s, so a fallback after that timeout still counts. */
const CAP_MS = 80_000;
/** GLOBAL depends on healthy relays only. */
const GLOBAL_CAP_MS = 40_000;

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { item, kinds } = await import(join(root, 'packages/nostr/src/index.ts'));
const { relayWorld } = await import('./fixtures/relay-world.mjs');

const PORT = process.env.WUBL_PORT ?? '4373';
const BEFORE = process.env.WUBL_BEFORE === '1';
const E2E_DIST = 'node_modules/.e2e-dist-discovery';
const SHOTS = process.env.WUBL_SHOTS ? resolve(process.env.WUBL_SHOTS) : join(root, 'docs/screenshots/nostr');
const MAX_SHOT = 600 * 1024;
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const info = (text) => console.log(`INFO  ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seconds = (ms) => ms === null ? 'never' : `${(ms / 1000).toFixed(1)} s`;
/** Wait for a condition in this process. */
const settled = async (fn, cap) => { for (const end = Date.now() + cap; Date.now() < end; await sleep(50)) if (fn()) return true; return !!fn(); };

// ---------------------------------------------------------------- the e2e build
mkdirSync(SHOTS, { recursive: true });
const built = spawnSync('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'build', '--mode', 'e2e', '--outDir', E2E_DIST, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
check('the e2e build builds', built.status === 0, built.status === 0 ? '' : 'run node scripts/build-devices.mjs first');
if (built.status !== 0) process.exit(1);

// ---------------------------------------------------------------- the network
const world = await relayWorld({ item, kinds, base: Number(process.env.WUBL_RELAY_BASE ?? 24400) });
const { owner, follows, second, flooded, quiet, lookup, boot, reachable, unreachable } = world;
info(`${world.relays.length} relays; ${follows.length} follows, ${second.length} more in the second hop; ${world.soleRelays.follows} relays are the only home of some follow`);
info(`unreachable (every write relay refuses or never answers): ${unreachable.map((p) => `${p.name} [${p.hop === 1 ? 'follow' : '2nd hop'}: ${p.writes.map((r) => r.name).join(' + ')}]`).join(', ')}`);

const vite = join(root, 'apps/studio/node_modules/.bin/vite');
const server = spawn(vite, ['preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort', '--bypass-lock', '--outDir', E2E_DIST], { cwd: join(root, 'apps/studio'), stdio: 'ignore' });
let gone = false;
server.on('exit', () => { gone = true; });
process.on('exit', () => server.kill());
const url = `http://127.0.0.1:${PORT}/`;
for (let i = 0; i < 200 && !gone; i++) { try { if ((await fetch(url)).ok) break; } catch { /* starting */ } await sleep(100); }
if (gone) { check(`the preview server runs on port ${PORT}`, false, 'is the port in use? set WUBL_PORT'); world.close(); process.exit(1); }

// ---------------------------------------------------------------- the browser and its fence: nothing leaves this machine
const OFFSITE = /^(https?|wss?):\/\/(?!(127\.0\.0\.1|localhost)[:/])/;
const offsite = [];
const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await ctx.route(OFFSITE, (r) => { offsite.push(r.request().url()); return r.abort(); });
await ctx.routeWebSocket(OFFSITE, (ws) => { offsite.push(ws.url()); ws.close(); });
const settings = { relays: boot.map((r) => r.url), allowPrivateHints: true, ...(BEFORE ? {} : { lookupRelays: [lookup.url] }) };
await ctx.addInitScript((s) => { try { if (!localStorage.getItem(s.key)) localStorage.setItem(s.key, s.value); } catch { /* sandboxed module frames have no storage */ } },
  { key: `wubl:nostr:settings:${owner.pk}`, value: JSON.stringify({ version: 1, values: settings }) });
// Count the page's relay sockets in the OPEN state at every open. (A relay sees a close a moment after the page does.)
await ctx.addInitScript((ports) => {
  if (window !== window.top) return;
  const Native = window.WebSocket, live = new Set(), count = window.__sockets = { peak: 0, opened: 0, open: () => [...live].filter((w) => w.readyState === 1).length };
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      if (!ports.includes(Number(new URL(this.url).port))) return;
      live.add(this);
      this.addEventListener('open', () => { count.opened++; count.peak = Math.max(count.peak, count.open()); });
      this.addEventListener('close', () => live.delete(this));
    }
  };
}, world.relays.map((r) => Number(new URL(r.url).port)));
const page = await ctx.newPage();
page.on('websocket', (ws) => { if (OFFSITE.test(ws.url())) offsite.push(`ws ${ws.url()}`); });
page.on('worker', (w) => { if (OFFSITE.test(w.url())) offsite.push(`worker ${w.url()}`); });
page.on('pageerror', (e) => info(`page error: ${String(e?.message ?? e).slice(0, 200)}`));

const until = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
const peaks = [];
/** Note the peak of the phase that ends here; the next phase starts from what is open now. */
const phase = async (name) => { peaks.push({ name, relaySide: world.sockets.peak, ...world.sockets.atPeak, ...await page.evaluate(() => { const c = window.__sockets, r = { peak: c.peak, opened: c.opened }; c.peak = c.open(); c.opened = 0; return r; }) }); world.sockets.peak = world.sockets.open; };
const shot = async (file) => {
  const path = join(SHOTS, file);
  await page.waitForTimeout(250);
  await page.screenshot({ path });
  let size = statSync(path).size, dpr = 2;
  if (size >= MAX_SHOT) { await page.screenshot({ path, scale: 'css' }); size = statSync(path).size; dpr = 1; }
  check(`screenshot ${file} < 600 KB`, size < MAX_SHOT, `${Math.round(size / 1024)} KB, DPR ${dpr}`);
};
const booted = () => until(() => window.__wubl?.devices.length >= 7 && !!window.__wublE2E, null, 60000);
let openedAt = 0;
const openDiscover = async () => { openedAt = Date.now(); await page.keyboard.press('Meta+Shift+D'); await page.locator('[data-nostr-discover]').waitFor(); };
const closeDiscover = async () => { await page.locator('[data-nostr-discover]').focus(); await page.keyboard.press('Escape'); await page.locator('[data-nostr-discover]').waitFor({ state: 'detached' }); };
/** An empty catalogue: it lives in memory, so a reload empties it. The account has to come back by itself. */
const reload = async () => {
  await page.reload();
  const ok = await booted() && await page.locator('[data-nostr-account-button]').waitFor({ timeout: 20000 }).then(() => true, () => false);
  if (!ok) throw new Error('the studio did not come back signed in after a reload');
};
/** Show a tab and wait until it lists every wanted item (by coordinate), or the cap. */
const read = (source, items, cap = CAP_MS) => page.evaluate(async ({ source, want, cap }) => {
  const tab = document.querySelector(`[data-nostr-discover-source="${source}"]`), t0 = performance.now();
  if (tab.getAttribute('aria-selected') !== 'true') tab.click();
  let first = null, last = null, full = null, found = [], rows = [];
  for (;;) {
    await new Promise((r) => setTimeout(r, 50));
    const t = performance.now() - t0;
    if (document.querySelector('[data-nostr-discover]').dataset.source === source) {
      rows = window.__wublE2E.discoverRows();
      const shown = new Set(rows), hit = want.filter((k) => shown.has(k));
      if (rows.length) first ??= t;
      if (hit.length > found.length) last = t;
      found = hit;
      if (found.length === want.length) full = t;
    }
    if (full !== null || t > cap) return { rows, found, first, last, full, progress: (({ textContent, dataset }) => `${textContent.replace(/\s+/g, ' ').trim()}; done ${dataset.done}${dataset.reached ? `, reached ${dataset.reached}` : ''}`)(document.querySelector('[data-nostr-discover-progress]')) };
  }
}, { source, want: items.map((i) => i.key), cap });
/** Found and expected per kind of author, so a failure names its cause. */
const report = (name, people, items, r) => {
  const by = new Map(), got = new Set(r.found);
  people.forEach((p, i) => { const b = by.get(p.bucket) ?? by.set(p.bucket, [0, 0]).get(p.bucket); b[1]++; if (got.has(items[i].key)) b[0]++; });
  info(`${name}: first row ${seconds(r.first)}, full coverage ${seconds(r.full)}${r.full === null ? ` (last new author at ${seconds(r.last)}, waited ${seconds(CAP_MS)})` : ''}; "${r.progress}"`);
  info(`${name} by author: ${[...by].map(([b, [n, of]]) => `${b} ${n}/${of}`).join(', ')}`);
};
/** For items that were not listed: what each of their relays was asked about them since DISCOVER was opened. */
const explain = (items, people, r) => {
  const since = openedAt;
  const got = new Set(r.found), missing = items.map((i, n) => ({ i, p: people[n] })).filter(({ i }) => !got.has(i.key));
  for (const { i, p } of missing.slice(0, 25)) {
    info(`missing: ${i.title} (${p.bucket})`);
    for (const relay of p.writes) {
      const asked = relay.asked.filter((a) => a.at >= since && a.filters.some((f) => f.kinds?.includes(i.event.kind) && (!f.authors || f.authors.includes(p.pk))));
      info(`    ${relay.name}: ${relay.connections} connections so far, ${relay.asked.filter((a) => a.at >= since).length} REQs, ${asked.length} could match${asked.slice(-2).map((a) => ` · ${seconds(a.at - since)} ${JSON.stringify(a.filters.map(({ authors, ...f }) => ({ ...f, ...(authors ? { authors: `${authors.length} people` } : {}) }))).slice(0, 260)}`).join('')}`);
    }
  }
  if (missing.length > 25) info(`... and ${missing.length - 25} more`);
};
const LOOKUP = 'list only on the lookup relay';
const coverage = async (name, people, source) => {
  const r = await read(source, people.map((p) => p.items[0]));
  const got = new Set(r.found), score = (xs) => [xs.filter((p) => got.has(p.items[0].key)).length, xs.length];
  const [n, of] = score(people.filter((p) => p.bucket !== LOOKUP)), [m, mof] = score(people.filter((p) => p.bucket === LOOKUP));
  check(`${name} lists every reachable author`, n === of, `${n}/${of}`);
  check(`${name} lists the authors whose relay list only a lookup relay has`, m === mof, `${m}/${mof}`);
  report(name, people, people.map((p) => p.items[0]), r);
  explain(people.map((p) => p.items[0]), people, r);
  const known = new Set(people.map((p) => p.pk)), others = [...new Set(r.rows.map((k) => k.split(':')[1]))].filter((pk) => !known.has(pk));
  if (others.length) info(`${name} also lists ${others.length} other author(s)${others.includes(owner.pk) ? ', the owner among them' : ''}`);
};
const step = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, String(e?.message ?? e).split('\n')[0].slice(0, 200)); } };

try {
  await page.goto(`${url}?starter`);
  check('the studio boots', await booted());
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter="key"]').click();
  await page.locator('[data-nostr-field="key"]').fill(nsecEncode(owner.sk));
  await page.locator('[data-nostr-field="password"]').fill('correct horse battery');
  await page.locator('[data-nostr-field="confirm"]').fill('correct horse battery');
  await page.locator('[data-nostr-action="save"]').click();
  await page.locator('[data-nostr-account]').waitFor({ timeout: 20000 });
  check('signed in: the profile came from the local relays', await until(() => document.querySelector('[data-nostr-account]')?.textContent?.includes('tester'), null, 15000));
  // Settings the studio refuses fall back to the public defaults: every read below would then test nothing.
  check('the studio took the local relay settings', await page.evaluate(({ key, want }) => JSON.stringify(JSON.parse(localStorage.getItem(key)).values.relays) === want, { key: `wubl:nostr:settings:${owner.pk}`, want: JSON.stringify(settings.relays) })
    && boot.every((r) => r.reqs > 0), boot.map((r) => `${r.name} ${r.reqs} REQs`).join(', '));
  await page.locator('[data-nostr-close]').first().click();
  await phase('sign-in');

  const hop1 = reachable(follows), hop2 = [...hop1, ...reachable(second)];
  await step('FOLLOWS', async () => {
    await reload();
    await openDiscover();
    await coverage('FOLLOWS', hop1, 'following');
    await shot('50-discovery-follows.png');
    await phase('FOLLOWS');
  });
  await step('FOLLOWS with cached relay lists', async () => {
    await closeDiscover();
    const more = world.moreFromFollows();
    await openDiscover();
    const r = await read('following', more);
    check('FOLLOWS opened again (relay lists cached) lists what people published since', r.found.length === more.length, `${r.found.length}/${more.length}`);
    report('FOLLOWS again', more.map((m) => m.person), more, r);
    explain(more, more.map((m) => m.person), r);
    await phase('FOLLOWS again');
  });
  await step('+ THEIR FOLLOWS', async () => {
    await reload();
    await openDiscover();
    await coverage('+ THEIR FOLLOWS', hop2, 'network');
    await shot('51-discovery-their-follows.png');
    await phase('+ THEIR FOLLOWS');
  });

  // ------------------------------------------------------------ GLOBAL: the same items every time
  const mine = owner.items[0].key, all = world.globalItems, groups = { 'the owner’s module': [mine] };
  for (const r of boot) groups[`items on ${r.name}`] = all.filter((i) => r.events.some((e) => e.id === i.event.id)).map((i) => i.key);
  const listed = [], authorOf = (i) => [owner, ...follows, ...second, ...world.strangers].find((p) => p.pk === i.event.pubkey);
  const global = async (when) => {
    const r = await read('global', all, GLOBAL_CAP_MS), got = new Set(r.found);
    check(`GLOBAL ${when} lists the owner's module and every item on the bootstrap relays`, r.found.length === all.length,
      `${r.found.length}/${all.length}: ${Object.entries(groups).map(([n, ks]) => `${n} ${ks.filter((k) => got.has(k)).length}/${ks.length}`).join(', ')}`);
    info(`GLOBAL ${when}: first row ${seconds(r.first)}, full coverage ${seconds(r.full)}; ${r.rows.length} rows in all; "${r.progress}"`);
    explain(all, all.map(authorOf), r);
    listed.push([...r.found].sort().join());
  };
  await step('GLOBAL', async () => {
    await reload();
    await openDiscover();
    await global('first');
    await closeDiscover();
    await openDiscover();
    await global('after a reopen');
    for (const other of ['following', 'network']) {
      await page.locator(`[data-nostr-discover-source="${other}"]`).click();
      await until((s) => document.querySelector('[data-nostr-discover]')?.dataset.source === s && !!document.querySelector('[data-nostr-discover-row]'), other, GLOBAL_CAP_MS);
      await global(`after a look at ${other === 'following' ? 'FOLLOWS' : '+ THEIR FOLLOWS'}`);
    }
    await phase('GLOBAL');
    await reload();
    await openDiscover();
    await global('after a reload');
    await shot('52-discovery-global-reload.png');
    check('GLOBAL listed the same of those items every time', new Set(listed).size === 1, listed.map((l) => l ? l.split(',').length : 0).join(', '));
  });

  // ------------------------------------------------------------ late arrivals, on the bootstrap relay without the flood
  await step('late items', async () => {
    const caughtUp = () => settled(() => quiet.liveGlobal(kinds.preset).length > 0, GLOBAL_CAP_MS);
    check('an earlier GLOBAL read of that relay ended', await caughtUp() && await until(() => document.querySelector('[data-nostr-discover-progress]')?.dataset.done === 'true', null, CAP_MS));
    await closeDiscover();
    const next = world.late('Late Nextread', 7 * 60);
    next.push(quiet);
    await openDiscover();
    const r = await read('global', [next], GLOBAL_CAP_MS);
    check('an item signed 7 minutes ago that reached the relay after a GLOBAL read is in the next one', r.found.length === 1, seconds(r.full));
    explain([next], [{ ...next.person, writes: [quiet] }], r);
    const ready = await caughtUp(), live = world.late('Late Livefeed', 6 * 60), pushed = live.push(quiet);
    const l = await read('global', [live], GLOBAL_CAP_MS);
    check('an item signed 6 minutes ago that reaches the relay now shows up on the live feed', l.found.length === 1, `${seconds(l.full)}; a live subscription was open: ${ready}; the relay sent it to ${pushed}`);
    explain([live], [{ ...live.person, writes: [quiet] }], l);
    await phase('GLOBAL after a reload, late items');
  });
} catch (e) {
  check('the run finished', false, String(e?.message ?? e).split('\n')[0].slice(0, 200));
} finally {
  await browser.close();
  server.kill();
  world.close();
}

// Counted by the relays, which see a close a moment after the page does. The page itself must open none: relay traffic on
// the main thread interrupts the music (tests/bench/social).
const peak = Math.max(0, ...peaks.map((p) => p.relaySide)), own = peaks.reduce((n, p) => n + p.opened, 0);
check(`no more than ${MAX_SOCKETS} relay sockets were open at once`, peak > 0 && peak <= MAX_SOCKETS, `peak ${peak}: ${peaks.map((p) => `${p.name} ${p.relaySide}`).join(', ')}`);
check('the main thread opened no relay socket: they all belong to the worker', own === 0 && world.sockets.accepted > 0, `${own} on the main thread, ${world.sockets.accepted} accepted`);
info(`as the relays saw it: ${peaks.map((p) => `${p.name} ${p.relaySide} at once, ${p.idle} of them with no open request, to ${p.relays} relays`).join('; ')}`);
check('no request or WebSocket left this machine', offsite.length === 0, offsite.slice(0, 5).join(' '));
console.log(failures ? `\n${failures} check(s) failed` : '\nall discovery checks passed');
process.exit(failures ? 1 : 0);
