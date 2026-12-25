// Headless check of big, unlisted and resumed songs against one in-process relay and two in-process Blossom servers.
// Every request to them and to the app's own server is recorded; anything off 127.0.0.1 is aborted and fails the run.
// A 200-file song reopens with its signed credit and all other bytes intact. An upload and a download cut midway go on without
// repeating a finished part (counted per hash at the servers); an unlisted song opens signed out with its link, and no
// request holds its key, title, file names or plaintext hashes (the same search finds them for a public song); links
// with no key or a wrong key, missing and tampered parts, a hostile tree and a newer version are refused with the open
// project untouched; a song published by the last release without trees (fixtures/song-before-trees.json) still opens.
// Screenshots: docs/screenshots/nostr/3x-*.png.
//
//   node tests/e2e/hashtree.mjs                      builds its own `--mode e2e` copy
//   WUBL_DIST=<dir>                                  use a build that is there already
//   WUBL_OLD_DIST=<dir>                              also open the new songs in an older build
//   node tests/e2e/hashtree.mjs --capture <out.json> publish a small song and save it as the fixture (with an old build)
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { naddrEncode, nsecEncode } from 'nostr-tools/nip19';
import { publishReserved, RESERVED, reservedWav } from './fixtures/publish-licence.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { WebSocketServer } = createRequire(join(root, 'packages/nostr/package.json'))('ws');
const { zipSync, unzipSync, strToU8, strFromU8 } = createRequire(join(root, 'apps/studio/package.json'))('fflate');
const SHOTS = join(root, 'docs/screenshots/nostr'), FIXTURE = join(root, 'tests/e2e/fixtures/song-before-trees.json');
const capture = process.argv[2] === '--capture' ? process.argv[3] : null;
const OUT = mkdtempSync(join(tmpdir(), 'wubl-hashtree-'));
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; return ok; };
const info = (...a) => console.log('INFO ', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const wait = async (ok, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await ok()) return true; return false; };

// ---------------------------------------------------------------- servers that remember everything they are sent
const wire = []; // { who, text, body? }
const matches = (f, e) => (!f.ids || f.ids.includes(e.id)) && (!f.authors || f.authors.includes(e.pubkey)) && (!f.kinds || f.kinds.includes(e.kind))
  && Object.entries(f).filter(([k]) => /^#[a-zA-Z]$/.test(k)).every(([k, v]) => e.tags.some((t) => t[0] === k.slice(1) && v.includes(t[1])));
async function makeRelay() {
  const r = { events: [], received: [] }, wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((ok) => wss.on('listening', ok));
  r.store = (e) => { const d = (x) => `${x.kind}:${x.pubkey}:${x.tags.find((t) => t[0] === 'd')?.[1] ?? ''}`; r.events = [...r.events.filter((x) => e.kind < 10000 || d(x) !== d(e)), e]; };
  const subs = new Set();
  const keep = r.store;
  r.store = (e) => { keep(e); for (const s of subs) if (s.filters.some((f) => matches(f, e))) s.ws.send(JSON.stringify(['EVENT', s.id, e])); };
  wss.on('connection', (ws, req) => {
    ws.on('close', () => { for (const s of subs) if (s.ws === ws) subs.delete(s); });
    wire.push({ who: 'relay', text: req.url + JSON.stringify(req.headers) });
    ws.on('message', (raw) => {
      wire.push({ who: 'relay', text: String(raw) });
      const [verb, a, ...filters] = JSON.parse(String(raw));
      if (verb === 'REQ') { for (const e of r.events) if (filters.some((f) => matches(f, e))) ws.send(JSON.stringify(['EVENT', a, e])); ws.send(JSON.stringify(['EOSE', a])); subs.add({ ws, id: a, filters }); }
      if (verb === 'CLOSE') for (const s of subs) if (s.ws === ws && s.id === a) subs.delete(s);
      if (verb === 'COUNT') ws.send(JSON.stringify(['CLOSED', a, 'unsupported: COUNT']));
      if (verb === 'EVENT') { const ok = verifyEvent(a); if (ok) { r.received.push(a); r.store(a); } ws.send(JSON.stringify(['OK', a.id, ok, ok ? '' : 'invalid: signature'])); }
    });
  });
  r.url = `ws://127.0.0.1:${wss.address().port}/`;
  r.close = () => { for (const c of wss.clients) c.terminate(); wss.close(); };
  return r;
}
/** `left`: how many more uploads / downloads are answered; after that requests hang, like a lost connection. */
async function makeBlossom() {
  const b = { blobs: new Map(), puts: [], gets: [], permits: new Set(), left: { PUT: Infinity, GET: Infinity }, hung: 0 };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-SHA-256', 'Access-Control-Expose-Headers': 'X-Reason' };
  const server = createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const auth = /^Nostr (.+)$/.exec(req.headers.authorization ?? '')?.[1], permit = auth ? Buffer.from(auth, 'base64url').toString('utf8') : '';
    const note = { who: 'blossom', text: `${req.method} ${req.url} ${JSON.stringify(req.rawHeaders)} ${permit}` };
    wire.push(note);
    const id = req.url.slice(1).split(/[.?]/)[0];
    if (req.method === 'HEAD') { res.writeHead(b.blobs.has(id) ? 200 : 404, cors); return res.end(); }
    if (req.method === 'GET') {
      if (!b.blobs.has(id)) { res.writeHead(404, cors); return res.end(); }
      if (--b.left.GET < 0) { b.hung++; return; }
      const bytes = b.blobs.get(id); b.gets.push(id); res.writeHead(200, { ...cors, 'Content-Length': bytes.length }); return res.end(bytes);
    }
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bytes = Buffer.concat(chunks), hash = sha(bytes), e = permit ? JSON.parse(permit) : null; note.body = bytes;
      const x = e?.tags.filter((t) => t[0] === 'x').map((t) => t[1]) ?? [];
      if (!e || !verifyEvent(e) || e.kind !== 24242 || x.length > 100 || !x.includes(hash)) { res.writeHead(401, { ...cors, 'X-Reason': 'no permit for this file' }); return res.end(); }
      if (--b.left.PUT < 0) { b.hung++; return; }
      b.permits.add(e.id); b.puts.push(hash); b.blobs.set(hash, bytes);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ url: `${b.url}/${hash}`, sha256: hash, size: bytes.length }));
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  b.url = `http://127.0.0.1:${server.address().port}`;
  b.close = () => { server.closeAllConnections(); server.close(); };
  return b;
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png' };
async function appServer(dir) {
  const server = createServer((req, res) => {
    wire.push({ who: 'app', text: req.url + JSON.stringify(req.headers) });
    const path = normalize(decodeURIComponent(req.url.split('?')[0])), file = join(dir, path.endsWith('/') ? path + 'index.html' : path);
    if (!file.startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }); res.end(readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
}

let dist = process.env.WUBL_DIST;
if (!dist) {
  dist = join(root, 'apps/studio/node_modules/.e2e-dist-hashtree');
  const built = spawnSync('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'build', '--mode', 'e2e', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
  if (!check('the e2e build builds', built.status === 0)) process.exit(1);
}
const relay = await makeRelay(), [blossomA, blossomB] = await Promise.all([makeBlossom(), makeBlossom()]), both = [blossomA, blossomB], app = await appServer(normalize(dist));
const person = () => { const sk = generateSecretKey(); return { sk, pk: getPublicKey(sk), sign: (e) => finalizeEvent({ created_at: now() - 60, content: '', tags: [], ...e }, sk) }; };
const join2 = (p) => { relay.store(p.sign({ kind: 10002, tags: [['r', relay.url]] })); relay.store(p.sign({ kind: 10063, tags: both.map((b) => ['server', b.url]) })); return p; };

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
const OFFSITE = /^(https?|wss?):\/\/(?!(127\.0\.0\.1|localhost)[:/])/, offsite = [], pageErrors = [];
/** Every time wubl asks for an approval: the window or the toast appears. Counted in the page, kept here, so a reload loses none. */
let prompts = 0;
async function profile(who) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  await ctx.route(OFFSITE, (r) => { offsite.push(r.request().url()); return r.abort(); });
  await ctx.routeWebSocket(OFFSITE, (ws) => { offsite.push(ws.url()); ws.close(); });
  await ctx.addInitScript((s) => { try { localStorage.setItem('wubl:e2e:loopback', '1'); if (s) localStorage.setItem(s.key, s.value); } catch { /* sandboxed frames */ } },
    who ? { key: `wubl:nostr:settings:${who.pk}`, value: JSON.stringify({ version: 1, values: { lookupRelays: [], relays: [relay.url], allowPrivateHints: true } }) } : null);
  await ctx.exposeBinding('__wublPrompted', () => { prompts++; });
  await ctx.addInitScript(() => {
    if (window !== window.top) return;
    let up = false;
    new MutationObserver(() => {
      const now = !!document.querySelector('[data-nostr-signer-prompt], [data-nostr-sign-toast]');
      if (now && !up) window.__wublPrompted();
      up = now;
    }).observe(document, { childList: true, subtree: true });
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) info('console:', m.text().slice(0, 240)); });
  page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 200)));
  return { ctx, page };
}
const ready = (page) => page.waitForFunction(() => !!window.__wubl?.project && !!document.querySelector('[data-nostr-signin-open], [data-nostr-account-chip], header, .shell'), null, { timeout: 30000 });
/** The starter song, with its modules running. */
async function boot(page, at = app) { await page.goto(at.url + '?starter'); await page.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 30000 }); }
async function signIn(page, who) {
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter="key"]').click();
  await page.locator('[data-nostr-field="key"]').fill(nsecEncode(who.sk));
  for (const f of ['password', 'confirm']) await page.locator(`[data-nostr-field="${f}"]`).fill('correct horse battery');
  await page.locator('[data-nostr-action="save"]').click();
  await page.locator('[data-nostr-account]').waitFor({ timeout: 20000 });
  await page.locator('[data-nostr-close]').first().click();
  await page.locator('[data-nostr-close]').waitFor({ state: 'detached', timeout: 5000 });
}
const shot = async (page, name) => { if (capture) return; await page.waitForTimeout(200); await page.screenshot({ path: join(SHOTS, name) }); check(`screenshot ${name} < 600 KB`, statSync(join(SHOTS, name)).size < 600 * 1024); };

// ---------------------------------------------------------------- songs
function wav(frames) { // 32-bit float stereo 48 kHz, every sample different
  const pcm = new Float32Array(frames * 2), rnd = new Uint32Array(randomBytes(64).buffer.slice(0, 64)), k = 0.01 + (rnd[0] % 1000) / 5000;
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin(i * k) * 0.4 + ((i * 7919 + rnd[i & 15]) % 1000) / 1e6;
  const data = Buffer.from(pcm.buffer), h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(48000, 24); h.writeUInt32LE(384000, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return { id: sha(data), bytes: Buffer.concat([h, data]), frames };
}
/** A song file using `small` one-shots and one recording of `long` frames, on tracks without modules. */
async function songFile(page, name, small, long) {
  const base = await page.evaluate(() => JSON.parse(JSON.stringify(window.__wubl.project)));
  const samples = [...Array.from({ length: small }, () => wav(480)), ...(long ? [wav(long)] : [])];
  const clip = (s, i) => ({ id: `c${i}`, name: `${name} ${i}`, lengthTicks: 3840, notes: [], audio: { sample: `sha256:${s.id}`, start: 0, frames: s.frames, gain: 1, bpm: 120 } });
  const clips = samples.map(clip), { arrangement: _a, returns: _r, masterEffects: _m, ...rest } = base, t = base.tracks.find((x) => !x.group);
  const slots = base.scenes.length;
  const tracks = Array.from({ length: Math.ceil(clips.length / slots) }, (_, i) => { const { sends: _s, frozen: _f, output: _o, editor: _e, automation: _au, ...plain } = t; return { ...plain, id: `t${i}`, name: `T${i}`, instrument: null, effects: [], slots: Array.from({ length: slots }, (_, j) => clips[i * slots + j] ?? null) }; });
  const project = { ...rest, name, masterEffects: [], tracks };
  const path = join(OUT, `${name.replace(/\W+/g, '-')}.wubl.zip`);
  writeFileSync(path, zipSync(Object.fromEntries([['project.json', strToU8(JSON.stringify(project))], ['samples.json', strToU8(JSON.stringify(Object.fromEntries(samples.map((s, i) => [`sha256:${s.id}`, { name: `${name} sound ${i}` }]))))],
    ...samples.map((s) => [`samples/${s.id}.wav`, new Uint8Array(s.bytes)])]), { level: 0 }));
  return path;
}
const nameNow = (page) => page.evaluate(() => window.__wubl.project.name);
async function load(page, path, name) {
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles(path);
  if (!await wait(async () => (await nameNow(page)) === name, 60000)) throw new Error(`the song file did not open: ${await page.evaluate(() => window.__wubl.status)}`);
  await page.waitForTimeout(400);
}
/** The open song as files, saved through the app (⌘⇧S). */
async function saved(page) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.keyboard.press('Meta+Shift+s')]);
  const path = join(OUT, `saved-${randomBytes(4).toString('hex')}.zip`); await d.saveAs(path);
  return unzipSync(readFileSync(path));
}
const same = (a, b) => { const k = Object.keys(a).sort(); return k.join() === Object.keys(b).sort().join() && k.every((p) => sha(a[p]) === sha(b[p])); };
const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => !a[p] || !b[p] || sha(a[p]) !== sha(b[p])).slice(0, 4).join(', ') || `${Object.keys(a).length} files identical`;

/** A public song opened by another account gains the signed origin. Older songs default to all rights reserved. */
function checkPublicFiles(source, got, song, pubkey, license) {
  const project = JSON.parse(strFromU8(source['project.json']));
  const tag = (key) => song.tags.find(([name]) => name === key)?.[1];
  check('the signed song names the original author, project and licence', verifyEvent(song) && song.pubkey === pubkey && tag('d')
    && tag('title') === project.name && tag('license') === license && project.meta.license === license);
  const origin = { address: `33572:${pubkey}:${tag('d')}`, pubkey, ...(license ? { license } : {}), title: project.name };
  project.meta = { ...project.meta, license: license ?? RESERVED, origin };
  const expected = { ...source, 'project.json': strToU8(JSON.stringify(project, null, 1)) };
  if (!license) {
    for (const path of Object.keys(source)) if (path.endsWith('.wav')) expected[path] = reservedWav(source[path]);
  }
  check('the credit and licence are exact and every other byte is unchanged', same(expected, got), diff(expected, got));
}

async function openPublish(page, unlisted = false) {
  await page.keyboard.press('Meta+Shift+p');
  await page.locator('[data-nostr-publish-rows] [data-nostr-publish-row]').first().waitFor({ timeout: 60000 });
  if (unlisted) await page.locator('[data-nostr-unlisted]').first().click();
}
async function send(page) {
  // --capture runs a historical build that predates the licence prompt.
  if (capture) await page.locator('[data-nostr-publish]').click({ timeout: 30000 });
  else await publishReserved(page);
  await approve(page);
}
async function approve(page) {
  await page.locator('[data-nostr-signer-prompt="batch"]').waitFor({ timeout: 60000 });
  await page.locator('[data-nostr-sign]').click();
}
const stage = (page) => page.locator('[data-nostr-stage]').first().getAttribute('data-nostr-stage', { timeout: 500 }).catch(() => null);
const finished = (page, ms = 180000) => wait(async () => ['published', 'partial', 'failed'].includes(await stage(page)), ms);
const marks = () => ({ wire: wire.length, sent: relay.received.length, prompts, puts: both.map((b) => b.puts.length), permits: both.map((b) => b.permits.size) });
const permitsSince = (m) => new Set(wire.slice(m.wire).flatMap((w) => w.who === 'blossom' ? [...w.text.matchAll(/"id":"([0-9a-f]{64})"/g)].map((x) => x[1]) : [])).size;
/** ⌘⇧D is a toggle: press it only when DISCOVER is closed. */
async function discover(page) {
  if (!(await page.locator('[data-nostr-discover]').count())) await page.keyboard.press('Meta+Shift+d');
  await page.locator('[data-nostr-discover]').waitFor();
}
/** ⌘⇧U is a toggle too. Opens the Progress window of the first job at `at`. */
async function openJob(page, at) {
  if (!(await page.locator('[data-nostr-queue]').count())) await page.keyboard.press('Meta+Shift+u');
  await page.locator(`[data-nostr-job-stage="${at}"] [data-nostr-job-action="open"]`).first().click({ timeout: 20000 });
}
async function closeQueue(page) { if (await page.locator('[data-nostr-queue]').count()) await page.keyboard.press('Meta+Shift+u'); }
async function discoverOpen(page, title) {
  await discover(page);
  await page.locator('[data-nostr-discover-source="global"]').click();
  const row = page.locator('[data-nostr-discover-row][data-kind="songs"]').filter({ hasText: title }).first();
  await row.waitFor({ timeout: 20000 }); await row.click();
  await page.getByText('OPEN AS A NEW PROJECT').first().click();
  const ok = await wait(async () => (await nameNow(page)) === title, 90000);
  const note = ok ? '' : await page.locator('[data-nostr-discover-note]').first().innerText().catch(() => '');
  await page.keyboard.press('Escape');
  return { ok, note };
}

try {
  const me = join2(person()), a = await profile(me);
  await boot(a.page); await signIn(a.page, me);

  if (capture) {
    await load(a.page, await songFile(a.page, 'Before Trees', 3, 0), 'Before Trees');
    const files = await saved(a.page), m = marks();
    await openPublish(a.page); await send(a.page); await finished(a.page);
    check('published', (await stage(a.page)) === 'published', String(await stage(a.page)));
    const events = [...relay.events.filter((e) => e.pubkey === me.pk && (e.kind >= 30000 || e.kind === 10063))];
    info(`blobs ${new Set(blossomA.puts).size}, upload permits ${permitsSince(m)}, events ${relay.received.length - m.sent}, approval prompts ${prompts - m.prompts}`);
    writeFileSync(capture, JSON.stringify({ about: 'A song published by wubl at 94f1c0d, before hashtree.', files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, sha(b)])), events,
      blobs: [...blossomA.blobs.values()].map((b) => b.toString('base64')) }, null, 1));
  } else {
    // ------------------------------------------------------------ a public song of 200 files
    const big = 'Two Hundred', bigPath = await songFile(a.page, big, 199, 800_000);
    await load(a.page, bigPath, big);
    const bigFiles = await saved(a.page);
    const m1 = marks();
    await openPublish(a.page);
    await send(a.page); await a.page.locator('[data-nostr-files]').waitFor({ timeout: 30000 });
    check('a 200-file song publishes', await finished(a.page) && (await stage(a.page)) === 'published', String(await stage(a.page)));
    await shot(a.page, '30-big-song-files.png');
    const song = relay.received.filter((e) => e.kind === 33572).at(-1), tags = (n) => song.tags.filter((t) => t[0] === n);
    check('its event lists project.json and the tree only', tags('file').length === 1 && tags('via').some((t) => t[1] === 'hashtree'), `${Object.keys(bigFiles).length} files, ${JSON.stringify(song).length} bytes`);
    check('no file was uploaded twice to a server', both.every((b) => new Set(b.puts).size === b.puts.length));
    info(`MEASURED 200-file song: blobs ${new Set(blossomA.puts).size} per server, upload permits ${permitsSince(m1)}, events ${relay.received.length - m1.sent}, approval prompts ${prompts - m1.prompts}`);
    check('the 200-file song asks for one approval', prompts - m1.prompts === 1);
    const publicWire = wire.slice(m1.wire).map((w) => w.text).join('\n');

    const you = join2(person()), r = await profile(you);
    await boot(r.page); await signIn(r.page, you);
    const opened = await discoverOpen(r.page, big);
    check('another account opens it from DISCOVER', opened.ok, opened.note);
    if (opened.ok) checkPublicFiles(bigFiles, await saved(r.page), song, me.pk, RESERVED);

    // ------------------------------------------------------------ a small public song with a long recording
    const small = 'Long Take', smallPath = await songFile(a.page, small, 3, 700_000);
    await a.page.locator('[data-nostr-hide]').click(); await load(a.page, smallPath, small);
    const smallFiles = await saved(a.page), m2 = marks();
    await openPublish(a.page);
    check('PUBLISH says why a long file goes up twice', /go(es)? up twice/.test(await a.page.locator('[data-nostr-twice]').innerText().catch(() => '')));
    await shot(a.page, '31-publish-public-long.png');
    await send(a.page); await finished(a.page);
    const smallSong = relay.received.filter((e) => e.kind === 33572).at(-1);
    check('a small song still lists every file, and has a tree', (await stage(a.page)) === 'published' && smallSong.tags.filter((t) => t[0] === 'file').length === Object.keys(smallFiles).length && smallSong.tags.some((t) => t[1] === 'hashtree'));
    info(`MEASURED small song with a long file: blobs ${blossomA.puts.length - m2.puts[0]} per server, upload permits ${permitsSince(m2)}, events ${relay.received.length - m2.sent}, approval prompts ${prompts - m2.prompts}`);
    await a.page.locator('[data-nostr-hide]').click();

    // ------------------------------------------------------------ an unlisted song, its upload cut by a reload
    const title = 'Quiet Platform', secretPath = await songFile(a.page, title, 160, 900_000);
    await load(a.page, secretPath, title);
    const secretFiles = await saved(a.page), m3 = marks();
    await openPublish(a.page, true);
    await a.page.locator('[data-nostr-unlisted-note]').waitFor();
    check('UNLISTED says a link can’t be revoked', /can’t be revoked/.test(await a.page.locator('[data-nostr-unlisted-note]').innerText()));
    await shot(a.page, '32-publish-unlisted.png');
    // Encrypting: first it fails, then it is held long enough to look at.
    await a.page.evaluate(() => {
      const real = crypto.subtle.encrypt.bind(crypto.subtle), gate = new Promise((r) => { window.__encrypt = r; });
      let failed = false;
      crypto.subtle.encrypt = async (...args) => { if (!failed) { failed = true; throw new Error('The browser ran out of storage'); } await gate; return real(...args); };
    });
    const go = a.page.locator('[data-nostr-publish]'), puts0 = both.map((b) => b.puts.length);
    await publishReserved(a.page);
    check('a song that can’t be encrypted says why and sends nothing', await a.page.getByRole('alert').filter({ hasText: 'ran out of storage' }).waitFor({ timeout: 15000 }).then(() => true, () => false) && both.every((b, i) => b.puts.length === puts0[i]));
    await shot(a.page, '46-publish-error.png');
    for (const b of both) b.left.PUT = 70;
    await publishReserved(a.page);
    check('the button says ENCRYPTING while it encrypts', await wait(async () => (await go.innerText()).includes('ENCRYPTING'), 15000));
    check('the old error is gone on the second try', !(await a.page.getByRole('alert').filter({ hasText: 'ran out of storage' }).count()));
    await shot(a.page, '45-encrypting.png');
    await a.page.evaluate(() => window.__encrypt());
    await approve(a.page);
    check('the connection is lost partway', await wait(() => both.every((b) => b.hung > 0), 60000));
    await shot(a.page, '33-unlisted-progress.png');
    await sleep(600); // the queue saves what finished
    const before = both.map((b, i) => new Set(b.puts.slice(m3.puts[i])));
    await a.page.reload(); await ready(a.page);
    for (const b of both) { b.left.PUT = 25; b.hung = 0; }
    await wait(() => both.every((b) => b.hung > 0), 60000);
    await openJob(a.page, 'uploading');
    check('after a reload Progress says it resumed', await a.page.locator('[data-nostr-resumed]').waitFor({ timeout: 5000 }).then(() => true, () => false));
    check('files go by the names the musician gave them', await wait(async () => /Quiet Platform sound \d+\.wav/.test(await a.page.locator('[data-nostr-files]').innerText()), 15000));
    const title56 = await a.page.locator('[data-nostr-progress] .title').boundingBox(), cell = await a.page.locator('[data-nostr-progress-cell]').first().boundingBox();
    check('a cell with a percentage stays in its row', cell.y > title56.y + title56.height);
    await shot(a.page, '34-upload-resumed.png');
    const pause = a.page.locator('[data-nostr-pause]');
    await pause.click();
    check('PAUSE turns into RESUME', await wait(async () => (await pause.innerText()) === 'RESUME', 5000));
    await shot(a.page, '47-upload-paused.png');
    await pause.click();
    check('RESUME turns back into PAUSE', await wait(async () => (await pause.innerText()) === 'PAUSE', 5000));
    await sleep(600);
    await a.page.reload(); await ready(a.page);
    for (const b of both) b.left.PUT = Infinity;
    const isOut = await wait(() => relay.received.slice(m3.sent).some((e) => e.kind === 33572), 120000);
    check('the upload finishes after two reloads', isOut);
    check('no finished part was sent again', both.every((b, i) => [...before[i]].every((h) => b.puts.slice(m3.puts[i]).filter((x) => x === h).length === 1)), `${before.map((s) => s.size).join(' and ')} parts were done at the first cut`);
    const hidden = relay.received.slice(m3.sent).find((e) => e.kind === 33572);
    info(`MEASURED unlisted song of ${Object.keys(secretFiles).length} files: blobs ${blossomA.puts.length - m3.puts[0]} per server, upload permits ${permitsSince(m3)}, events ${relay.received.length - m3.sent}, approval prompts ${prompts - m3.prompts}`);
    check('the unlisted song asks for one approval, reloads included', prompts - m3.prompts === 1);
    await openJob(a.page, 'published');
    check('a finished unlisted song shows its link', /#unlisted=naddr1.*&k=02/.test(await a.page.locator('[data-nostr-link-text]').inputValue({ timeout: 10000 })));
    await shot(a.page, '43-link-ready.png');
    await a.page.locator('[data-nostr-hide]').click();
    await closeQueue(a.page); await a.page.keyboard.press('Meta+o');
    const copy = a.page.locator('[data-nostr-copy-link]').first();
    check('PROJECTS shows UNLISTED and COPY LINK', await copy.waitFor({ timeout: 15000 }).then(() => true, () => false));
    await shot(a.page, '35-projects-unlisted.png');
    await a.ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url.slice(0, -1) });
    await copy.click(); await a.page.waitForTimeout(200);
    const link = await a.page.evaluate(() => navigator.clipboard.readText()), key = /&k=(02[0-9a-f]{64})$/.exec(link)?.[1] ?? '';
    check('COPY LINK copies the whole link', link.startsWith(app.url + '#unlisted=naddr1') && !!key);

    // ------------------------------------------------------------ opening it, signed out, cut by a reload
    const o = await profile(null);
    for (const b of both) { b.left.GET = 60; b.hung = 0; b.gets = []; }
    await o.page.goto(link); await ready(o.page);
    check('the key leaves the address bar', !(await o.page.evaluate(() => location.href)).includes(key));
    await wait(() => both.some((b) => b.hung > 0), 60000); await sleep(500);
    await shot(o.page, '36-opening-link.png');
    const had = new Set(both.flatMap((b) => b.gets));
    for (const b of both) { b.left.GET = 40; b.hung = 0; }
    await o.page.goto('about:blank'); await o.page.goto(link); await ready(o.page);
    await wait(() => both.some((b) => b.hung > 0), 60000); await sleep(300);
    check('the second try says it resumed', await o.page.locator('[data-open-link-resumed]').count() === 1);
    await shot(o.page, '37-opening-resumed.png');
    for (const b of both) b.left.GET = Infinity;
    await o.page.goto('about:blank'); await o.page.goto(link); await ready(o.page);
    check('an unlisted song opens signed out with its link', await wait(async () => (await nameNow(o.page)) === title, 120000), await o.page.locator('[data-open-link]').innerText({ timeout: 500 }).catch(() => ''));
    const all = both.flatMap((b) => b.gets);
    check('no finished part was downloaded again', [...had].every((h) => all.filter((x) => x === h).length === 1), `${had.size} parts were done at the first cut`);
    const got = await saved(o.page);
    check('every file of it is byte-identical', same(secretFiles, got), diff(secretFiles, got));

    // ------------------------------------------------------------ what left the browsers
    const segment = wire.slice(m3.wire), text = segment.map((w) => w.text).join('\n'), bodies = Buffer.concat(segment.flatMap((w) => w.body ? [w.body] : []));
    const raw = (h) => Buffer.from(h, 'hex'), b64 = (h) => [raw(h).toString('base64').replace(/=+$/, ''), raw(h).toString('base64url')];
    const hashes = Object.entries(secretFiles).flatMap(([p, b]) => [sha(b), /samples\/([0-9a-f]{64})/.exec(p)?.[1]].filter(Boolean));
    const words = [['key', [key, key.slice(2), ...b64(key), ...b64(key.slice(2))]], ['title', [title, encodeURIComponent(title), title.toLowerCase().replace(' ', '-')]],
      ['file name', ['project.json', 'samples.json', 'samples/', `${title} sound`]], ['plaintext hash', hashes.flatMap((h) => [h, ...b64(h)])]];
    check('traffic was captured for relay, servers and app', ['relay', 'blossom', 'app'].every((w) => segment.some((s) => s.who === w)) && bodies.length > 5e6, `${segment.length} requests, ${(bodies.length / 1e6).toFixed(1)} MB of bodies`);
    for (const [what, list] of words) check(`no ${what} of the unlisted song in any request`, list.every((w) => !text.includes(w) && !bodies.includes(w)), `${list.length} spellings`);
    check('no raw key or raw plaintext hash either', [key.slice(2), ...hashes].every((h) => !bodies.includes(raw(h))));
    check('the same search finds a public song’s title, file name and hashes', [big, 'project.json', sha(bigFiles['project.json'])].every((w) => publicWire.includes(w)));
    await discover(r.page); await r.page.locator('[data-nostr-discover-source="global"]').click();
    await r.page.locator('[data-nostr-discover-row]').filter({ hasText: small }).first().waitFor({ timeout: 20000 });
    const rows = (await r.page.locator('[data-nostr-discover-row]').allInnerTexts()).join('\n');
    check('DISCOVER lists the public songs and not the unlisted one', rows.includes(big) && !rows.includes(title) && !/unlisted/i.test(rows));

    // ------------------------------------------------------------ links that must not open
    const { encryptObject, encodeTreeNode, fromHex } = await import(join(root, 'packages/nostr/node_modules/@hashtree/core', 'dist/index.js'));
    const hostile = async (tag, links) => {
      const e = await encryptObject(encodeTreeNode({ type: 2, links }), 'rnd-v1'), rootSha = sha(e.ciphertext), d = randomBytes(16).toString('hex');
      blossomA.blobs.set(rootSha, Buffer.from(e.ciphertext));
      relay.store(me.sign({ kind: 33572, created_at: now(), tags: [['d', d], ['via', 'hashtree', `blossom:${rootSha}.bdir`, tag, 'enc rnd-v1'], ['server', blossomA.url], ['alt', 'An unlisted song. It opens with its link.']] }));
      return `${app.url}#unlisted=${naddrEncode({ kind: 33572, pubkey: me.pk, identifier: d, relays: [relay.url] })}&k=${Buffer.from(e.key).toString('hex')}`;
    };
    const evil = { hash: fromHex('ab'.repeat(32)), size: 1, type: 0, name: '..', key: fromHex('02' + 'cd'.repeat(32)), meta: { x: 'ab'.repeat(32), m: 'audio/wav' } };
    const bad = await profile(null), badFrom = new Map(both.map((b) => [b, b.gets.length])); await boot(bad.page);
    const untouched = await bad.page.evaluate(() => JSON.stringify(window.__wubl.project));
    const refuse = async (name, l, want, file, after) => {
      await bad.page.evaluate((h) => { location.hash = h; }, l.slice(l.indexOf('#')));
      const said = await bad.page.locator('[data-open-link-problem]').innerText({ timeout: 60000 }).catch(() => 'nothing');
      check(`${name} is refused and says why`, want.test(said), said.replace(/\s+/g, ' ').slice(0, 130));
      if (file) await shot(bad.page, file);
      if (after) return after();
      await bad.page.locator('[data-open-link-close]').click();
      check(`${name}: nothing was applied`, (await bad.page.evaluate(() => JSON.stringify(window.__wubl.project))) === untouched);
    };
    await refuse('a link without its key', link.replace(/&k=.*/, ''), /has no key/, '38-link-no-key.png');
    await refuse('a link with another key', link.slice(0, -64) + 'ab'.repeat(32), /key in this link is wrong/, '39-link-wrong-key.png');
    await refuse('a newer version', await hostile('v 2', []), /needs a newer wubl/, '40-link-newer.png');
    await refuse('a tree that climbs out of its folder', await hostile('v 1', [evil]), /damaged/, '41-link-damaged.png');
    await refuse('a tree with two files of one name', await hostile('v 1', [{ ...evil, name: 'a.wav' }, { ...evil, name: 'a.wav' }]), /damaged/);
    const chunk = [...new Set(blossomA.puts.slice(m3.puts[0]))].find((h) => blossomA.blobs.get(h).length > 2 ** 21), whole = blossomA.blobs.get(chunk), bent = Buffer.from(whole); bent[1234] ^= 1;
    for (const b of both) b.blobs.set(chunk, bent);
    await refuse('a song with a tampered part', link, /1 of \d+ files can’t be found/, '42-link-missing.png', async () => {
      check('a song with a tampered part: nothing was applied', (await bad.page.evaluate(() => JSON.stringify(window.__wubl.project))) === untouched);
      for (const b of both) b.blobs.delete(chunk);
      await bad.page.locator('[data-open-link-retry]').click();
      await bad.page.locator('[data-open-link="busy"]').waitFor({ timeout: 2000 }).catch(() => {});
      check('a song with a missing part is refused too', await bad.page.locator('[data-open-link-problem]').innerText({ timeout: 60000 }).then((t) => /can’t be found/.test(t), () => false));
      for (const b of both) b.blobs.set(chunk, whole);
      const n = both.map((b) => b.gets.length), kept = new Set(both.flatMap((b) => b.gets.slice(badFrom.get(b))).filter((h) => h !== chunk));
      await bad.page.locator('[data-open-link-retry]').click();
      const came = await wait(async () => (await nameNow(bad.page)) === title, 60000), asked = both.flatMap((b, i) => b.gets.slice(n[i]));
      check('TRY AGAIN fetches only what had not arrived', came && asked.includes(chunk) && asked.every((h) => !kept.has(h)) && new Set(asked).size === asked.length, `${asked.length} parts asked for, ${kept.size} kept`);
    });
    await bad.page.getByRole('button', { name: /^FILE/ }).click();
    await bad.page.getByRole('menuitem', { name: /^Open link/ }).click();
    check('FILE › Open link… asks for a link', await bad.page.locator('[data-open-link-input]').waitFor({ timeout: 5000 }).then(() => true, () => false));
    await shot(bad.page, '44-open-link.png');
    await bad.page.locator('[data-open-link-input]').fill('hello'); await bad.page.locator('[data-open-link-go]').click();
    check('text that is not a link is refused', /not a link/i.test(await bad.page.locator('[data-open-link-problem]').innerText({ timeout: 10000 })));
    await shot(bad.page, '48-not-a-link.png');

    // ------------------------------------------------------------ songs from before trees, and older apps
    const old = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    for (const e of old.events) relay.store(e);
    relay.store(me.sign({ kind: 1, content: '' }));
    // Its author's server list is signed, so its blobs are answered at the address they were published to.
    const oldBlobs = new Map(old.blobs.map((b) => Buffer.from(b, 'base64')).map((b) => [sha(b), b]));
    const reader = await profile(you);
    const servers = old.events.find((e) => e.kind === 10063);
    for (const [, at] of servers.tags) await reader.ctx.route(`${at}/**`, (r) => {
      const b = oldBlobs.get(new URL(r.request().url()).pathname.slice(1)); return r.fulfill({ status: b ? 200 : 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: b ?? '' });
    }); await boot(reader.page); await signIn(reader.page, you);
    const was = await discoverOpen(reader.page, 'Before Trees');
    check('a song published before trees still opens', was.ok, was.note);
    if (was.ok) {
      const source = Object.fromEntries(Object.entries(old.files).map(([name, hash]) => [name, oldBlobs.get(hash)]));
      checkPublicFiles(source, await saved(reader.page), old.events.find((e) => e.kind === 33572), servers.pubkey);
    }
    if (process.env.WUBL_OLD_DIST) {
      const past = await appServer(normalize(process.env.WUBL_OLD_DIST)), p = await profile(you);
      await boot(p.page, past); await signIn(p.page, you);
      const w = await discoverOpen(p.page, small);
      check('an older app opens a new public song with a tree', w.ok, w.note);
      if (w.ok) { const f = await saved(p.page); check('an older app gets every file of it', same(smallFiles, f), diff(smallFiles, f)); }
      await discover(p.page); await p.page.locator('[data-nostr-discover-source="global"]').click(); await p.page.waitForTimeout(1500);
      const seen = (await p.page.locator('[data-nostr-discover-row]').allInnerTexts()).join('\n');
      check('an older app does not list the unlisted song', seen.includes(small) && !/unlisted/i.test(seen));
      past.close();
    }
  }
  check('nothing left this machine', offsite.length === 0, offsite.slice(0, 3).join(', '));
  check('no page errors', pageErrors.length === 0, [...new Set(pageErrors)].slice(0, 3).join(' | '));
} catch (e) {
  for (const x of new Set(pageErrors)) info('page error:', x);
  check('the run finished', false, String(e?.stack ?? e).split('\n').slice(0, 6).join(' | '));
  for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: join(process.env.WUBL_DEBUG_SHOTS ?? OUT, `crash-${i}.png`) }).catch(() => {});
} finally {
  await browser.close(); relay.close(); for (const b of both) b.close(); app.close(); rmSync(OUT, { recursive: true, force: true });
}
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
