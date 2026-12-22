// Headless check of the studio's nostr GUI against a local world: two in-process NIP-01 relays (ws) and two
// in-process Blossom servers (http), nothing else. A throwaway key signs in through the dialog; the starter song
// gets a local module, a sample and a preset; DISCOVER reads two followed authors from their own relays (outbox);
// state glyphs show in the Browser, chain cards, PARAMS presets, samples, PROJECTS and the header; PUBLISH reviews,
// DRY RUN, one batch signature, then one relay refusing (pow) and one Blossom server dropping a file → PARTIAL,
// RETRY, IGNORE AND FINISH → PUBLISHED; a modified preset is MODIFIED with 1 TO PUBLISH; LATER leaves a job in the
// queue drawer (⌘⇧U) and status chip; while the transport plays the signer is a toast, not a modal.
// FOLLOWS reads a followed author's own 10002 relay that is not in settings (and never asks a relay nobody lists);
// a fresh browser profile finds the published module in DISCOVER, ADDs it and loads it from the local Blossom server.
// Also: kind 0 names and pictures (initials when one fails), the blur behind PUBLISH and its stacking over PROJECTS,
// presets unticked apart from the song, the pairing QR decoded against its link, a fake phone signer (NIP-46) that
// pairs from it and RESEND asking it again, the same against `nak bunker` (a real NIP-46 signer, when nak is on PATH)
// after a lost request and a dropped connection, DISCOVER opening a sample, a clip and a song, and uploads: the rate
// mid-file and a Blossom server that never answers ending TIMEOUT. Kind 0 pictures (https) are fulfilled by page.route.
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
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import * as nip44 from 'nostr-tools/nip44';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { publishReserved } from './fixtures/publish-licence.mjs';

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
  const r = { name, events: [], refuse: null, swallow: null, swallowed: [], rateLimitOnce: new Set(), received: [], unknown: [], reqs: [], connections: 0, hooks: [] };
  r.store = (e) => {
    const a = addressOf(e);
    if (a) { const old = r.events.find((x) => addressOf(x) === a); if (old && old.created_at > e.created_at) return; r.events = r.events.filter((x) => addressOf(x) !== a); }
    if (!r.events.some((x) => x.id === e.id)) r.events.push(e);
  };
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((res) => wss.on('listening', res));
  const subs = new Set();
  // Store (ephemeral kinds are only relayed) and push to live subscriptions; then the in-process listeners (the fake signer).
  r.publish = (e) => {
    if (!(e.kind >= 20000 && e.kind < 30000)) r.store(e);
    for (const s of subs) if (s.filters.some((f) => matches(f, e))) s.ws.send(JSON.stringify(['EVENT', s.id, e]));
  };
  wss.on('connection', (ws) => {
    r.connections++;
    ws.filters = [];
    const mine = new Map();
    ws.on('close', () => { for (const s of mine.values()) subs.delete(s); });
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(String(raw)); } catch { return; }
      const [verb, ...rest] = msg;
      if (verb === 'REQ') {
        const [id, ...filters] = rest;
        r.reqs.push(...filters);
        ws.filters.push(...filters);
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
        // Lost in transit: acknowledged, never forwarded to anyone subscribed.
        if (r.swallow?.(e)) { r.swallowed.push(e); return ws.send(JSON.stringify(['OK', e.id, true, ''])); }
        ws.send(JSON.stringify(['OK', e.id, true, '']));
        r.publish(e);
        for (const h of r.hooks) h(e);
      } else { r.unknown.push(verb); if (verb === 'COUNT') ws.send(JSON.stringify(['CLOSED', rest[0], 'unsupported: COUNT'])); }
    });
  });
  r.url = `ws://127.0.0.1:${wss.address().port}/`;
  r.close = () => { for (const c of wss.clients) c.terminate(); wss.close(); };
  /** Cut every open connection (a phone or laptop that slept: the sockets die without a close handshake). */
  r.drop = (keep = () => false) => { let n = 0; for (const c of wss.clients) if (!keep(c)) { c.terminate(); n++; } return n; };
  return r;
}

// ---------------------------------------------------------------- a local Blossom server (BUD-01/02/11)
// `silent`: take the whole upload body and never answer.
async function blossom(name, owner, { silent = false } = {}) {
  const b = { name, owners: new Set([owner]), blobs: new Map(), puts: [], refused: [], hang: null, dropped: 0, gets: [], bodyBytes: 0, open: 0 };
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
    req.on('data', (c) => { chunks.push(c); b.bodyBytes += c.length; });
    b.open++;
    req.on('close', () => { b.open--; });
    req.on('end', () => {
      const bytes = Buffer.concat(chunks), hash = createHash('sha256').update(bytes).digest('hex'), type = req.headers['content-type'] ?? '';
      b.puts.push({ sha: hash, type });
      if (silent) return;
      // A file that never makes it: the server goes quiet, then drops the connection (the client sees a network error).
      if (b.hang?.({ sha: hash, type })) { b.dropped++; setTimeout(() => req.socket.destroy(), 1000); return; }
      const auth = /^Nostr (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      let permit; try { permit = JSON.parse(Buffer.from(auth ?? '', 'base64url').toString('utf8')); } catch { return refuse(res, 401, 'no permit'); }
      const tag = (k) => permit.tags?.filter((t) => t[0] === k).map((t) => t[1]) ?? [];
      if (!verifyEvent(permit)) return refuse(res, 401, 'permit: bad signature');
      if (permit.kind !== 24242 || !tag('t').includes('upload')) return refuse(res, 401, 'permit: not an upload permit');
      if (!b.owners.has(permit.pubkey)) return refuse(res, 403, 'permit: someone else');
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

// ---------------------------------------------------------------- a fake NIP-46 signer (the phone), in-process on a relay
// Answers kind 24133 requests (NIP-44) addressed to its own key, signing with `user`'s key. `hold(req, i)` withholds the
// i-th sign_event (a phone that missed the request); every sign_event's unsigned template is kept in `signs`.
function bunker(relay, user) {
  const sk = generateSecretKey(), pk = getPublicKey(sk);
  const b = { pk, requests: [], signs: [], signed: [], hold: () => false, unknown: [] };
  const send = (client, body) => relay.publish(finalizeEvent({ kind: 24133, created_at: now(), tags: [['p', client]],
    content: nip44.encrypt(JSON.stringify(body), nip44.getConversationKey(sk, client)) }, sk));
  const userKey = (peer) => nip44.getConversationKey(user.sk, peer);
  /** Pair from a nostrconnect:// URI, as a signer app does after scanning it: the connect response carries its secret. */
  b.pair = (uri) => { const u = new URL(uri); send(u.host, { id: Math.random().toString(36).slice(2, 10), result: u.searchParams.get('secret') }); };
  relay.hooks.push((e) => {
    if (e.kind !== 24133 || !e.tags.some((t) => t[0] === 'p' && t[1] === pk)) return;
    let req; try { req = JSON.parse(nip44.decrypt(e.content, nip44.getConversationKey(sk, e.pubkey))); } catch { return; }
    b.requests.push(req.method);
    const answer = (result) => send(e.pubkey, { id: req.id, result });
    switch (req.method) {
      case 'connect': return answer('ack');
      case 'get_public_key': return answer(user.pk);
      case 'ping': return answer('pong');
      case 'switch_relays': return answer('null');
      case 'nip44_encrypt': return answer(nip44.encrypt(req.params[1], userKey(req.params[0])));
      case 'nip44_decrypt': return answer(nip44.decrypt(req.params[1], userKey(req.params[0])));
      case 'sign_event': {
        const t = JSON.parse(req.params[0]);
        b.signs.push(req.params[0]);
        if (b.hold(req, b.signs.length - 1)) return;
        const signed = finalizeEvent({ kind: t.kind, created_at: t.created_at, tags: t.tags, content: t.content }, user.sk);
        b.signed.push(signed.id);
        return answer(JSON.stringify(signed));
      }
      default: b.unknown.push(req.method); return send(e.pubkey, { id: req.id, error: `unsupported: ${req.method}` });
    }
  });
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

const profile = (p, extra = {}) => p.sign({ kind: 0, tags: [], content: JSON.stringify({ name: p.name, ...extra }) });
// Pictures: alice's loads (a PNG fulfilled by page.route, never the network); bob's answers 404, so he gets initials.
const PICS = { alice: 'https://img.wubl.test/alice.png', bob: 'https://img.wubl.test/bob.png', me: 'https://img.wubl.test/tester.png' };
const ALICE_DISPLAY = 'Alice Liddell';
const writes = (p, urls) => p.sign({ kind: 10002, tags: urls.map((u) => ['r', u, 'write']), content: '' });
const seed = (r, ...events) => { for (const e of events) r.store(e); };
const listing = (p, spec) => { const { pubkey, ...u } = item(p.pk, spec, now() - 120); return p.sign(u); };
// Directory (profiles, relay lists, follows) on both relays; each author's works only on their own relay.
for (const r of relays) {
  seed(r, profile(me, { picture: PICS.me }), profile(alice, { display_name: ALICE_DISPLAY, picture: PICS.alice }), profile(bob, { picture: PICS.bob }),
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
const settingsFor = (pk) => ({ key: `wubl:nostr:settings:${pk}`, value: JSON.stringify({ version: 1, values: { lookupRelays: [], relays: [relayA.url, relayB.url], allowPrivateHints: true } }) });

const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
// e2e-build overrides (read only when the build runs with --mode e2e): pair on local relay A instead of the public
// pairing relays, and, when given, a short Blossom stall timeout (production: 30 s).
const pictureGets = [];
const newContext = async (dpr = 2, { stallMs = 0 } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: dpr });
  await fence(ctx);
  await ctx.addInitScript((s) => { try { if (!localStorage.getItem(s.key)) localStorage.setItem(s.key, s.value); } catch { /* sandboxed module frames have no storage */ } }, settingsFor(me.pk));
  // Kind 0 pictures are https URLs: fulfilled here (alice: a PNG; anything else: 404). Registered after the fence, so it wins.
  await ctx.route('https://img.wubl.test/**', (r) => { pictureGets.push(r.request().url()); return [PICS.alice, PICS.me].includes(r.request().url())
    ? r.fulfill({ status: 200, contentType: 'image/png', body: avatarPng }) : r.fulfill({ status: 404, body: '' }); });
  await ctx.addInitScript((o) => { try { localStorage.setItem('wubl:e2e:pairing-relays', JSON.stringify(o.relays)); if (o.stallMs) localStorage.setItem('wubl:e2e:blossom-stall-ms', String(o.stallMs)); } catch { /* sandboxed frames */ } }, { relays: [relayA.url], stallMs });
  return ctx;
};
// A small PNG for avatar pictures, and edge energy (sum of neighbour differences) to tell a blurred region from a sharp one.
const avatarPng = (() => { const p = new PNG({ width: 16, height: 16 }); for (let i = 0; i < p.data.length; i += 4) p.data.set([255, 140, 0, 255], i); return PNG.sync.write(p); })();
const edges = (buf) => {
  const p = PNG.sync.read(buf); let sum = 0;
  const lum = (i) => 0.299 * p.data[i] + 0.587 * p.data[i + 1] + 0.114 * p.data[i + 2];
  for (let y = 0; y < p.height; y++) for (let x = 1; x < p.width; x++) { const i = (y * p.width + x) * 4; sum += Math.abs(lum(i) - lum(i - 4)); }
  return sum / (p.width * p.height);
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
const extra = []; // servers made inside steps, closed at the end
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
      let kept = null;
      window.wublKeystore = { available: async () => true, save: async (k) => { kept = k; return true; }, open: async () => kept, remove: async () => { kept = null; return true; }, legacy: { open: async () => null, remove: async () => true } };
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
    const sigport = await page.locator('[data-nostr-signin] [data-nostr-sigport]').getAttribute('href').catch(() => null);
    check('the sign-in footer links sigport.dev', sigport === 'https://sigport.dev', String(sigport));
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
    // The name can be here a moment before the lists: they come from the worker in separate snapshots.
    await until(page, (urls) => urls.every((u) => document.querySelector('[data-nostr-targets]')?.textContent?.includes(u)), [relayA.url, relayB.url, blossomA.url, blossomB.url].map((u) => u.replace(/\/$/, '')), 10000);
    const targets = await page.locator('[data-nostr-targets]').innerText();
    check('web: RELAYS & SERVERS lists only the local relays and servers', [relayA.url, relayB.url, blossomA.url, blossomB.url].every((u) => targets.includes(u.replace(/\/$/, ''))) && !/damus|primal|nos\.lol|satellite|nostr\.download|blssm|hzrd149/.test(targets), targets.replace(/\s+/g, ' ').slice(0, 160));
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
    // A name of its own, so a fresh profile's starter song (same template) can't pass for it when DISCOVER opens it.
    await ev(() => window.__wubl.edit((p) => ({ ...p, name: 'NIGHT BUS E2E' }), { label: 'rename' }));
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
    // Kind 0: alice's display_name and picture on her rows; bob's picture 404s, so his rows fall back to initials.
    const rowOf = (pk) => page.locator(`[data-nostr-discover-row*="${pk}"]`).first();
    const alicePic = await until(page, (pk) => [...document.querySelectorAll(`[data-nostr-discover-row*="${pk}"] [data-nostr-avatar]`)]
      .some((a) => a.getAttribute('data-nostr-avatar') === 'picture' && a.querySelector('img')?.complete && a.querySelector('img').naturalWidth > 0), alice.pk, 10000);
    check('DISCOVER rows show a kind 0 display_name and its picture (data-nostr-avatar="picture", the PNG loaded)',
      alicePic && (await rowOf(alice.pk).innerText()).includes(ALICE_DISPLAY), `${(await rowOf(alice.pk).innerText()).replace(/\s+/g, ' ').slice(0, 80)}; ${pictureGets.length} picture requests`);
    const bobInitials = await until(page, (pk) => [...document.querySelectorAll(`[data-nostr-discover-row*="${pk}"] [data-nostr-avatar]`)]
      .every((a) => a.getAttribute('data-nostr-avatar') === 'initials') && !!document.querySelector(`[data-nostr-discover-row*="${pk}"] [data-nostr-avatar]`), bob.pk, 10000);
    const bobAv = await rowOf(bob.pk).locator('[data-nostr-avatar]').innerText().catch(() => '');
    check('a picture that fails (404) falls back to initials (data-nostr-avatar="initials")', bobInitials && pictureGets.includes(PICS.bob) && /^B$/.test(bobAv.trim()), `${bobAv.trim()}`);
    await rowOf(alice.pk).click();
    await page.waitForTimeout(400);
    check('the detail byline carries the picture too', (await page.locator('[data-nostr-discover-detail] .byline [data-nostr-avatar]').getAttribute('data-nostr-avatar').catch(() => null)) === 'picture');
    await shot(page, '17-discover-avatars.png');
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

  // ------------------------------------------------------------ the header at five widths (signed in, an avatar, N TO PUBLISH)
  await step('header compaction screenshots', async () => {
    await until(page, () => !!document.querySelector('[data-nostr-account-button] img'), null, 10000);
    const files = [[1366, '24'], [1440, '25'], [1600, '26'], [1800, '27'], [1920, '28']];
    const fits = [];
    for (const [w, n] of files) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(300);
      const box = await page.evaluate(() => { const h = document.querySelector('header'); const r = h.getBoundingClientRect(); return { h: Math.ceil(r.height), over: h.scrollWidth - h.clientWidth }; });
      fits.push(`${w}: ${box.over > 0 ? 'overflows ' + box.over + 'px' : 'fits'}`);
      await shot(page, `${n}-header-${w}.png`, { clip: { x: 0, y: 0, width: w, height: box.h } });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(300);
    check('the header fits at 1366, 1440, 1600, 1800 and 1920 (signed in, avatar, TO PUBLISH)', fits.every((f) => f.endsWith('fits')), fits.join('; '));
  });

  // ------------------------------------------------------------ the publish window, DRY RUN, the batch signer
  let songName = null;
  await step('publish window', async () => {
    songName = await ev(() => window.__wubl.project.name);
    const header = { x: 0, y: 0, width: 1440, height: 32 };
    const sharp = edges(await page.screenshot({ clip: header }));
    await page.keyboard.press('Meta+Shift+P');
    await page.locator('[data-nostr-publish-window]').waitFor();
    await until(page, () => document.querySelectorAll('[data-nostr-publish-row]').length >= 4);
    // The header behind the window is blurred: the scrim has a backdrop blur, and the header's edges mostly go.
    await page.waitForTimeout(300);
    const blurred = edges(await page.screenshot({ clip: header }));
    const filter = await page.evaluate(() => { const s = document.querySelector('[data-nostr-publish-window]')?.previousElementSibling; return s ? getComputedStyle(s).backdropFilter : ''; });
    check('with PUBLISH open the header behind is blurred (scrim backdrop-filter, header edge energy drops)', /blur\(8px\)/.test(filter) && blurred < sharp * 0.5,
      `${filter}; edges ${sharp.toFixed(2)} → ${blurred.toFixed(2)}`);
    // Presets are not named by the song: a user preset row can be unticked while the song stays ticked.
    const plan = await ev(() => window.__wublE2E.planRows());
    const songKey = plan.find((r) => r.kind === 'song')?.key, presetKey = plan.find((r) => r.kind === 'preset')?.key;
    const rowAttr = (key, a) => page.locator(`[data-nostr-publish-row="${key}"]`).getAttribute(a);
    const presetLocked = await rowAttr(presetKey, 'data-nostr-locked');
    await page.locator(`[data-nostr-publish-tick="${presetKey}"]`).click();
    const afterUntick = { preset: await rowAttr(presetKey, 'data-nostr-ticked'), song: await rowAttr(songKey, 'data-nostr-ticked') };
    check('a user preset row is not locked by the song: it unticks while the song stays ticked', presetLocked === 'false' && afterUntick.preset === 'false' && afterUntick.song === 'true',
      `locked ${presetLocked}, preset ticked ${afterUntick.preset}, song ticked ${afterUntick.song}`);
    await page.locator(`[data-nostr-publish-tick="${presetKey}"]`).click();
    check('…and ticks again', (await rowAttr(presetKey, 'data-nostr-ticked')) === 'true');
    const rows = await page.locator('[data-nostr-publish-row]').count();
    const locked = await page.locator('[data-nostr-locked="true"]').count();
    check('PUBLISH lists the song and its parts as drafts, ticked', rows >= 4 && (await page.locator('[data-nostr-ticked="true"]').count()) >= 4, `${rows} rows`);
    check('parts the song names are locked while the song is ticked', locked >= 1, `${locked} locked`);
    const targets = await page.locator('[data-nostr-publish-targets]').innerText().catch(() => '');
    check('PUBLISH sends to the local relays and servers only', !/damus|primal|nos\.lol|satellite|nostr\.download|blssm|hzrd149/.test(targets), targets.replace(/\s+/g, ' ').slice(0, 120));
    await shot(page, '08-publish-review.png');
    await page.locator('[data-nostr-dry-run]').click();
    await page.locator('[data-nostr-dry-events]').waitFor();
    const dry = await page.locator('[data-nostr-dry-event]').count();
    check('DRY RUN lists the unsigned events and sends nothing', dry >= 4 && relays.every((r) => !r.received.some((e) => e.pubkey === me.pk)), `${dry} events`);
    await shot(page, '09-publish-dry-run.png');
    await page.locator('[data-nostr-dry-back]').click();
  });

  // ------------------------------------------------------------ PUBLISH / SIGN IN over the studio's other panels (z 41)
  // ⌘⇧P is a capture-phase chord that works with PROJECTS open, and ⌘O opens PROJECTS with SIGN IN open. The Nostr
  // window and its scrim must both sit above such a panel, or the panel stays sharp (and clickable) over the blur.
  await step('PUBLISH and SIGN IN above PROJECTS', async () => {
    await page.locator('[data-nostr-publish-window]').focus();
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('[data-nostr-publish-window]'), null, 5000);
    const projects = '.projects';
    await page.keyboard.press('Meta+o');
    await page.locator(projects).waitFor({ timeout: 5000 });
    await page.keyboard.press('Meta+Shift+P');
    await page.locator('[data-nostr-publish-window]').waitFor();
    await page.waitForTimeout(300);
    // x = 40: inside PROJECTS (left 24 px) but left of the PUBLISH window (1300 px wide, centred).
    const top = await page.evaluate(() => {
      const el = document.elementFromPoint(40, 450), scrim = document.querySelector('[data-nostr-publish-window]')?.previousElementSibling;
      return { scrim: el === scrim, projects: !!el?.closest('.projects'), what: el ? `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}` : 'none' };
    });
    check('with PROJECTS open, ⌘⇧P puts PUBLISH and its blur above it (PROJECTS is under the scrim)', top.scrim && !top.projects, top.what);
    await page.locator('[data-nostr-publish-window]').focus();
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('[data-nostr-publish-window]'), null, 5000);
    await page.mouse.click(8, 450); // the PROJECTS scrim closes it
    await until(page, () => !document.querySelector('.projects'), null, 5000);
    await page.locator('[data-nostr-account-button]').click();
    await page.locator('[data-nostr-signin]').waitFor();
    await page.locator('[data-nostr-signin] .hd').click();
    await page.keyboard.press('Meta+o');
    await page.locator(projects).waitFor({ timeout: 5000 });
    await page.waitForTimeout(300);
    const over = await page.evaluate(() => {
      const box = document.querySelector('[data-nostr-signin]').getBoundingClientRect();
      const el = document.elementFromPoint(box.left + box.width / 2, box.top + 20);
      return { signin: !!el?.closest('[data-nostr-signin]'), what: el ? `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}` : 'none' };
    });
    check('SIGN IN stays above PROJECTS opened over it (⌘O)', over.signin, over.what);
    await page.mouse.click(8, 450); // the top scrim: SIGN IN's
    await until(page, () => !document.querySelector('[data-nostr-signin]'), null, 5000);
    if (await page.locator(projects).count()) { await page.mouse.click(8, 450); await until(page, () => !document.querySelector('.projects'), null, 5000); }
    check('both closed again', !(await page.locator(`${projects}, [data-nostr-signin]`).count()));
    await page.keyboard.press('Meta+Shift+P');
    await page.locator('[data-nostr-publish-window]').waitFor();
    await until(page, () => document.querySelectorAll('[data-nostr-publish-row]').length >= 4);
  });

  // One relay asks for proof of work on every wubl item; one server drops the sample; relay A rate-limits once.
  relayB.refuse = (e) => e.pubkey === me.pk && e.kind >= 30000;
  blossomB.hang = ({ type }) => /wav|audio/.test(type);
  relayA.rateLimitOnce.add(kinds.preset);

  let jobId = null;
  await step('batch signer and progress', async () => {
    await publishReserved(page);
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
    await publishReserved(page);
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

  // ------------------------------------------------------------ a signer on the phone: the pairing QR, then RESEND
  // SWITCH → Signer on your phone shows a nostrconnect:// link and its QR (pairing on local relay A in the e2e build).
  // The QR is decoded from a screenshot and must be exactly the link. The fake signer pairs through that link, signing
  // as the same key; it withholds the first sign_event (a phone that missed it), RESEND must ask again for the same event.
  const phone = bunker(relayA, me);
  await step('pairing QR and RESEND', async () => {
    if (await page.locator('[data-nostr-progress]').count()) await page.locator('[data-nostr-hide]').click();
    await page.locator('[data-nostr-account-button]').click();
    const npubBefore = await page.locator('[data-nostr-npub]').getAttribute('title');
    await page.locator('[data-nostr-switch]').click();
    await page.locator('[data-nostr-adapter="remote"]').click();
    const opened = Date.now();
    await page.locator('[data-nostr-pairing-qr] svg').waitFor({ timeout: 10000 });
    check('the pairing QR shows by itself, with no button to press', !(await page.locator('[data-nostr-pairing-start]').count()), `${Date.now() - opened} ms`);
    {
      // The RELAYS toggle: switch pairing relays on and off, add one, restore the defaults. Each change makes a new code.
      const relayOf = async () => new URL((await page.locator('[data-nostr-pairing-uri]').innerText()).trim()).searchParams.get('relay');
      const bare = (u) => u.replace(/\/+$/, '');
      const nextCode = async (want) => { const t = Date.now(); while (Date.now() - t < 10000) { if (await page.locator('[data-nostr-pairing-uri]').count() && bare(await relayOf() ?? '') === bare(want)) return true; await page.waitForTimeout(100); } return false; };
      await page.locator('[data-nostr-relays-toggle]').click();
      const rows = await page.locator('[data-nostr-relay]').count();
      await page.locator(`[data-nostr-relay="${bare(relayA.url)}"] [data-nostr-relay-switch]`).click();
      const kept = await page.locator('[data-nostr-relay-error]').innerText().catch(() => '');
      check('RELAYS lists the pairing relays, and the last one cannot be switched off', rows === 1 && /at least one/.test(kept), `${rows} row(s); "${kept}"`);
      await page.locator('[data-nostr-relay-add]').fill(relayB.url);
      await page.locator('[data-nostr-relay-add]').press('Enter');
      await page.locator(`[data-nostr-relay="${bare(relayB.url)}"]`).waitFor({ timeout: 10000 });
      await page.locator(`[data-nostr-relay="${bare(relayA.url)}"] [data-nostr-relay-switch]`).click();
      const onB = await nextCode(relayB.url);
      const stored = await page.evaluate(() => localStorage.getItem('wubl:nostr:sigport:pairing-relays:v1:remote'));
      check('adding a relay and switching the default off makes a new code on the added relay, remembered', onB && !!stored && stored.includes(bare(relayB.url).replace(/^wss?:\/\//, '')), stored ?? 'not stored');
      await page.locator('[data-nostr-relays-reset]').click();
      const onA = await nextCode(relayA.url);
      check('DEFAULTS goes back to the default relays and a new code on them', onA && (await page.evaluate(() => localStorage.getItem('wubl:nostr:sigport:pairing-relays:v1:remote'))) === null);
      await page.locator('[data-nostr-relays-toggle]').click();
      await page.locator('[data-nostr-pairing-qr] svg').waitFor({ timeout: 10000 });
    }
    const uri = (await page.locator('[data-nostr-pairing-uri]').innerText()).trim();
    const png = PNG.sync.read(await page.locator('[data-nostr-pairing-qr]').screenshot());
    const code = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    check('the pairing QR decodes (jsQR, from a screenshot) to exactly the nostrconnect:// link shown', uri.startsWith('nostrconnect://') && code?.data === uri,
      code ? `${code.data.length} chars decoded` : 'no QR found');
    check('the e2e pairs on local relay A, not the public pairing relays', new URL(uri).searchParams.getAll('relay').every((r) => r === relayA.url), new URL(uri).searchParams.getAll('relay').join(' '));
    await shot(page, '18-pairing-qr.png');
    phone.pair(uri);
    const paired = await until(page, () => /remote/.test(document.querySelector('[data-nostr-method]')?.textContent ?? ''), null, 15000);
    check('the phone pairs from the link; the account now signs through it (same key)', paired && phone.requests.includes('get_public_key')
      && (await page.locator('[data-nostr-npub]').getAttribute('title')) === npubBefore, phone.requests.join(','));
    await page.locator('[data-nostr-close]').first().click();

    await ev((kind) => window.__wublE2E.savePreset({ kind, name: 'DARK', params: { cutoff: 1200, mix: 0.6 } }), moduleKind);
    check('a changed preset is 1 TO PUBLISH again', (await ev(() => window.__wublE2E.replan())) === 1);
    phone.hold = (req, i) => i === 0;
    await page.keyboard.press('Meta+Shift+P');
    await page.locator('[data-nostr-publish-window]').waitFor();
    await until(page, () => document.querySelectorAll('[data-nostr-publish-row]').length >= 1);
    await publishReserved(page);
    await page.locator('[data-nostr-signer-prompt="batch"]').waitFor({ timeout: 20000 });
    await page.locator('[data-nostr-sign]').click();
    await page.locator('[data-nostr-remote-wait]').waitFor({ timeout: 15000 });
    for (let i = 0; i < 50 && phone.signs.length < 1; i++) await sleep(200);
    check('the phone prompt waits on the first request (withheld) and offers RESEND', phone.signs.length === 1 && (await page.locator('[data-nostr-remote-resend]').count()) === 1, `${phone.signs.length} sign requests`);
    await shot(page, '19-remote-resend.png');
    await page.locator('[data-nostr-remote-resend]').click();
    for (let i = 0; i < 50 && phone.signs.length < 2; i++) await sleep(200);
    check('RESEND sends the signer a second request for the same event (same unsigned template)', phone.signs.length >= 2 && phone.signs[1] === phone.signs[0],
      `${phone.signs.length} sign requests${phone.signs.length >= 2 ? `, same: ${phone.signs[1] === phone.signs[0]}` : ''}`);
    for (let i = 0; i < 100 && !relayA.events.some((e) => phone.signed.includes(e.id)); i++) await sleep(200);
    const cleared = await until(page, () => !document.querySelector('[data-nostr-to-publish]') || document.querySelector('[data-nostr-to-publish]').getAttribute('data-nostr-to-publish') === '0', null, 60000);
    check('the answer to the resent request publishes it (nothing left to publish)', cleared
      && relayA.events.some((e) => e.kind === kinds.preset && phone.signed.includes(e.id)), `${phone.signed.length} signed by the phone; to publish ${await page.locator('[data-nostr-to-publish]').getAttribute('data-nostr-to-publish').catch(() => 'none')}; stage ${await page.locator('[data-nostr-stage]').first().getAttribute('data-nostr-stage').catch(() => '-')}; on A: ${relayA.events.filter((e) => phone.signed.includes(e.id)).length}, received ${relayA.received.filter((e) => phone.signed.includes(e.id)).map((e) => e.kind).join(',')}${phone.unknown.length ? `; unsupported: ${phone.unknown.join(',')}` : ''}`);
    await page.locator('[data-nostr-hide]').click().catch(() => {});

    // A long silence: the request is out, the phone missed it, then the network drops every socket to the pairing relay
    // (relay A cuts the studio's connections). RESEND (by hand, then by itself after the e2e build's shortened quiet
    // time) must reach the phone again and its answer must come back over a new connection and be published.
    const round = async (label, cutoff, auto) => {
      await ev(([kind, c]) => window.__wublE2E.savePreset({ kind, name: 'DARK', params: { cutoff: c, mix: 0.5 } }), [moduleKind, cutoff]);
      const planned = await ev(() => window.__wublE2E.replan());
      const base = phone.signs.length, signedBefore = phone.signed.length;
      phone.hold = (req, i) => i === base;
      if (auto) await ev((s) => localStorage.setItem('wubl:e2e:auto-resend-s', String(s)), auto);
      await page.keyboard.press('Meta+Shift+P');
      await page.locator('[data-nostr-publish-window]').waitFor();
      await until(page, () => document.querySelectorAll('[data-nostr-publish-row]').length >= 1);
      await publishReserved(page);
      await page.locator('[data-nostr-signer-prompt="batch"]').waitFor({ timeout: 20000 });
      await page.locator('[data-nostr-sign]').click();
      await page.locator('[data-nostr-remote-wait]').waitFor({ timeout: 15000 });
      for (let i = 0; i < 50 && phone.signs.length <= base; i++) await sleep(200);
      const connsBefore = relayA.connections;
      const cut = relayA.drop();
      await sleep(3000);
      const sentBefore = phone.signs.length;
      if (!auto) await page.locator('[data-nostr-remote-resend]').click();
      for (let i = 0; i < (auto ? 150 : 75) && phone.signs.length <= sentBefore; i++) await sleep(200);
      const reached = phone.signs.length > sentBefore && phone.signs.at(-1) === phone.signs[base];
      for (let i = 0; i < 100 && !relayA.events.some((e) => e.kind === kinds.preset && phone.signed.slice(signedBefore).includes(e.id)); i++) await sleep(200);
      const cleared = await until(page, () => !document.querySelector('[data-nostr-to-publish]') || document.querySelector('[data-nostr-to-publish]').getAttribute('data-nostr-to-publish') === '0', null, 30000);
      const published = relayA.events.some((e) => e.kind === kinds.preset && phone.signed.slice(signedBefore).includes(e.id));
      check(`${label}: after the relay dropped the studio's sockets, the resent sign_event reaches the phone (same event) and its signature is published`,
        planned === 1 && cut >= 1 && reached && published && cleared,
        `planned ${planned}; cut ${cut} sockets; reconnects ${relayA.connections - connsBefore}; sign requests ${base}→${phone.signs.length}; published ${published}; cleared ${cleared}`);
      if (auto) await ev(() => localStorage.removeItem('wubl:e2e:auto-resend-s'));
      await page.locator('[data-nostr-hide]').click().catch(() => {});
    };
    await round('RESEND by hand', 900, 0);
    await round('RESEND by itself (quiet time 6 s in the e2e build)', 700, 6);
  });

  // ------------------------------------------------------------ RESEND against a real NIP-46 signer: `nak bunker`
  // An independent signer implementation instead of the fake above. nak runs with a fresh key, on local relay A only
  // (passed explicitly, never its defaults), and its bunker:// code is pasted into "Signer on your phone". Relay A
  // swallows the studio's first request to it after SIGN (a lost request) and cuts the studio's sockets (not nak's);
  // RESEND, by hand and then by itself, must reach nak again, and nak's signature must be published.
  const nakFound = spawnSync('nak', ['--version'], { encoding: 'utf8' });
  if (nakFound.error) console.log('SKIP  RESEND against nak bunker: nak is not on PATH (install github.com/fiatjaf/nak to run it)');
  else await step('RESEND against nak bunker', async () => {
    const sk = generateSecretKey(), pk = getPublicKey(sk);
    const nak = spawn('nak', ['bunker', '--sec', Buffer.from(sk).toString('hex'), relayA.url], { stdio: ['ignore', 'pipe', 'pipe'] });
    const log = [];
    try {
      const bunkerUri = await new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error(`nak bunker printed no bunker:// in 15 s: ${log.join('').slice(-300)}`)), 15000);
        const read = (d) => { log.push(String(d)); const m = /bunker:\/\/\S+/.exec(log.join('')); if (m) { clearTimeout(timer); res(m[0]); } };
        nak.stdout.on('data', read); nak.stderr.on('data', read);
        nak.on('exit', (code) => rej(new Error(`nak bunker exited (${code}): ${log.join('').slice(-300)}`)));
      });
      const u = new URL(bunkerUri);
      check('nak bunker runs on local relay A only, with its fresh key', u.host === pk && u.searchParams.getAll('relay').every((r) => r.replace(/\/$/, '') === relayA.url.replace(/\/$/, '')),
        `${u.searchParams.getAll('relay').join(' ')}`);
      // nak's own account publishes to the local relays and servers, like the tester's (settings, 10002, 10063).
      await ev((s) => localStorage.setItem(s.key, s.value), settingsFor(pk));
      const nakUser = { sign: (e) => finalizeEvent({ created_at: now() - 60, ...e }, sk) };
      for (const r of relays) for (const e of [writes(nakUser, [relayA.url, relayB.url]), nakUser.sign({ kind: 10063, tags: [['server', blossomA.url], ['server', blossomB.url]], content: '' })]) seed(r, e);
      for (const b of [blossomA, blossomB]) b.owners.add(pk);
      const toNak = (e) => e.kind === 24133 && e.pubkey !== pk && e.tags.some((t) => t[0] === 'p' && t[1] === pk);
      const fromNak = (e) => e.kind === 24133 && e.pubkey === pk;
      const isNak = (ws) => ws.filters.some((f) => f['#p']?.includes(pk));

      if (await page.locator('[data-nostr-progress]').count()) await page.locator('[data-nostr-hide]').click();
      await page.locator('[data-nostr-account-button]').click();
      await page.locator('[data-nostr-switch]').click();
      await page.locator('[data-nostr-adapter="remote"]').click();
      await page.locator('[data-nostr-field="code"]').fill(bunkerUri);
      await page.locator('[data-nostr-action="connect"]').click();
      const npub = npubEncode(pk);
      const paired = await until(page, (n) => /remote/.test(document.querySelector('[data-nostr-method]')?.textContent ?? '')
        && document.querySelector('[data-nostr-npub]')?.getAttribute('title') === n, npub, 20000);
      check('the bunker:// code from nak signs the studio in as nak\'s key (remote)', paired,
        `${relayA.received.filter(toNak).length} requests to nak, ${relayA.received.filter(fromNak).length} answers`);
      await page.locator('[data-nostr-close]').first().click().catch(() => {});

      // The new key appears before its publishing ledger opens. The previous account had no drafts.
      // Wait for this account's first plan before editing the preset and counting what it will send.
      await page.locator('[data-nostr-to-publish]').waitFor({ state: 'attached', timeout: 20000 });

      const round = async (label, cutoff, auto) => {
        await ev(([kind, c]) => window.__wublE2E.savePreset({ kind, name: 'NAK', params: { cutoff: c, mix: 0.4 } }), [moduleKind, cutoff]);
        const planned = await ev(() => window.__wublE2E.replan());
        const t0 = now() - 1;
        if (auto) await ev((s) => localStorage.setItem('wubl:e2e:auto-resend-s', String(s)), auto);
        await page.keyboard.press('Meta+Shift+P');
        await page.locator('[data-nostr-publish-window]').waitFor();
        await until(page, () => document.querySelectorAll('[data-nostr-publish-row]').length >= 1);
        await publishReserved(page);
        await page.locator('[data-nostr-signer-prompt="batch"]').waitFor({ timeout: 20000 });
        const signsBase = (log.join('').match(/"method": "sign_event"/g) ?? []).length;
        const reqBase = relayA.received.filter(toNak).length, ansBase = relayA.received.filter(fromNak).length, lostBase = relayA.swallowed.length;
        relayA.swallow = (e) => toNak(e) && relayA.swallowed.length === lostBase;
        await page.locator('[data-nostr-sign]').click();
        await page.locator('[data-nostr-remote-wait]').waitFor({ timeout: 15000 });
        for (let i = 0; i < 50 && relayA.swallowed.length === lostBase; i++) await sleep(200);
        await sleep(1500);
        const lost = relayA.swallowed.length - lostBase;
        const waiting = (await page.locator('[data-nostr-remote-wait]').count()) === 1 && (await page.locator('[data-nostr-remote-resend]').count()) === 1;
        const answeredEarly = relayA.received.filter(fromNak).length - ansBase;
        check(`nak ${label}: the request is lost on the relay and the job waits on the phone prompt with RESEND`, lost === 1 && waiting && answeredEarly === 0,
          `swallowed ${lost}; nak answers meanwhile ${answeredEarly}; waiting ${waiting}`);
        const connsBefore = relayA.connections;
        const cut = relayA.drop(isNak);
        await sleep(3000);
        if (!auto) await page.locator('[data-nostr-remote-resend]').click();
        const signedByNak = () => relayA.events.filter((e) => e.pubkey === pk && e.kind === kinds.preset && e.created_at >= t0 && verifyEvent(e)
          && parseEvent(e).data.preset?.params.cutoff === cutoff);
        for (let i = 0; i < (auto ? 200 : 120) && !signedByNak().length; i++) await sleep(200);
        const cleared = await until(page, () => !document.querySelector('[data-nostr-to-publish]') || document.querySelector('[data-nostr-to-publish]').getAttribute('data-nostr-to-publish') === '0', null, 30000);
        const nakSigns = () => (log.join('').match(/"method": "sign_event"/g) ?? []).length;
        const reqs = relayA.received.filter(toNak).length - reqBase, answers = relayA.received.filter(fromNak).length - ansBase;
        const ev2 = signedByNak()[0];
        check(`nak ${label}: the resent sign_event reaches nak over a new connection, nak signs it and the preset is published under nak's pubkey`,
          planned >= 1 && cut >= 1 && relayA.connections > connsBefore && reqs >= 2 && answers >= 1 && !!ev2 && cleared,
          `planned ${planned}; cut ${cut} studio sockets (nak's kept); reconnects ${relayA.connections - connsBefore}; studio→nak 24133 ${reqs} (1 swallowed); sign_event seen by nak ${nakSigns() - signsBase}; nak→studio 24133 ${answers}; preset ${ev2 ? `${ev2.id.slice(0, 8)} by ${ev2.pubkey.slice(0, 8)}… = nak ${ev2.pubkey === pk}` : 'not on A'}; cleared ${cleared}`);
        relayA.swallow = null;
        if (auto) await ev(() => localStorage.removeItem('wubl:e2e:auto-resend-s'));
        await page.locator('[data-nostr-hide]').click().catch(() => {});
      };
      await round('RESEND by hand', 1500, 0);
      await round('RESEND by itself (quiet time 6 s)', 1700, 6);
    } finally {
      relayA.swallow = null;
      nak.kill();
      // nak's account published its own copy of the song and module: take it off the relays so load-back below finds
      // the tester's (it reads DISCOVER GLOBAL and the tester's presets for that module).
      for (const r of relays) r.events = r.events.filter((e) => e.pubkey !== pk);
    }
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
      // The author's own preset (DARK, written for the module in the first profile) links the module's listing and
      // manifest, so "Presets for it" under the module finds it and APPLY sets the module loaded here by its naddr.
      const myPreset = relayA.events.filter((e) => e.pubkey === me.pk && e.kind === kinds.preset).sort((a, b) => b.created_at - a.created_at)[0];
      const myPresetKey = myPreset && `${kinds.preset}:${me.pk}:${myPreset.tags.find((t) => t[0] === 'd')?.[1]}`;
      const presetLinks = myPreset?.tags.filter((t) => t[0] === 'a' && t[3] === 'module').map((t) => t[1]) ?? [];
      check('the published user preset links its module listing (33570) and manifest (35129) with marker module, and keeps its wubl:sha256 id',
        presetLinks.some((c) => c.startsWith(`${kinds.module}:${me.pk}:`)) && presetLinks.some((c) => c.startsWith(`${kinds.manifest}:${me.pk}:`))
          && myPreset.tags.some((t) => t[0] === 'i' && t[1] === `wubl:${moduleKind}`), JSON.stringify(myPreset?.tags.filter((t) => ['a', 'i'].includes(t[0])) ?? []).slice(0, 240));
      const forIt = p2.locator(`[data-nostr-discover-detail] [data-nostr-discover-preset-apply="${myPresetKey}"]`);
      const listedForIt = await forIt.waitFor({ timeout: 15000 }).then(() => true, () => false);
      const enabledForIt = listedForIt && await until(p2, (k) => document.querySelector(`[data-nostr-discover-detail] [data-nostr-discover-preset-apply="${k}"]`)?.disabled === false, myPresetKey, 10000);
      if (enabledForIt) await forIt.click();
      const appliedForIt = enabledForIt && await until(p2, () => / on /.test(document.querySelector('[data-nostr-discover-note]')?.textContent ?? ''), null, 10000);
      const forItNote = await p2.locator('[data-nostr-discover-note]').first().innerText().catch(() => 'no note');
      const forItBad = await p2.locator('[data-nostr-discover-note]').first().evaluate((n) => n.classList.contains('bad')).catch(() => true);
      check('load-back: "Presets for it" lists the author\'s preset and APPLY sets the module loaded by naddr ("DARK on <module>")',
        appliedForIt && !forItBad && /^DARK on /i.test(forItNote.trim()), `listed ${listedForIt}, enabled ${enabledForIt}: ${forItNote.slice(0, 120)}`);
      const manifest = relayA.events.find((e) => e.pubkey === me.pk && e.kind === kinds.manifest);
      const servers = manifest?.tags.filter((t) => t[0] === 'server').map((t) => t[1]) ?? [];
      check('load-back: the manifest is complete NIP-5D (one x, title, description, the job\'s Blossom servers)',
        manifest?.tags.filter((t) => t[0] === 'x').length === 1 && manifest.tags.some((t) => t[0] === 'title') && !!manifest.content.trim()
          && [blossomA.url, blossomB.url].every((u) => servers.includes(u)), JSON.stringify(manifest?.tags ?? []).slice(0, 200));
      const gets = [...blossomA.gets.slice(getsA), ...blossomB.gets.slice(getsB)];
      check("load-back: index.html came from the local Blossom server named in the manifest", !!sha && gets.includes(sha), `${gets.length} GETs`);
      await shot(p2, '16-load-back-fresh-profile.png');

      // DISCOVER opens what the first profile published with its song: a sample, a clip, then the song itself.
      const byMe = (group) => p2.locator(`[data-nostr-discover-row*="${me.pk}"][data-kind="${group}"]`);
      const openRow = async (row) => {
        await row.click();
        await p2.locator('[data-nostr-discover-detail] [data-nostr-discover-open]').first().click({ timeout: 10000 });
        const done = await until(p2, () => { const n = document.querySelector('[data-nostr-discover-note]'); return !!n && !/checking|fetching|verifying/i.test(n.textContent ?? ''); }, null, 30000);
        const n = p2.locator('[data-nostr-discover-note]').first();
        return { ok: done && !(await n.evaluate((x) => x.classList.contains('bad'))), text: done ? (await n.innerText()).slice(0, 120) : 'no answer' };
      };
      await p2.locator('[data-nostr-discover-kind="samples"]').click();
      await until(p2, (pk) => !!document.querySelector(`[data-nostr-discover-row*="${pk}"][data-kind="samples"]`), me.pk, 15000);
      const sampleLabel = await p2.locator('[data-nostr-discover-detail] [data-nostr-discover-open]').first().innerText().catch(() => '');
      const sampleRow = byMe('samples').filter({ hasText: /tone/i }).first();
      const sample = await openRow(sampleRow);
      check('DISCOVER: ADD TO SAMPLES fetches, checks and stores the sample', sample.ok, sample.text);
      await p2.locator('[data-nostr-discover]').focus();
      await p2.keyboard.press('Escape');
      await until(p2, () => !document.querySelector('[data-nostr-discover]'), null, 5000);
      await p2.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'browser' } })));
      const inBrowser = await until(p2, () => /tone/i.test(document.querySelector('[aria-label="Browser"]')?.textContent ?? ''), null, 8000);
      check('…and it is listed in the Browser\'s samples', inBrowser, sampleLabel);

      await p2.keyboard.press('Meta+Shift+D');
      await p2.locator('[data-nostr-discover]').waitFor();
      await p2.locator('[data-nostr-discover-source="global"]').click();
      await p2.locator('[data-nostr-discover-kind="clips"]').click();
      const clipsListed = await until(p2, (pk) => !!document.querySelector(`[data-nostr-discover-row*="${pk}"][data-kind="clips"]`), me.pk, 15000);
      if (!clipsListed) console.log(`INFO  clips listed: ${(await p2.locator('[data-nostr-discover-row]').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').slice(0, 300)}; me's clips on A: ${relayA.events.filter((e) => e.pubkey === me.pk && e.kind === kinds.clip).length}`);
      const track = await p2.evaluate(() => ({ t: window.__wubl.track, name: window.__wubl.project.tracks[window.__wubl.track].name, filled: window.__wubl.project.tracks[window.__wubl.track].slots.filter(Boolean).length, slot: window.__wubl.project.tracks[window.__wubl.track].slots.findIndex((x) => x === null) }));
      const clipRow = byMe('clips').filter({ hasNotText: /tone/i }).first();
      const clipTitle = (await clipRow.innerText()).split('\n')[0];
      await clipRow.click();
      const clipLabel = await p2.locator('[data-nostr-discover-detail] [data-nostr-discover-open]').first().innerText();
      const clip = await openRow(clipRow);
      const after = await p2.evaluate((t) => ({ filled: window.__wubl.project.tracks[t].slots.filter(Boolean).length, at: window.__wubl.project.tracks[t].slots }), track.t);
      check(`DISCOVER: ${clipLabel} fills the selected track's first empty slot`, clip.ok && new RegExp(`ADD TO ${track.name}`, 'i').test(clipLabel) && after.filled === track.filled + 1 && !!after.at[track.slot],
        `${clipTitle} → ${track.name} slot ${track.slot + 1}: ${clip.text}`);

      await p2.locator('[data-nostr-discover-kind="songs"]').click();
      await until(p2, (pk) => !!document.querySelector(`[data-nostr-discover-row*="${pk}"][data-kind="songs"]`), me.pk, 15000);
      const before = await p2.evaluate(() => ({ id: localStorage.getItem('wubl.openProject'), name: window.__wubl.project.name }));
      const songRow = byMe('songs').first();
      await songRow.click();
      const songLabel = await p2.locator('[data-nostr-discover-detail] [data-nostr-discover-open]').first().innerText();
      const song = await openRow(songRow);
      const opened = await until(p2, (n) => window.__wubl.project.name === n, songName, 15000);
      const now2 = await p2.evaluate(() => ({ id: localStorage.getItem('wubl.openProject'), name: window.__wubl.project.name }));
      check('DISCOVER: OPEN AS A NEW PROJECT opens the published song as a new project with its name', song.ok && /OPEN AS A NEW PROJECT/.test(songLabel) && opened && songName !== before.name && !!now2.id && now2.id !== before.id,
        `${before.name} → ${now2.name} (want ${songName}): ${song.text}`);
      await shot(p2, '20-discover-open-song.png');

      // A pack whose members are a module, a preset, a sample and a nested pack: each acts from the pack.
      const mine = (k) => relayA.events.filter((e) => e.pubkey === me.pk && e.kind === k).sort((a, b) => b.created_at - a.created_at)[0];
      const coord = (e) => e && `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')?.[1] ?? ''}`;
      const mod = mine(kinds.module) ?? mine(kinds.manifest), smp = mine(kinds.sample);
      // The preset member is the author's own published preset (DARK): it names the module by its local hash and links
      // the module's published coordinates, which is what lets APPLY find the module loaded here from the relay.
      const pre = mine(kinds.preset);
      const inner = me.sign(item(me.pk, { type: 'pack', subtype: 'sample-pack', d: 'e2e-inner', title: 'Inner Kit', members: [coord(smp)] }, now()));
      const outer = me.sign(item(me.pk, { type: 'pack', subtype: 'mixed', d: 'e2e-bundle', title: 'Starter Bundle', description: 'A module, a preset for it, a sample and a smaller kit.',
        members: [coord(mod), coord(pre), coord(smp), coord(inner)] }, now()));
      for (const r of relays) seed(r, inner, outer);
      if (await p2.locator('[data-nostr-discover]').count()) { await p2.locator('[data-nostr-discover]').focus(); await p2.keyboard.press('Escape'); }
      await p2.keyboard.press('Meta+Shift+D');
      await p2.locator('[data-nostr-discover]').waitFor();
      await p2.locator('[data-nostr-discover-source="global"]').click();
      await p2.locator('[data-nostr-discover-kind="packs"]').click();
      const packRow = p2.locator(`[data-nostr-discover-row="${coord(outer)}"]`);
      await packRow.waitFor({ timeout: 15000 });
      await packRow.click();
      const four = await until(p2, () => document.querySelector('[data-nostr-discover-members]')?.getAttribute('data-nostr-discover-members') === '4', null, 15000);
      const acts = await p2.locator('[data-nostr-discover-member]').evaluateAll((xs) => xs.map((x) => x.getAttribute('data-action')));
      check('DISCOVER pack: its module, preset, sample and nested pack members are listed, each with its action', four && ['module', 'preset', 'sample', 'pack'].every((a) => acts.includes(a)), acts.join(' '));
      const member = (c, act) => p2.locator(`[data-nostr-discover-member-open="${c}"][data-act="${act}"]`);
      const noteDone = async () => {
        const done = await until(p2, () => { const n = document.querySelector('[data-nostr-discover-note]'); return !!n && !/checking|fetching|verifying/i.test(n.textContent ?? ''); }, null, 30000);
        const n = p2.locator('[data-nostr-discover-note]').first();
        return { ok: done && !(await n.evaluate((x) => x.classList.contains('bad'))), text: done ? (await n.innerText()).slice(0, 120) : 'no answer' };
      };
      const devCount = () => p2.evaluate(() => window.__wubl.project.tracks.reduce((n, t) => n + [t.instrument, ...t.effects].filter(Boolean).length, 0));
      const applyBefore = await member(coord(pre), 'apply').isEnabled();
      // The opened song may carry the module by its hash (modules/<hex>.html): then its own wubl:sha256 id already matches.
      const songHasLocal = await p2.evaluate((k) => window.__wubl.project.tracks.some((t) => [t.instrument, ...t.effects].some((d) => d?.kind === k)), moduleKind);
      const devs0 = await devCount();
      await member(coord(mod), 'add').click();
      const added = await noteDone();
      const devs1 = await devCount();
      check('DISCOVER pack: ADD TO <track> on the module member loads it through LOAD (signature, hashes) and it mounts', added.ok && devs1 === devs0 + 1, `${devs0} → ${devs1} devices: ${added.text}`);
      const applyOn = await until(p2, (c) => !document.querySelector(`[data-nostr-discover-member-open="${c}"][data-act="apply"]`)?.disabled, coord(pre), 10000);
      await member(coord(pre), 'apply').click();
      const applied = await noteDone();
      check('DISCOVER pack: APPLY on the author\'s own preset member is enabled only once its module is in the song (by hash or by naddr), then sets it ("DARK on <module>")', applyBefore === songHasLocal && applyOn && applied.ok && /^DARK on /i.test(applied.text), `enabled before ADD: ${applyBefore} (song has it by hash: ${songHasLocal}); ${applied.text}`);
      await shot(p2, '23-discover-pack.png');
      await member(coord(inner), 'open').click();
      const innerShown = await until(p2, (c) => !!document.querySelector(`[data-nostr-discover-pack="${c}"]`) && document.querySelector('[data-nostr-discover-members]')?.getAttribute('data-nostr-discover-members') === '1', coord(inner), 15000);
      const innerMember = await p2.locator('[data-nostr-discover-member]').evaluateAll((xs) => xs.map((x) => x.getAttribute('data-nostr-discover-member')));
      check('DISCOVER pack: OPEN on the nested pack shows its own detail and members', innerShown && innerMember[0] === coord(smp), innerMember.join(' '));
      await p2.locator('[data-nostr-discover-pack-back]').click();
      const back = await until(p2, () => !document.querySelector('[data-nostr-discover-pack]') && document.querySelector('[data-nostr-discover-members]')?.getAttribute('data-nostr-discover-members') === '4', null, 15000);
      check('DISCOVER pack: ← BACK returns to the parent pack and its four members', back);
    } finally { await fresh.close(); }
  });

  // ------------------------------------------------------------ uploads: the rate moves mid-file; a silent server times out
  // Another account whose 10063 lists two local servers: one reads uploads at ~1.5 MB/s, one takes the body and never
  // answers. The e2e build's stall timeout is 3 s (production: 30 s), so the silent server's cells end TIMEOUT.
  await step('upload rate and stall timeout', async () => {
    const uploader = person('uploader');
    const [slowB, silentB] = await Promise.all([blossom('slow', uploader.pk), blossom('silent', uploader.pk, { silent: true })]);
    extra.push(slowB, silentB);
    for (const r of relays) seed(r, profile(uploader), writes(uploader, [relayA.url]), uploader.sign({ kind: 10063, tags: [['server', slowB.url], ['server', silentB.url]], content: '' }));
    const up = await newContext(2, { stallMs: 3000 });
    await up.addInitScript((s) => { try { if (!localStorage.getItem(s.key)) localStorage.setItem(s.key, s.value); } catch { /* sandboxed frames */ } }, settingsFor(uploader.pk));
    const p3 = await up.newPage(); watch(p3); current = p3;
    try {
      // Pace the browser's upload. Pausing Node's reads lets loopback buffers swallow the tail before XHR's stall timer.
      const cdp = await up.newCDPSession(p3);
      await cdp.send('Network.emulateNetworkConditionsByRule', {
        matchedNetworkConditions: [{ urlPattern: slowB.url + '/upload', latency: 0, uploadThroughput: 1.5e6, downloadThroughput: -1 }],
      });
      check('uploads: the studio boots', await boot(p3));
      await p3.locator('[data-nostr-signin-open]').first().click();
      await p3.locator('[data-nostr-adapter="key"]').click();
      await p3.locator('[data-nostr-field="key"]').fill(nsecEncode(uploader.sk));
      await p3.locator('[data-nostr-field="password"]').fill('correct horse battery');
      await p3.locator('[data-nostr-field="confirm"]').fill('correct horse battery');
      await p3.locator('[data-nostr-action="save"]').click();
      await p3.locator('[data-nostr-account]').waitFor({ timeout: 20000 });
      await until(p3, () => document.querySelector('[data-nostr-account]')?.textContent?.includes('uploader'), null, 10000);
      await p3.locator('[data-nostr-close]').first().click();
      const s = await p3.evaluate(() => window.__wublE2E.addSample({ name: 'long.wav', seconds: 40, track: 4, slot: 3 }));
      check('uploads: a 40 s sample is in the song', s.ok, s.reason ?? '');
      await p3.evaluate(() => window.__wublE2E.replan());
      await p3.keyboard.press('Meta+Shift+P');
      await p3.locator('[data-nostr-publish-window]').waitFor();
      await until(p3, () => document.querySelectorAll('[data-nostr-publish-row]').length >= 2);
      await publishReserved(p3);
      await p3.locator('[data-nostr-signer-prompt="batch"]').waitFor({ timeout: 20000 });
      await p3.locator('[data-nostr-sign]').click();
      await p3.locator('[data-nostr-progress]').waitFor({ timeout: 20000 });
      const upJob = await p3.locator('[data-nostr-progress]').getAttribute('data-nostr-progress');
      // While the slow server reads, the status chip shows the upload rate (the window hidden, so the chip is in view).
      await p3.locator('[data-nostr-hide]').click();
      // A reading counts when the slow server is mid-body on a PUT (started, not ended) at that moment.
      const rates = [];
      let shown = false;
      for (let i = 0; i < 150; i++) {
        const t = await p3.locator('[data-nostr-queue-chip]').innerText().catch(() => '');
        const m = /([\d.]+) MB\/s/.exec(t);
        if (m && slowB.open > 0) rates.push({ rate: Number(m[1]), mb: +(slowB.bodyBytes / 1e6).toFixed(1) });
        if (!shown && rates.some((r) => r.rate > 0) && slowB.bodyBytes > 3e6) { shown = true; await shot(p3, '22-upload-rate.png'); }
        if (shown) break;
        await sleep(200);
      }
      check('uploads: mid-file (slow server still reading) the status chip shows a non-zero MB/s rate', rates.some((r) => r.rate > 0),
        rates.slice(-4).map((r) => `${r.rate} MB/s at ${r.mb} MB`).join('; ') || 'no reading');
      await p3.keyboard.press('Meta+Shift+U');
      await p3.locator(`[data-nostr-job="${upJob}"] [data-nostr-job-action="open"]`).click({ timeout: 10000 });
      await p3.keyboard.press('Meta+Shift+U');
      const settled = await until(p3, () => ['partial', 'failed', 'published'].includes(document.querySelector('[data-nostr-stage]')?.getAttribute('data-nostr-stage'))
        && ![...document.querySelectorAll('[data-nostr-progress-cell]')].some((c) => /progress|wait/.test(c.getAttribute('data-nostr-tone'))), null, 90000);
      const tones = (server) => p3.locator('[data-nostr-progress-cell]').evaluateAll((els, host) => els
        .filter((e) => new URL(e.dataset.nostrProgressCell).host === host).map((e) => e.dataset.nostrTone).filter((t) => t !== 'none'), new URL(server.url).host);
      const cells = await tones(silentB), received = await tones(slowB);
      check('uploads: the server that never answers ends TIMEOUT (data-nostr-tone="timeout"), not uploading', settled && silentB.puts.length >= 1 && cells.length > 0 && cells.every((t) => t === 'timeout'),
        `${silentB.puts.length} PUTs held; its cells: ${cells.join(',') || 'none'}; stage ${await p3.locator('[data-nostr-stage]').first().getAttribute('data-nostr-stage').catch(() => '?')}`);
      check('uploads: the slow server got every file', slowB.blobs.size === silentB.puts.length && silentB.puts.every(({ sha }) => slowB.blobs.has(sha))
        && received.length === cells.length && received.every((t) => t === 'ok'), `${slowB.blobs.size} files; its cells: ${received.join(',') || 'none'}`);
      await shot(p3, '21-upload-timeout.png');
    } finally { await up.close(); }
  });
} finally {
  await browser.close();
  server.kill();
  for (const x of [relayA, relayB, relayC, relayD, blossomA, blossomB, ...extra]) x.close();
}

const unknown = [...new Set(relays.flatMap((r) => r.unknown))];
if (unknown.length) console.log(`INFO  relay verbs not handled: ${unknown.join(', ')}`);
check('no request or WebSocket left this machine', offsite.length === 0, offsite.slice(0, 5).join(' '));
console.log(failures ? `\n${failures} check(s) failed` : '\nall nostr checks passed');
process.exit(failures ? 1 : 0);
