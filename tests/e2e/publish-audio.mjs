// PUBLISH's FOR LISTENERS rows, end to end in a headless browser, against fake relays and a fake Blossom server
// running in this process. Nothing leaves 127.0.0.1: every other request is aborted and counted.
//
// The starter song is signed in with a throwaway key, its MIX (MP3 + WAV + an attached FLAC) and STEMS are ticked,
// the DRY RUN is read, and PUBLISH renders, encodes, uploads and sends. The relays must then hold the song (33572),
// the stems (33573), the track (36787) and its single (34139), and every file they name must be on the Blossom server
// with the hash its URL says. Screenshots go to docs/screenshots/publish-audio/.
//
//   node tests/e2e/publish-audio.mjs      (builds its own `--mode e2e` copy of the studio; WUBL_PORT overrides 4391)
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { nsecEncode } from 'nostr-tools/nip19';
import { publishReserved } from './fixtures/publish-licence.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { WebSocketServer } = createRequire(join(root, 'packages/nostr/package.json'))('ws');

const PORT = process.env.WUBL_PORT ?? '4391';
const E2E_DIST = 'node_modules/.e2e-dist-publish-audio';
const SHOTS = join(root, 'docs/screenshots/publish-audio');
const MAX_SHOT = 600 * 1024;
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ---------------------------------------------------------------- a local relay (NIP-01: REQ EVENT CLOSE, OK, EOSE)
const matches = (f, e) => (!f.ids || f.ids.includes(e.id)) && (!f.authors || f.authors.includes(e.pubkey)) && (!f.kinds || f.kinds.includes(e.kind))
  && Object.entries(f).filter(([k]) => /^#[a-zA-Z]$/.test(k)).every(([k, vals]) => e.tags.some((t) => t[0] === k.slice(1) && vals.includes(t[1])));
const addressOf = (e) => e.kind === 0 || e.kind === 3 || (e.kind >= 10000 && e.kind < 20000) ? `${e.kind}:${e.pubkey}`
  : e.kind >= 30000 && e.kind < 40000 ? `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')?.[1] ?? ''}` : null;

function onRelayMessage(r, ws, mine, raw) {
  let msg; try { msg = JSON.parse(String(raw)); } catch { return; /* not JSON: a relay ignores it */ }
  const [verb, ...rest] = msg;
  if (verb === 'REQ') {
    const [id, ...filters] = rest;
    const found = r.events.filter((e) => filters.some((f) => matches(f, e))).sort((a, b) => b.created_at - a.created_at);
    for (const e of found.slice(0, Math.min(...filters.map((f) => f.limit ?? Infinity)))) ws.send(JSON.stringify(['EVENT', id, e]));
    ws.send(JSON.stringify(['EOSE', id]));
    const s = { ws, id, filters }; mine.set(id, s); r.subs.add(s);
  } else if (verb === 'CLOSE') { r.subs.delete(mine.get(rest[0])); mine.delete(rest[0]); }
  else if (verb === 'EVENT') {
    const e = rest[0];
    if (!verifyEvent(e)) return ws.send(JSON.stringify(['OK', e.id, false, 'invalid: bad signature']));
    ws.send(JSON.stringify(['OK', e.id, true, '']));
    r.received.push(e);
    if (!(e.kind >= 20000 && e.kind < 30000)) r.store(e);
    for (const s of r.subs) if (s.filters.some((f) => matches(f, e))) s.ws.send(JSON.stringify(['EVENT', s.id, e]));
  } else if (verb === 'COUNT') ws.send(JSON.stringify(['CLOSED', rest[0], 'unsupported: COUNT']));
}

async function relay() {
  const r = { events: [], received: [], subs: new Set() };
  r.store = (e) => {
    const a = addressOf(e);
    if (a) { const old = r.events.find((x) => addressOf(x) === a); if (old && old.created_at > e.created_at) return; r.events = r.events.filter((x) => addressOf(x) !== a); }
    if (!r.events.some((x) => x.id === e.id)) r.events.push(e);
  };
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((res) => wss.on('listening', res));
  wss.on('connection', (ws) => {
    const mine = new Map();
    ws.on('close', () => { for (const s of mine.values()) r.subs.delete(s); });
    ws.on('message', (raw) => onRelayMessage(r, ws, mine, raw));
  });
  r.url = `ws://127.0.0.1:${wss.address().port}/`;
  r.close = () => { for (const c of wss.clients) c.terminate(); wss.close(); };
  return r;
}

// ---------------------------------------------------------------- a local Blossom server (BUD-01/02/11)
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-SHA-256', 'Access-Control-Expose-Headers': 'X-Reason' };

function permitProblem(req, owner, hash) {
  let permit; try { permit = JSON.parse(Buffer.from(/^Nostr (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '', 'base64url').toString('utf8')); } catch { return 'no permit'; }
  const tag = (k) => permit.tags?.filter((t) => t[0] === k).map((t) => t[1]) ?? [];
  if (!verifyEvent(permit) || permit.kind !== 24242 || !tag('t').includes('upload')) return 'permit: not a signed upload permit';
  if (permit.pubkey !== owner) return 'permit: someone else';
  if (!(Number(tag('expiration')[0]) > now())) return 'permit: expired';
  return tag('x').includes(hash) ? null : 'permit: file not in its x tags';
}

async function blossom(owner) {
  const b = { blobs: new Map(), refused: [] };
  const server = createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    if (req.method === 'HEAD' || req.method === 'GET') {
      const blob = b.blobs.get(req.url.slice(1).split(/[.?]/)[0]);
      res.writeHead(blob ? 200 : 404, { ...CORS, ...(blob ? { 'Content-Length': blob.bytes.length, 'Content-Type': blob.type } : {}) });
      return res.end(req.method === 'GET' && blob ? blob.bytes : undefined);
    }
    if (req.method !== 'PUT' || req.url !== '/upload') { res.writeHead(404, CORS); return res.end(); }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bytes = Buffer.concat(chunks), hash = sha256(bytes), type = req.headers['content-type'] ?? '';
      const problem = permitProblem(req, owner, hash);
      if (problem) { b.refused.push(problem); res.writeHead(401, { ...CORS, 'X-Reason': problem }); return res.end(); }
      b.blobs.set(hash, { bytes, type });
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ url: `${b.url}/${hash}`, sha256: hash, size: bytes.length, type, uploaded: now() }));
    });
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  b.url = `http://127.0.0.1:${server.address().port}`;
  b.close = () => { server.closeAllConnections(); server.close(); };
  return b;
}

// ---------------------------------------------------------------- the throwaway account and what the relays know of it
const sk = generateSecretKey(), pk = getPublicKey(sk);
const sign = (e) => finalizeEvent({ created_at: now() - 60, ...e, pubkey: pk }, sk);
const [relayA, relayB] = await Promise.all([relay(), relay()]);
const store = await blossom(pk);
for (const r of [relayA, relayB]) {
  r.store(sign({ kind: 0, tags: [], content: JSON.stringify({ name: 'tester' }) }));
  r.store(sign({ kind: 10002, tags: [['r', relayA.url, 'write'], ['r', relayB.url, 'write']], content: '' }));
  r.store(sign({ kind: 10063, tags: [['server', store.url]], content: '' }));
}

// A FLAC with only its STREAMINFO block (48 kHz, stereo, 16-bit, no frames): small, and a real FLAC header.
const flac = (() => {
  const info = Buffer.alloc(34);
  info.writeUInt16BE(4096, 0); info.writeUInt16BE(4096, 2);
  info.writeBigUInt64BE((48000n << 44n) | (1n << 41n) | (15n << 36n), 10);
  return Buffer.concat([Buffer.from('fLaC'), Buffer.from([0x80, 0, 0, 34]), info]);
})();

// ---------------------------------------------------------------- the e2e build, served locally
mkdirSync(SHOTS, { recursive: true });
const built = spawnSync('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'build', '--mode', 'e2e', '--outDir', E2E_DIST, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
check('the e2e build builds', built.status === 0);
const url = `http://127.0.0.1:${PORT}/`;
const taken = await fetch(url).then(() => true, () => false);
if (taken) { console.log(`FAIL  port ${PORT} is already in use: set WUBL_PORT to a free one`); process.exit(1); }
const vite = join(root, 'apps/studio/node_modules/.bin/vite');
const server = spawn(vite, ['preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort', '--bypass-lock', '--outDir', E2E_DIST], { cwd: join(root, 'apps/studio'), stdio: 'ignore' });
process.on('exit', () => server.kill());
for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch { /* the preview server is still starting */ } await sleep(150); }

const OFFSITE = /^(https?|wss?):\/\/(?!(127\.0\.0\.1|localhost)[:/])/;
const offsite = [];
const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });

async function openStudio() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route(OFFSITE, (r) => { offsite.push(r.request().url()); return r.abort(); });
  await ctx.routeWebSocket(OFFSITE, (ws) => { offsite.push(ws.url()); ws.close(); });
  const settings = { key: `wubl:nostr:settings:${pk}`, value: JSON.stringify({ version: 1, values: { lookupRelays: [], relays: [relayA.url, relayB.url], allowPrivateHints: true } }) };
  await ctx.addInitScript((s) => { try { localStorage.setItem(s.key, s.value); localStorage.setItem('wubl:e2e:pairing-relays', JSON.stringify([s.relay])); } catch { /* sandboxed module frames have no storage */ } }, { ...settings, relay: relayA.url });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`INFO  page error: ${String(e?.message ?? e).slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) console.log(`INFO  console: ${m.text().slice(0, 200)}`); });
  await page.goto(`${url}?starter`);
  const booted = await until(page, () => window.__wubl?.devices.length >= 7 && !!window.__wublE2E, 30000);
  check('the studio boots with the starter song', booted);
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter="key"]').click();
  await page.locator('[data-nostr-field="key"]').fill(nsecEncode(sk));
  await page.locator('[data-nostr-field="password"]').fill('correct horse battery');
  await page.locator('[data-nostr-field="confirm"]').fill('correct horse battery');
  await page.locator('[data-nostr-action="save"]').click();
  await page.locator('[data-nostr-account]').waitFor({ timeout: 20000 });
  await page.locator('[data-nostr-close]').first().click();
  return page;
}

const until = (page, fn, timeout = 15000, arg = null) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
const shot = async (page, file, opts = {}) => {
  const path = join(SHOTS, file);
  await page.screenshot({ path, ...opts });
  let size = statSync(path).size, dpr = 2;
  if (size >= MAX_SHOT) { await page.screenshot({ path, scale: 'css', ...opts }); size = statSync(path).size; dpr = 1; }
  check(`screenshot ${file} < 600 KB`, size < MAX_SHOT, `${Math.round(size / 1024)} KB, DPR ${dpr}`);
};
const openPublish = async (page) => {
  await page.keyboard.press('Meta+Shift+P');
  await page.locator('[data-nostr-publish-window]').waitFor();
  return until(page, () => !!document.querySelector('[data-nostr-publish-row="mix"]') && !!document.querySelector('[data-nostr-publish-row="stems"]'));
};
const title = (page, row) => page.locator(`[data-nostr-publish-row="${row}"] .name b`).innerText();

// ---------------------------------------------------------------- the steps
async function chooseAudio(page) {
  check('FOR LISTENERS shows the MIX and STEMS rows', await openPublish(page));
  check('the mix is on in MP3, the stems off', /Mix · MP3$/.test(await title(page, 'mix')) && (await page.locator('[data-publish-stems-tick]').getAttribute('aria-checked')) === 'false', await title(page, 'mix'));
  await page.locator('[data-publish-format="wav"]').click();
  check('ticking WAV adds it to the mix title', /Mix · MP3 \+ WAV$/.test(await title(page, 'mix')), await title(page, 'mix'));
  await page.locator('[data-publish-stems-tick]').click();
  const chips = await page.locator('[data-publish-stem]').count();
  const all = await title(page, 'stems');
  check('ticking STEMS shows a chip per instrument track', chips >= 2 && all === `Stems · ${chips} of ${chips} tracks`, `${chips} chips, "${all}"`);
  const first = page.locator('[data-publish-stem]').first();
  await first.click();
  const less = await title(page, 'stems');
  await first.click();
  check('a stem chip leaves its track out and back in', less === `Stems · ${chips - 1} of ${chips} tracks` && (await title(page, 'stems')) === all, less);
  await page.locator('[data-publish-mix-formats] input[type=file]').setInputFiles({ name: 'master.flac', mimeType: 'audio/flac', buffer: flac });
  const attached = await until(page, () => !!document.querySelector('[data-publish-attached="master.flac"]'), 5000);
  check('an attached FLAC shows a chip and joins the mix title', attached && /\+ FLAC$/.test(await title(page, 'mix')), await title(page, 'mix'));
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('wubl:publish-audio:')).map((k) => localStorage.getItem(k)));
  check('the choice is kept per project', kept.some((v) => /"stems":true/.test(v) && /"wav":true/.test(v)), kept.join(' ').slice(0, 120));
  await shot(page, '01-rows.png');
}

async function dryRun(page) {
  await page.locator('[data-nostr-dry-run]').click();
  await page.locator('[data-nostr-dry-events]').waitFor();
  const kinds = await page.locator('[data-nostr-dry-event] .k').allInnerTexts();
  check('DRY RUN lists MIX 36787, SINGLE 34139 and STEMS 33573', ['MIX 36787', 'SINGLE 34139', 'STEMS 33573'].every((k) => kinds.includes(k)), kinds.join(', '));
  check('DRY RUN sends nothing', [relayA, relayB].every((r) => !r.received.length));
  await page.locator('[data-nostr-dry-event]', { hasText: 'MIX 36787' }).click();
  const raw = await page.locator('[data-nostr-dry-events] pre.raw').innerText();
  check('the unrendered track names zero hashes', raw.includes('0'.repeat(64)) && /"36787"|"kind": 36787/.test(raw));
  await shot(page, '02-dry-run.png');
  await page.locator('[data-nostr-dry-back]').click();
}

async function publish(page) {
  const plan = await page.locator('[data-nostr-plan-step]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nostr-plan-step')));
  check('the plan sends the mix and stems after the song', plan.indexOf('release') > plan.indexOf('song') && plan.includes('song'), plan.join(', '));
  await page.locator('[data-publish-audio]').scrollIntoViewIfNeeded();
  await page.locator('[data-publish-stem-tracks]').scrollIntoViewIfNeeded();
  const button = page.locator('[data-nostr-publish]');
  await publishReserved(page);
  let seen = '', caught = false;
  for (let i = 0; i < 600 && !caught; i++) {
    const t = await button.innerText().catch(() => '');
    if (/RENDERING|ENCODING/.test(t)) seen = t;
    if (/RENDERING [1-9]\d?%/.test(t)) { caught = true; await shot(page, '03-rendering.png'); }
    if (await page.locator('[data-nostr-signer-prompt="batch"]').count()) break;
    await sleep(50);
  }
  check('PUBLISH renders the song first (RENDERING n%)', caught, seen || 'never seen');
  await page.locator('[data-nostr-signer-prompt="batch"]').waitFor({ timeout: 120000 });
  await page.locator('[data-nostr-sign]').click();
  await page.locator('[data-nostr-progress]').waitFor({ timeout: 20000 });
  const done = await until(page, () => ['partial', 'failed', 'published'].includes(document.querySelector('[data-nostr-stage]')?.getAttribute('data-nostr-stage')), 120000);
  const stage = await page.locator('[data-nostr-stage]').first().getAttribute('data-nostr-stage');
  check('the job ends PUBLISHED', done && stage === 'published', `${stage}; blossom refused: ${store.refused.join(', ') || 'none'}`);
}

const tagsOf = (e, k) => e?.tags.filter((t) => t[0] === k) ?? [];
const one = (e, k) => tagsOf(e, k)[0]?.[1];
const blobAt = (u) => { const m = new RegExp(`^${store.url}/([0-9a-f]{64})`).exec(u ?? ''); return m ? { hash: m[1], blob: store.blobs.get(m[1]) } : null; };

function checkEvents() {
  const mine = (k) => relayA.events.find((e) => e.pubkey === pk && e.kind === k);
  const [song, stems, track, single] = [33572, 33573, 36787, 34139].map(mine);
  check('the relays hold the song, stems, track and single', !!(song && stems && track && single), [song, stems, track, single].map((e) => (e ? e.kind : '-')).join(' '));
  if (!track) return null;
  const order = relayA.received.filter((e) => [33572, 33573, 36787, 34139].includes(e.kind)).map((e) => e.kind);
  check('they were sent song, stems, track, single', order.join(',') === '33572,33573,36787,34139', order.join(','));
  check('the single is a one-track release of the track', one(single, 'release_type') === 'single' && tagsOf(single, 'a').map((t) => t[1]).join() === `36787:${pk}:${one(track, 'd')}`,
    `${one(single, 'release_type')}; ${tagsOf(single, 'a').length} a tags`);
  checkTrackTags({ song, stems, track, single });
  checkFiles({ song, stems, track, single });
  return track;
}

/** The track's main file, its renditions and format facets, and its links to the single, song and stems. */
function checkTrackTags({ song, stems, track, single }) {
  const main = blobAt(one(track, 'url'));
  check('the track names its MP3 by url, x, m, size and format', one(track, 'm') === 'audio/mpeg' && main?.hash === one(track, 'x') && Number(one(track, 'size')) === main?.blob?.bytes.length && !!one(track, 'format'),
    `${one(track, 'm')} ${one(track, 'format')}`);
  const mp3 = main?.blob?.bytes;
  check('the MP3 starts with an MPEG frame sync', !!mp3 && mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0, mp3 ? mp3.subarray(0, 4).toString('hex') : 'missing');
  const audio = tagsOf(track, 'audio');
  check('one audio tag per rendition: MP3, WAV and the FLAC', ['audio/mpeg', 'audio/wav', 'audio/flac'].every((m) => audio.some((t) => t[2] === m)) && audio.length === 3, audio.map((t) => t[2]).join(', '));
  const formats = tagsOf(track, 'l').filter((t) => t[1]?.startsWith('format:') && t[2] === 'wubl').map((t) => t[1]);
  check('the track\'s format: facets name mp3, wav and flac', ['format:mp3', 'format:wav', 'format:flac'].every((f) => formats.includes(f)), formats.join(', '));
  check('the track is free, from wubl, with a cover', one(track, 'access_mode') === 'free' && one(track, 'client') === 'wubl' && !!blobAt(one(track, 'image'))?.blob);
  const links = tagsOf(track, 'a');
  const to = (k, e) => links.find((t) => t[1] === `${k}:${pk}:${one(e, 'd')}`);
  check('the track links the single (bare), the song and the stems as source', !!to(34139, single) && !to(34139, single)[3] && to(33572, song)?.at(-1) === 'source' && to(33573, stems)?.at(-1) === 'source', links.map((t) => t.slice(1).join(' ')).join(' | ').slice(0, 200));
}

/** Every file the events name is on the local Blossom server under its hash; the stems are WAV. */
function checkFiles({ song, stems, track, single }) {
  const fileUrls = (t) => t.slice(1).filter((v) => v.startsWith('url ')).map((v) => v.slice(4));
  const urls = [track, stems, single, song].flatMap((e) => e.tags.flatMap((t) => (['url', 'audio', 'image'].includes(t[0]) ? [t[1]] : ['imeta', 'file'].includes(t[0]) ? fileUrls(t) : [])));
  const bad = urls.filter((u) => { const b = blobAt(u); return !b?.blob || sha256(b.blob.bytes) !== b.hash; });
  check('every url, audio, image, imeta and file URL is on the local Blossom server with the hash it names', urls.length >= 5 && !bad.length, `${urls.length} URLs${bad.length ? `, bad: ${bad.join(' ').slice(0, 160)}` : ''}`);
  const stemUrls = stems.tags.filter((t) => t[0] === 'file').flatMap(fileUrls);
  check('the stems are WAV files', stemUrls.length >= 2 && stemUrls.every((u) => blobAt(u)?.blob?.bytes.subarray(0, 4).toString() === 'RIFF'), `${stemUrls.length} stems`);
}

async function afterwards(page, track) {
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('[data-nostr-progress]'), 5000);
  if (await page.locator('[data-nostr-progress]').count()) await page.locator('[data-nostr-hide]').click().catch(() => { /* already gone */ });
  if (!(await page.locator('[data-nostr-publish-window]').count())) await openPublish(page);
  const states = () => page.evaluate(() => ['mix', 'stems'].map((k) => document.querySelector(`[data-nostr-publish-row="${k}"]`)?.getAttribute('data-nostr-state')));
  check('the MIX and STEMS rows end published', await until(page, () => ['mix', 'stems'].every((k) => document.querySelector(`[data-nostr-publish-row="${k}"]`)?.getAttribute('data-nostr-state') === 'published'), 10000), (await states()).join(', '));
  await page.locator('[data-publish-stem-tracks], [data-nostr-publish-row="stems"]').last().scrollIntoViewIfNeeded();
  await shot(page, '04-published.png');
  await page.locator('[data-nostr-dry-run]').click({ timeout: 3000 }).catch(() => { /* disabled: nothing to send, checked below */ });
  const left = await page.locator('[data-nostr-dry-event] .k').allInnerTexts().catch(() => []);
  check('reopened, PUBLISH has nothing to send for the mix and stems', !left.some((k) => /36787|34139|33573/.test(k)), left.join(', ') || 'nothing');
  const cover = blobAt(one(track, 'image'));
  if (cover?.blob) writeFileSync(join(SHOTS, '05-cover.png'), cover.blob.bytes);
  check('the cover is a PNG on the Blossom server', cover?.blob?.bytes.subarray(1, 4).toString() === 'PNG' && cover.blob.type === 'image/png', cover?.blob?.type ?? 'missing');
}

try {
  const page = await openStudio();
  await chooseAudio(page);
  await dryRun(page);
  await publish(page);
  const track = checkEvents();
  if (track) await afterwards(page, track);
} catch (e) {
  check('the run finished', false, String(e?.message ?? e).split('\n')[0].slice(0, 200));
} finally {
  await browser.close();
  for (const s of [relayA, relayB, store]) s.close();
  server.kill();
}
check('nothing left 127.0.0.1', !offsite.length, offsite.slice(0, 3).join(' '));
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
