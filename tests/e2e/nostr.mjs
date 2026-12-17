// Headless check of the studio's nostr GUI against a local world: two in-process NIP-01 relays (ws) and two
// in-process Blossom servers (http), nothing else. A throwaway key signs in through the dialog; the starter song
// gets a local module, a sample and a preset; DISCOVER reads two followed authors from their own relays (outbox);
// state glyphs show in the Browser, chain cards, PARAMS presets, samples, PROJECTS and the header; PUBLISH reviews,
// DRY RUN, one batch signature, then one relay refusing (pow) and one Blossom server dropping a file → PARTIAL,
// RETRY, IGNORE AND FINISH → PUBLISHED; a modified preset is MODIFIED with 1 TO PUBLISH; LATER leaves a job in the
// queue drawer (⌘⇧U) and status chip; while the transport plays the signer is a toast, not a modal.
// FOLLOWS reads a followed author's own 10002 relay that is not in settings (and never asks a relay nobody lists);
// a fresh browser profile finds the published module in DISCOVER, ADDs it and loads it from the local Blossom server.
// Any request or WebSocket off 127.0.0.1/localhost is aborted and fails the run. Never opens a visible window.
// Screenshots: docs/screenshots/nostr/*.png at 1440 × 900 (DPR 2, or DPR 1 when a file would reach 600 KB).
//
//   node tests/e2e/nostr.mjs      (builds its own `--mode e2e` copy of the studio; WUBL_PORT overrides 4371)
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { nsecEncode } from 'nostr-tools/nip19';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { WebSocketServer } = createRequire(join(root, 'packages/nostr/package.json'))('ws');
const { item, kinds, parseEvent } = await import(join(root, 'packages/nostr/src/index.ts'));
const { SOFTLP } = await import('./fixtures/modules.mjs');

const PORT = process.env.WUBL_PORT ?? '4371';
const E2E_DIST = 'node_modules/.e2e-dist-nostr';
const SHOTS = join(root, 'docs/screenshots/nostr');
const MAX_SHOT = 600 * 1024;
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------- a local relay (NIP-01: REQ EVENT CLOSE, OK, EOSE)
const matches = (f, e) => (!f.ids || f.ids.includes(e.id)) && (!f.authors || f.authors.includes(e.pubkey)) && (!f.kinds || f.kinds.includes(e.kind))
  && (f.since === undefined || e.created_at >= f.since) && (f.until === undefined || e.created_at <= f.until)
  && Object.entries(f).filter(([k]) => /^#[a-zA-Z]$/.test(k)).every(([k, vals]) => e.tags.some((t) => t[0] === k.slice(1) && vals.includes(t[1])));
const addressOf = (e) => e.kind === 0 || e.kind === 3 || (e.kind >= 10000 && e.kind < 20000) ? `${e.kind}:${e.pubkey}`
  : e.kind >= 30000 && e.kind < 40000 ? `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')?.[1] ?? ''}` : null;

async function relay(name) {
  const r = { name, events: [], refuse: null, rateLimitOnce: new Set(), received: [], unknown: [], reqs: [], connections: 0 };
  r.store = (e) => {
    const a = addressOf(e);
    if (a) { const old = r.events.find((x) => addressOf(x) === a); if (old && old.created_at > e.created_at) return; r.events = r.events.filter((x) => addressOf(x) !== a); }
    if (!r.events.some((x) => x.id === e.id)) r.events.push(e);
  };
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((res) => wss.on('listening', res));
  const subs = new Set();
  wss.on('connection', (ws) => {
    r.connections++;
    const mine = new Map();
    ws.on('close', () => { for (const s of mine.values()) subs.delete(s); });
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(String(raw)); } catch { return; }
      const [verb, ...rest] = msg;
      if (verb === 'REQ') {
        const [id, ...filters] = rest;
        r.reqs.push(...filters);
        const found = r.events.filter((e) => filters.some((f) => matches(f, e))).sort((a, b) => b.created_at - a.created_at);
        const limit = Math.min(...filters.map((f) => f.limit ?? Infinity));
        for (const e of found.slice(0, limit)) ws.send(JSON.stringify(['EVENT', id, e]));
        ws.send(JSON.stringify(['EOSE', id]));
        const s = { ws, id, filters }; mine.set(id, s); subs.add(s);
      } else if (verb === 'CLOSE') { const s = mine.get(rest[0]); if (s) { subs.delete(s); mine.delete(rest[0]); } }
      else if (verb === 'EVENT') {
        const e = rest[0];
        r.received.push(e);
        if (!verifyEvent(e)) return ws.send(JSON.stringify(['OK', e.id, false, 'invalid: bad signature']));
        if (r.rateLimitOnce.has(e.kind)) { r.rateLimitOnce.delete(e.kind); r.rateLimited = (r.rateLimited ?? 0) + 1; return ws.send(JSON.stringify(['OK', e.id, false, 'rate-limited: slow down'])); }
        if (r.refuse?.(e)) return ws.send(JSON.stringify(['OK', e.id, false, 'blocked: pow of 20 required']));
        r.store(e);
        ws.send(JSON.stringify(['OK', e.id, true, '']));
        for (const s of subs) if (s.filters.some((f) => matches(f, e))) s.ws.send(JSON.stringify(['EVENT', s.id, e]));
      } else { r.unknown.push(verb); if (verb === 'COUNT') ws.send(JSON.stringify(['CLOSED', rest[0], 'unsupported: COUNT'])); }
    });
  });
  r.url = `ws://127.0.0.1:${wss.address().port}/`;
  r.close = () => { for (const c of wss.clients) c.terminate(); wss.close(); };
  return r;
}

// ---------------------------------------------------------------- a local Blossom server (BUD-01/02/11)
async function blossom(name, owner) {
  const b = { name, blobs: new Map(), puts: [], refused: [], hang: null, dropped: 0, gets: [] };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-SHA-256', 'Access-Control-Expose-Headers': 'X-Reason' };
  const refuse = (res, status, reason) => { b.refused.push(reason); res.writeHead(status, { ...cors, 'X-Reason': reason }); res.end(); };
  const server = createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const sha = req.url.slice(1).split(/[.?]/)[0];
    if (req.method === 'HEAD' || req.method === 'GET') {
      if (req.method === 'GET') b.gets.push(sha);
      const blob = b.blobs.get(sha);
      res.writeHead(blob ? 200 : 404, { ...cors, ...(blob ? { 'Content-Length': blob.bytes.length, 'Content-Type': blob.type } : {}) });
      return res.end(req.method === 'GET' && blob ? blob.bytes : undefined);
    }
    if (req.method !== 'PUT' || req.url !== '/upload') return refuse(res, 404, 'not found');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bytes = Buffer.concat(chunks), hash = createHash('sha256').update(bytes).digest('hex'), type = req.headers['content-type'] ?? '';
      b.puts.push({ sha: hash, type });
      // A file that never makes it: the server goes quiet, then drops the connection (the client sees a network error).
      if (b.hang?.({ sha: hash, type })) { b.dropped++; setTimeout(() => req.socket.destroy(), 1000); return; }
      const auth = /^Nostr (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      let permit; try { permit = JSON.parse(Buffer.from(auth ?? '', 'base64url').toString('utf8')); } catch { return refuse(res, 401, 'no permit'); }
      const tag = (k) => permit.tags?.filter((t) => t[0] === k).map((t) => t[1]) ?? [];
      if (!verifyEvent(permit)) return refuse(res, 401, 'permit: bad signature');
      if (permit.kind !== 24242 || !tag('t').includes('upload')) return refuse(res, 401, 'permit: not an upload permit');
      if (permit.pubkey !== owner) return refuse(res, 403, 'permit: someone else');
      if (!(Number(tag('expiration')[0]) > now())) return refuse(res, 401, 'permit: expired');
      if (!tag('x').includes(hash)) return refuse(res, 403, 'permit: file not in its x tags');
      if (req.headers['x-sha-256'] && req.headers['x-sha-256'] !== hash) return refuse(res, 400, 'X-SHA-256 differs from the body');
      b.blobs.set(hash, { bytes, type });
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ url: `${b.url}/${hash}`, sha256: hash, size: bytes.length, type, uploaded: now() }));
    });
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  b.url = `http://127.0.0.1:${server.address().port}`;
  b.close = () => { server.closeAllConnections(); server.close(); };
  return b;
}

// ---------------------------------------------------------------- people and seeded events
const person = (name) => {
  const sk = generateSecretKey(), pk = getPublicKey(sk);
  return { name, sk, pk, sign: (e) => finalizeEvent({ created_at: now() - 60, ...e, pubkey: pk }, sk) };
};
const me = person('tester'), alice = person('alice'), bob = person('bob');
const [relayA, relayB] = await Promise.all([relay('A'), relay('B')]);
const [blossomA, blossomB] = await Promise.all([blossom('A', me.pk), blossom('B', me.pk)]);
const relays = [relayA, relayB];

const profile = (p) => p.sign({ kind: 0, tags: [], content: JSON.stringify({ name: p.name }) });
const writes = (p, urls) => p.sign({ kind: 10002, tags: urls.map((u) => ['r', u, 'write']), content: '' });
const seed = (r, ...events) => { for (const e of events) r.store(e); };
const listing = (p, spec) => { const { pubkey, ...u } = item(p.pk, spec, now() - 120); return p.sign(u); };
// Directory (profiles, relay lists, follows) on both relays; each author's works only on their own relay.
for (const r of relays) {
  seed(r, profile(me), profile(alice), profile(bob),
    writes(me, [relayA.url, relayB.url]),
    me.sign({ kind: 10063, tags: [['server', blossomA.url], ['server', blossomB.url]], content: '' }),
    me.sign({ kind: 3, tags: [['p', alice.pk], ['p', bob.pk]], content: '' }),
    writes(alice, [relayA.url]), writes(bob, [relayB.url]));
}
const works = (p) => [
  listing(p, { type: 'module', d: `${p.name}-verb`, title: `${p.name.toUpperCase()} VERB`, role: 'effect', description: `a reverb by ${p.name}`,
    implementations: [{ format: 'nip5d', ref: `${kinds.manifest}:${p.pk}:${p.name}-verb` }] }),
  listing(p, { type: 'preset', d: `${p.name}-warm`, title: `${p.name.toUpperCase()} WARM`, role: 'effect', params: 'c'.repeat(64),
    preset: { format: 'wubl.preset/1', module: 'wubl:device:fx-tape', params: { drive: 0.4 } } }),
];
seed(relayA, ...works(alice));
seed(relayB, ...works(bob));

// ---------------------------------------------------------------- FOLLOWS proof: outbox relays outside the settings
// carol lists relay C (not a bootstrap/settings relay) as her only write relay (10002 on A and B); her works are only
// on C. dave has no 10002 and his works are only on relay D. Both are followed. FOLLOWS must find carol through her
// 10002 (relay C gets an authors REQ for her) and cannot find dave (relay D is never asked). Loopback hints count
// only with allowPrivateHints, which the e2e settings turn on (the browser fence is unchanged).
const carol = person('carol'), dave = person('dave');
const [relayC, relayD] = await Promise.all([relay('C'), relay('D')]);
for (const r of relays) {
  seed(r, profile(carol), profile(dave), writes(carol, [relayC.url]),
    me.sign({ kind: 3, created_at: now() - 30, tags: [['p', alice.pk], ['p', bob.pk], ['p', carol.pk], ['p', dave.pk]], content: '' }));
}
seed(relayC, ...works(carol));
seed(relayD, ...works(dave));

// ---------------------------------------------------------------- the e2e build, and the production build stays clean
mkdirSync(SHOTS, { recursive: true });
const built = spawnSync('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'build', '--mode', 'e2e', '--outDir', E2E_DIST, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
check('the e2e build builds', built.status === 0);
const hookIn = (dir) => { try { return readdirSync(join(root, 'apps/studio', dir, 'assets')).some((f) => f.endsWith('.js') && /__wublE2E|addSample\(\{/.test(readFileSync(join(root, 'apps/studio', dir, 'assets', f), 'utf8'))); } catch { return null; } };
const prodHook = hookIn('dist');
check('the production build has none of the e2e hooks (the e2e build does)', prodHook === false && hookIn(E2E_DIST) === true, prodHook === null ? 'apps/studio/dist missing' : '');

const vite = join(root, 'apps/studio/node_modules/.bin/vite');
const server = spawn(vite, ['preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort', '--bypass-lock', '--outDir', E2E_DIST], { cwd: join(root, 'apps/studio'), stdio: 'ignore' });
process.on('exit', () => server.kill());
const url = `http://127.0.0.1:${PORT}/`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch { /* starting */ } await sleep(150); }

// ---------------------------------------------------------------- the fence: nothing leaves this machine
const OFFSITE = /^(https?|wss?):\/\/(?!(127\.0\.0\.1|localhost)[:/])/;
const offsite = [];
const fence = async (ctx) => {
  await ctx.route(OFFSITE, (r) => { offsite.push(r.request().url()); return r.abort(); });
  await ctx.routeWebSocket(OFFSITE, (ws) => { offsite.push(ws.url()); ws.close(); });
  ctx.on('page', (p) => watch(p));
};
const watch = (p) => {
  p.on('websocket', (ws) => { if (OFFSITE.test(ws.url())) offsite.push(`ws ${ws.url()}`); });
  p.on('pageerror', (e) => console.log(`INFO  page error: ${String(e?.message ?? e).slice(0, 200)}`));
  // HEAD misses (404) and the dropped upload are expected; anything else is worth reading.
  p.on('console', (m) => { if (m.type() === 'error' && !/status of 404|ERR_EMPTY_RESPONSE/.test(m.text())) console.log(`INFO  console: ${m.text().slice(0, 200)}`); });
  p.on('worker', (w) => { if (OFFSITE.test(w.url())) offsite.push(`worker ${w.url()}`); });
};
const settingsFor = (pk) => ({ key: `wubl:nostr:settings:${pk}`, value: JSON.stringify({ version: 1, values: { relays: [relayA.url, relayB.url], allowPrivateHints: true } }) });

const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
const newContext = async (dpr = 2) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: dpr });
  await fence(ctx);
  await ctx.addInitScript((s) => { try { if (!localStorage.getItem(s.key)) localStorage.setItem(s.key, s.value); } catch { /* sandboxed module frames have no storage */ } }, settingsFor(me.pk));
  return ctx;
};
const shot = async (page, file, opts = {}) => {
  const path = join(SHOTS, file);
  await page.waitForTimeout(250);
  await page.screenshot({ path, ...opts });
  let size = statSync(path).size, dpr = 2;
  if (size >= MAX_SHOT) { await page.screenshot({ path, scale: 'css', ...opts }); size = statSync(path).size; dpr = 1; }
  check(`screenshot ${file} < 600 KB`, size < MAX_SHOT, `${Math.round(size / 1024)} KB, DPR ${dpr}`);
};
const until = (page, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
const boot = async (page) => {
  await page.goto(`${url}?starter`);
  return until(page, () => window.__wubl?.devices.length >= 7 && !!window.__wublE2E, null, 30000);
};
const DEBUG = process.env.WUBL_DEBUG_SHOTS; // a folder for a screenshot of each failed step
let current = null;
const step = async (name, fn) => {
  try { await fn(); } catch (e) {
    check(name, false, String(e?.message ?? e).split('\n')[0].slice(0, 200));
    if (DEBUG && current) await current.screenshot({ path: join(DEBUG, `${name.replace(/\W+/g, '-')}.png`) }).catch(() => {});
  }
};

try {
  // ------------------------------------------------------------ desktop sign-in: OS keystore, no extension or passkey
  await step('sign-in dialog on desktop', async () => {
    const ctx = await newContext();
    await ctx.addInitScript(() => {
      const keys = new Map();
      window.wublKeys = { available: async () => true, save: async (p, s) => (keys.set(p, s), true), open: async (p) => keys.get(p) ?? null, remove: async (p) => keys.delete(p) };
    });
    const page = await ctx.newPage(); watch(page); current = page;
    check('desktop: the studio boots', await boot(page));
    await page.locator('[data-nostr-signin-open]').first().click();
    await page.locator('[data-nostr-signin]').waitFor();
    await page.locator('[data-nostr-adapter]').first().waitFor();
    await page.waitForTimeout(300);
    const ids = await page.locator('[data-nostr-adapter]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nostr-adapter')));
    check('desktop: passkey and extension hidden; remote, key and read-only offered', !ids.includes('passkey') && !ids.includes('extension') && ['remote', 'key', 'readonly'].every((i) => ids.includes(i)), ids.join(','));
    check('desktop: the key row says system keystore', /keystore/i.test(await page.locator('[data-nostr-adapter="key"]').innerText()));
    await shot(page, '02-sign-in-desktop.png');
    await ctx.close();
  });

  // ------------------------------------------------------------ web sign-in with a local key
  const ctx = await newContext();
  const page = await ctx.newPage(); watch(page); current = page;
  const ev = (fn, arg) => page.evaluate(fn, arg);
  check('web: the starter song boots (e2e build)', await boot(page));
  await step('sign in on web with a local key', async () => {
    await page.locator('[data-nostr-signin-open]').first().click();
    await page.locator('[data-nostr-signin]').waitFor();
    await page.locator('[data-nostr-adapter]').first().waitFor();
    await page.waitForTimeout(300);
    const ids = await page.locator('[data-nostr-adapter]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nostr-adapter')));
    check('web: extension, passkey, remote, key and read-only offered', ['extension', 'passkey', 'remote', 'key', 'readonly'].every((i) => ids.includes(i)), ids.join(','));
    await shot(page, '01-sign-in-web.png');
    await page.locator('[data-nostr-adapter="key"]').click();
    await page.locator('[data-nostr-field="key"]').fill(nsecEncode(me.sk));
    await page.locator('[data-nostr-field="password"]').fill('correct horse battery');
    await page.locator('[data-nostr-field="confirm"]').fill('correct horse battery');
    await page.locator('[data-nostr-action="save"]').click();
    await page.locator('[data-nostr-account]').waitFor({ timeout: 20000 });
    await until(page, () => document.querySelector('[data-nostr-npub]')?.getAttribute('title')?.startsWith('npub1'), null, 10000);
    const npub = await page.locator('[data-nostr-npub]').getAttribute('title');
    check('web: signed in as the throwaway key', npub?.startsWith('npub1') && (await page.locator('[data-nostr-method]').innerText()).includes('key'), `${npub?.slice(0, 16)}…`);
    check('web: profile name, write relays and servers read from the local relays',
      await until(page, () => document.querySelector('[data-nostr-account]')?.textContent?.includes('tester'), null, 10000));
    await page.locator('[data-nostr-targets-toggle]').click();
    const targets = await page.locator('[data-nostr-targets]').innerText();
    check('web: RELAYS & SERVERS lists only the local relays and servers', [relayA.url, relayB.url, blossomA.url, blossomB.url].every((u) => targets.includes(u.replace(/\/$/, ''))) && !/damus|primal|nos\.lol|satellite/.test(targets), targets.replace(/\s+/g, ' ').slice(0, 160));
    await page.locator('[data-nostr-close]').first().click();
  });

  // ------------------------------------------------------------ seed the song: a local module, a sample, a preset
  let moduleKind = null;
  await step('seed the song', async () => {
    const m = await ev((code) => window.__wublE2E.addModule({ name: 'SOFTLP', code, track: 1 }), SOFTLP);
    moduleKind = m.kind;
    check('a local module is on track 2', m.ok && /^sha256:/.test(m.kind ?? ''), m.reason ?? '');
    const s = await ev(() => window.__wublE2E.addSample({ name: 'tone.wav', seconds: 0.5, track: 4, slot: 3 }));
    check('a sample is in a clip slot', s.ok, s.reason ?? '');
    check('a user preset of the local module is kept', !!(await ev((kind) => window.__wublE2E.savePreset({ kind, name: 'DARK', params: { cutoff: 600, mix: 1 } }), moduleKind)));
    const n = await ev(() => window.__wublE2E.replan());
    const rows = await ev(() => window.__wublE2E.planRows());
    const keys = rows.map((r) => r.key), dup = keys.filter((k, i) => keys.indexOf(k) !== i);
    check('the open song plans the song, module, sample and preset as drafts', n >= 4 && ['song', 'module', 'sample', 'preset'].every((k) => rows.some((r) => r.kind === k && r.state === 'draft')), `${n} to send: ${[...new Set(rows.map((r) => r.kind))].join(',')}`);
    check('every plan row has its own key', dup.length === 0, dup.slice(0, 3).join(' '));
  });

  // ------------------------------------------------------------ DISCOVER: GLOBAL and FOLLOWS (outbox)
  await step('DISCOVER', async () => {
    await page.keyboard.press('Meta+Shift+D');
    await page.locator('[data-nostr-discover]').waitFor();
    const rowsBy = async (src) => {
      await page.locator(`[data-nostr-discover-source="${src}"]`).click();
      await until(page, () => document.querySelectorAll('[data-nostr-discover-row]').length >= 2 && !document.querySelector('[data-nostr-discover-progress]')?.textContent?.match(/reading|asking/i), null, 15000);
      await page.waitForTimeout(600);
      return page.locator('[data-nostr-discover-row]').allInnerTexts();
    };
    const global = (await rowsBy('global')).join(' | ');
    check('DISCOVER GLOBAL lists both authors\' modules from both relays', /ALICE VERB/i.test(global) && /BOB VERB/i.test(global), global.slice(0, 160));
    await shot(page, '03-discover-global.png');
    const follows = (await rowsBy('following')).join(' | ');
    check("DISCOVER FOLLOWS lists both followed authors (each author's items only on that author's relay)", /ALICE VERB/i.test(follows) && /BOB VERB/i.test(follows), follows.slice(0, 160));
    await page.locator('[data-nostr-discover-row]').filter({ hasText: /BOB VERB/i }).first().click();
    await page.waitForTimeout(400);
    check('the detail counts the author\'s own relay', Number(await page.locator('[data-nostr-discover-found]').first().getAttribute('data-nostr-discover-found')) >= 1);
    await shot(page, '04-discover-follows.png');
    await page.keyboard.press('Escape');
  });

  // ------------------------------------------------------------ FOLLOWS proof: a followed author's own relay (10002)
  await step('FOLLOWS reads outbox relays', async () => {
    await page.keyboard.press('Meta+Shift+D');
    await page.locator('[data-nostr-discover]').waitFor();
    await page.locator('[data-nostr-discover-source="following"]').click();
    const found = await until(page, () => [...document.querySelectorAll('[data-nostr-discover-row]')].some((r) => /CAROL VERB/i.test(r.textContent ?? '')), null, 20000);
    await page.waitForTimeout(800);
    const rows = (await page.locator('[data-nostr-discover-row]').allInnerTexts()).join(' | ');
    const asked = relayC.reqs.filter((f) => f.authors?.includes(carol.pk) && f.kinds?.some((k) => k === kinds.module || k === kinds.manifest));
    check("FOLLOWS: relay C (only in carol's 10002, not in settings) got an authors REQ for her items", asked.length >= 1 && ![relayA.url, relayB.url].includes(relayC.url),
      `${relayC.reqs.length} REQ filters, ${asked.length} for carol's items`);
    check("FOLLOWS: carol's module, which lives only on relay C, is listed", found && /CAROL VERB/i.test(rows), rows.slice(0, 160));
    check('FOLLOWS: dave (no 10002, works only on relay D) is not listed', !/DAVE VERB|DAVE WARM/i.test(rows), rows.slice(0, 160));
    check('FOLLOWS: relay D got no REQ and no connection', relayD.reqs.length === 0 && relayD.connections === 0, `${relayD.reqs.length} REQs, ${relayD.connections} connections`);
    await page.keyboard.press('Escape');
  });

  // ------------------------------------------------------------ state glyphs in context
  await step('state glyphs', async () => {
    const chip = page.locator('[data-nostr-to-publish]');
    check('header: TO PUBLISH chip with the draft count and a roll-up glyph', await until(page, () => Number(document.querySelector('[data-nostr-to-publish]')?.getAttribute('data-nostr-to-publish')) >= 4)
      && (await page.locator('header [data-nostr-to-publish] [data-nostr-state]').count()) > 0, await chip.innerText().catch(() => ''));
    await ev(() => { const s = window.__wubl; s.track = 1; s.deviceSlot = s.project.tracks[1].effects.findIndex((e) => e?.kind?.startsWith('sha256:')) + 1; });
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'browser' } })));
    await page.waitForTimeout(500);
    const browserGlyphs = await page.locator('[aria-label="Browser"] [data-nostr-state]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nostr-state')));
    check('Browser rows carry state glyphs (built-in and draft)', browserGlyphs.includes('draft') && browserGlyphs.includes('built-in'), [...new Set(browserGlyphs)].join(','));
    await page.locator('button', { hasText: /^CHAIN$/ }).first().click();
    await page.waitForTimeout(400);
    const chain = await page.locator('section.chain [data-nostr-state]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nostr-state')));
    check('chain cards carry state glyphs', chain.includes('draft') && chain.includes('built-in'), [...new Set(chain)].join(','));
    await shot(page, '05-glyphs-browser-chain.png');
  });
  await step('glyphs in PARAMS presets and samples', async () => {
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'params' } })));
    await page.waitForTimeout(400);
    await page.locator(`[data-preset="${moduleKind}"] button.pn`).click();
    await page.waitForTimeout(300);
    const presetGlyph = await page.locator('[role="menuitem"]').filter({ hasText: 'DARK' }).locator('[data-nostr-state]').getAttribute('data-nostr-state').catch(() => null);
    check('PARAMS: the user preset carries a draft glyph', presetGlyph === 'draft', String(presetGlyph));
    await shot(page, '06-glyphs-params-presets.png');
    await page.keyboard.press('Escape');
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'browser' } })));
    await page.waitForTimeout(300);
    const sampleRow = page.locator('[data-nostr-state]').filter({ has: page.locator('xpath=..') });
    const sampleGlyph = await page.evaluate(() => [...document.querySelectorAll('[data-nostr-state]')].find((g) => g.parentElement?.textContent?.includes('tone'))?.getAttribute('data-nostr-state') ?? null);
    check('samples: the imported sample carries a draft glyph', sampleGlyph === 'draft', String(sampleGlyph ?? (await sampleRow.count())));
  });
  await step('PROJECTS NOSTR column', async () => {
    await page.keyboard.press('Meta+o');
    const ok = await until(page, () => !!document.querySelector('[data-nostr-project]'), null, 8000);
    const st = ok ? await page.locator('[data-nostr-project]').first().innerText() : '';
    check('PROJECTS: the open song shows its state in the NOSTR column', ok, st);
    if (ok) await shot(page, '07-glyphs-projects.png');
    await page.keyboard.press('Escape');
  });

  // ------------------------------------------------------------ the publish window, DRY RUN, the batch signer
  await step('publish window', async () => {
    await page.keyboard.press('Meta+Shift+P');
    await page.locator('[data-nostr-publish-window]').waitFor();
    await until(page, () => document.querySelectorAll('[data-nostr-publish-row]').length >= 4);
    const rows = await page.locator('[data-nostr-publish-row]').count();
    const locked = await page.locator('[data-nostr-locked="true"]').count();
    check('PUBLISH lists the song and its parts as drafts, ticked', rows >= 4 && (await page.locator('[data-nostr-ticked="true"]').count()) >= 4, `${rows} rows`);
    check('parts the song names are locked while the song is ticked', locked >= 1, `${locked} locked`);
    const targets = await page.locator('[data-nostr-publish-targets]').innerText().catch(() => '');
    check('PUBLISH sends to the local relays and servers only', !/damus|primal|nos\.lol|satellite/.test(targets), targets.replace(/\s+/g, ' ').slice(0, 120));
    await shot(page, '08-publish-review.png');
    await page.locator('[data-nostr-dry-run]').click();
    await page.locator('[data-nostr-dry-events]').waitFor();
    const dry = await page.locator('[data-nostr-dry-event]').count();
    check('DRY RUN lists the unsigned events and sends nothing', dry >= 4 && relays.every((r) => !r.received.some((e) => e.pubkey === me.pk)), `${dry} events`);
    await shot(page, '09-publish-dry-run.png');
    await page.locator('[data-nostr-dry-back]').click();
  });

  // One relay asks for proof of work on every wubl item; one server drops the sample; relay A rate-limits once.
  relayB.refuse = (e) => e.pubkey === me.pk && e.kind >= 30000;
  blossomB.hang = ({ type }) => /wav|audio/.test(type);
  relayA.rateLimitOnce.add(kinds.preset);

  let jobId = null;
  await step('batch signer and progress', async () => {
    await page.locator('[data-nostr-publish]').click();
    await page.locator('[data-nostr-signer-prompt="batch"]').waitFor({ timeout: 20000 });
    const asks = await page.locator('[data-nostr-sign-row]').count();
    await page.locator('[data-nostr-sign-row="1"]').click();
    const raw = await page.locator('[data-nostr-raw-event="1"]').innerText({ timeout: 5000 }).catch(() => '');
    check('one batch prompt for the whole job, with a raw event expander', asks >= 4 && /"kind"/.test(raw), `${asks} rows`);
    await shot(page, '10-signer-batch.png');
    await page.locator('[data-nostr-sign]').click();
    await page.locator('[data-nostr-progress]').waitFor({ timeout: 20000 });
    jobId = await page.locator('[data-nostr-progress]').getAttribute('data-nostr-progress');
    const partial = await until(page, () => ['partial', 'failed', 'published'].includes(document.querySelector('[data-nostr-stage]')?.getAttribute('data-nostr-stage')), null, 60000);
    const stage = await page.locator('[data-nostr-stage]').first().getAttribute('data-nostr-stage');
    check('one relay refusing (pow) and one server dropping a file → PARTIAL', partial && stage === 'partial', String(stage));
    check('the relay saw the pow refusal, the server the dropped upload', relayB.received.some((e) => e.pubkey === me.pk) && blossomB.dropped >= 1 && blossomA.blobs.size >= 1, `B dropped ${blossomB.dropped}, A has ${blossomA.blobs.size}`);
    check('the rate-limited event was paced and accepted on retry', (relayA.rateLimited ?? 0) >= 1 && relayA.events.some((e) => e.pubkey === me.pk && e.kind === kinds.preset));
    const reasons = await page.locator('[data-nostr-progress-reasons]').innerText().catch(() => '');
    check('the matrix shows the pow reason', /pow/i.test(reasons), reasons.replace(/\s+/g, ' ').slice(0, 120));
    await shot(page, '11-progress-partial.png');
    blossomB.hang = null;
    await page.locator('[data-nostr-retry]').click();
    await until(page, () => document.querySelector('[data-nostr-stage]')?.getAttribute('data-nostr-stage') === 'partial' && ![...document.querySelectorAll('[data-nostr-tone]')].some((c) => /pending|busy|work/.test(c.getAttribute('data-nostr-tone'))), null, 30000);
    await page.waitForTimeout(1000);
    check('RETRY sends the dropped file again with the same signatures; the pow relay still refuses', blossomB.blobs.size >= 1 && (await page.locator('[data-nostr-stage]').first().getAttribute('data-nostr-stage')) === 'partial', `B has ${blossomB.blobs.size}`);
    await page.locator('[data-nostr-ignore]').click();
    check('IGNORE AND FINISH closes the progress window', await until(page, () => !document.querySelector('[data-nostr-progress]'), null, 10000));
    await page.keyboard.press('Meta+Shift+U');
    await page.locator('[data-nostr-queue]').waitFor();
    const jobStage = page.locator(`[data-nostr-job="${jobId}"] [data-nostr-job-stage], [data-nostr-job="${jobId}"][data-nostr-job-stage]`).first();
    check('IGNORE AND FINISH → PUBLISHED (queue)', await until(page, (id) => document.querySelector(`[data-nostr-job="${id}"] [data-nostr-job-stage], [data-nostr-job="${id}"][data-nostr-job-stage]`)?.getAttribute('data-nostr-job-stage') === 'published', jobId, 15000), await jobStage.getAttribute("data-nostr-job-stage").catch(() => "no row"));
    await page.locator(`[data-nostr-job="${jobId}"] [data-nostr-job-action="open"]`).click();
    await page.locator('[data-nostr-progress][data-nostr-stage="published"]').waitFor({ timeout: 5000 });
    check('the matrix keeps the ignored refusals noted', /pow/i.test(await page.locator('[data-nostr-progress]').innerText()));
    await shot(page, '12-progress-published.png');
    await page.keyboard.press('Meta+Shift+U');
    await page.locator('[data-nostr-hide]').click().catch(() => {});
    check('header: nothing left to publish', await until(page, () => !document.querySelector('[data-nostr-to-publish]') || document.querySelector('[data-nostr-to-publish]').getAttribute('data-nostr-to-publish') === '0', null, 10000));
  });

  // ------------------------------------------------------------ the published module's manifest, read back
  await step('manifest read back', async () => {
    const manifest = relayA.events.find((e) => e.pubkey === me.pk && e.kind === kinds.manifest);
    let parsed = null; try { parsed = parseEvent(manifest); } catch (e) { parsed = { error: String(e) }; }
    check('the module\'s NIP-5D manifest (35129) read back from the relay parses', !!manifest && verifyEvent(manifest) && !!parsed && !parsed.error, parsed?.error ?? '');
    const files = manifest?.tags.filter((t) => t[0] === 'x' || t[0] === 'path') ?? [];
    check('its files are on a local Blossom server', files.length > 0 && files.some((t) => blossomA.blobs.has(t[1]) || blossomA.blobs.has(t[2])), `${files.length} file tags`);
  });

  // ------------------------------------------------------------ modify a published preset → MODIFIED, 1 TO PUBLISH
  await step('modified preset', async () => {
    await ev((kind) => window.__wublE2E.savePreset({ kind, name: 'DARK', params: { cutoff: 900, mix: 0.8 } }), moduleKind);
    const n = await ev(() => window.__wublE2E.replan());
    check('a changed preset is MODIFIED and the header says 1 TO PUBLISH', n === 1 && await until(page, () => document.querySelector('[data-nostr-to-publish]')?.getAttribute('data-nostr-to-publish') === '1')
      && /^\D*1\s*TO PUBLISH$/i.test((await page.locator('[data-nostr-to-publish]').textContent()).trim()), `${n} to send`);
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'params' } })));
    await page.waitForTimeout(300);
    await page.locator(`[data-preset="${moduleKind}"] button.pn`).click();
    await page.waitForTimeout(300);
    const g = await page.locator('[role="menuitem"]').filter({ hasText: 'DARK' }).locator('[data-nostr-state]').getAttribute('data-nostr-state').catch(() => null);
    check('PARAMS: the preset glyph is MODIFIED', g === 'modified', String(g));
    await shot(page, '13-modified-preset.png');
    await page.keyboard.press('Escape');
  });

  // ------------------------------------------------------------ LATER → queue drawer and chip; the toast while playing
  await step('LATER, queue and toast', async () => {
    await page.keyboard.press('Meta+Shift+P');
    await page.locator('[data-nostr-publish-window]').waitFor();
    await until(page, () => document.querySelectorAll('[data-nostr-publish-row]').length >= 1);
    await page.locator('[data-nostr-publish]').click();
    await page.locator('[data-nostr-later]').click({ timeout: 20000 });
    check('LATER leaves the job waiting for a signature', await until(page, () => !document.querySelector('[data-nostr-signer-prompt]') && /✎/.test(document.querySelector('[data-nostr-queue-chip]')?.textContent ?? ''), null, 10000));
    await page.locator('[data-nostr-hide]').click().catch(() => {});
    const chipText = await page.locator('[data-nostr-queue-chip]').innerText().catch(() => '');
    check('the status chip shows the job waiting for a signature (✎)', /✎\s*1/.test(chipText), chipText);
    await page.keyboard.press('Meta+Shift+U');
    await page.locator('[data-nostr-queue]').waitFor();
    check('⌘⇧U opens the queue drawer with the waiting job', (await page.locator('[data-nostr-queue] [data-nostr-job-stage="needs-signature"]').count()) === 1);
    await shot(page, '14-queue-needs-signature.png');
    await ev(() => { if (!window.__wubl.playing) window.__wubl.togglePlay(); });
    check('the transport plays', await until(page, () => window.__wubl.playing === true));
    await page.locator('[data-nostr-queue] [data-nostr-job-action="sign"]').click();
    const toast = await until(page, () => !!document.querySelector('[data-nostr-sign-toast]'), null, 10000);
    const modal = await page.locator('[data-nostr-signer-prompt]').count();
    const focusInToast = await ev(() => !!document.activeElement?.closest('[data-nostr-sign-toast]'));
    check('while playing, the signer is a toast (no modal, no focus taken)', toast && modal === 0 && !focusInToast, `modal ${modal}`);
    check('the music keeps playing', await ev(() => window.__wubl.playing === true));
    await shot(page, '15-signer-toast-playing.png');
    await page.locator('[data-nostr-sign-toast-open]').click();
    await page.locator('[data-nostr-sign]').click({ timeout: 10000 });
    check('signed from the toast, the modified preset is published', await until(page, () => window.__wubl && document.querySelector('[data-nostr-to-publish]') === null || document.querySelector('[data-nostr-to-publish]')?.getAttribute('data-nostr-to-publish') === '0', null, 30000));
    await ev(() => { if (window.__wubl.playing) window.__wubl.togglePlay(); });
  });

  await ctx.close();

  // ------------------------------------------------------------ load-back: the published module in a fresh profile
  // A new browser context (empty IndexedDB and localStorage: nothing local to fall back on) signs in as someone else,
  // finds the module written in the first profile under DISCOVER GLOBAL and ADDs it. The host resolves its naddr,
  // fetches index.html from the manifest's own Blossom server, checks the hash and the module says hello.
  await step('load-back in a fresh profile', async () => {
    const listener = person('listener');
    for (const r of relays) seed(r, profile(listener));
    const fresh = await newContext();
    await fresh.addInitScript((s) => { try { if (!localStorage.getItem(s.key)) localStorage.setItem(s.key, s.value); } catch { /* sandboxed frames */ } }, settingsFor(listener.pk));
    const p2 = await fresh.newPage(); watch(p2); current = p2;
    try {
      check('load-back: the studio boots in a fresh profile', await boot(p2));
      const sha = moduleKind?.slice(7);
      await p2.locator('[data-nostr-signin-open]').first().click();
      await p2.locator('[data-nostr-adapter="key"]').click();
      await p2.locator('[data-nostr-field="key"]').fill(nsecEncode(listener.sk));
      await p2.locator('[data-nostr-field="password"]').fill('correct horse battery');
      await p2.locator('[data-nostr-field="confirm"]').fill('correct horse battery');
      await p2.locator('[data-nostr-action="save"]').click();
      await p2.locator('[data-nostr-account]').waitFor({ timeout: 20000 });
      await p2.locator('[data-nostr-close]').first().click();
      await p2.keyboard.press('Meta+Shift+D');
      await p2.locator('[data-nostr-discover]').waitFor();
      await p2.locator('[data-nostr-discover-source="global"]').click();
      const listed = await until(p2, () => [...document.querySelectorAll('[data-nostr-discover-row][data-kind="modules"]')].some((r) => /SOFTLP/i.test(r.textContent ?? '')), null, 20000);
      check('load-back: DISCOVER GLOBAL lists the published module', listed, (await p2.locator('[data-nostr-discover-row]').allInnerTexts()).join(' | ').slice(0, 160));
      const getsA = blossomA.gets.length, getsB = blossomB.gets.length;
      await p2.locator('[data-nostr-discover-row][data-kind="modules"]').filter({ hasText: /SOFTLP/i }).first().click();
      await p2.locator('[data-nostr-discover-add]').click({ timeout: 10000 });
      const settled = await until(p2, () => { const n = document.querySelector('[data-nostr-discover-note]'); return !!n && !/checking/i.test(n.textContent ?? ''); }, null, 30000);
      const note = await p2.locator('[data-nostr-discover-note]').first();
      const noteText = settled ? await note.innerText() : 'no note';
      const bad = settled ? await note.evaluate((n) => n.classList.contains('bad')) : true;
      const load = await p2.evaluate(() => ({ phase: window.__wubl.load?.phase, msg: window.__wubl.load?.msg }));
      check('load-back: ADD loads it through the host (hello received, no error note)', settled && !bad && load.phase === 'ok', `${load.phase}: ${noteText.slice(0, 120)}`);
      const placed = await p2.evaluate(() => window.__wubl.project.tracks.some((t) => [t.instrument, ...t.effects].some((d) => d?.kind?.startsWith('naddr1'))));
      check('load-back: the module sits on a track by its naddr', placed);
      const manifest = relayA.events.find((e) => e.pubkey === me.pk && e.kind === kinds.manifest);
      const servers = manifest?.tags.filter((t) => t[0] === 'server').map((t) => t[1]) ?? [];
      check('load-back: the manifest is complete NIP-5D (one x, title, description, the job\'s Blossom servers)',
        manifest?.tags.filter((t) => t[0] === 'x').length === 1 && manifest.tags.some((t) => t[0] === 'title') && !!manifest.content.trim()
          && [blossomA.url, blossomB.url].every((u) => servers.includes(u)), JSON.stringify(manifest?.tags ?? []).slice(0, 200));
      const gets = [...blossomA.gets.slice(getsA), ...blossomB.gets.slice(getsB)];
      check("load-back: index.html came from the local Blossom server named in the manifest", !!sha && gets.includes(sha), `${gets.length} GETs`);
      await shot(p2, '16-load-back-fresh-profile.png');
    } finally { await fresh.close(); }
  });
} finally {
  await browser.close();
  server.kill();
  for (const x of [relayA, relayB, relayC, relayD, blossomA, blossomB]) x.close();
}

const unknown = [...new Set(relays.flatMap((r) => r.unknown))];
if (unknown.length) console.log(`INFO  relay verbs not handled: ${unknown.join(', ')}`);
check('no request or WebSocket left this machine', offsite.length === 0, offsite.slice(0, 5).join(' '));
console.log(failures ? `\n${failures} check(s) failed` : '\nall nostr checks passed');
process.exit(failures ? 1 : 0);
