// Headless e2e: a song that loads a module by address carries a copy of it, and plays from that copy when the
// address can't be reached. Never opens a visible window.
//
// The module is FUZZSAW (an instrument from the fixtures), published as a signed NIP-5D manifest (kind 35129) whose
// one blob is its HTML. Relays and the blob server are Playwright routes: nothing leaves the machine.
//
//   A  online: relays answer with the manifest, the blob server serves the blob. A fresh profile opens the song as
//      JSON (the address on track 1): the module resolves from the network and runs; ⌘⇧S saves a .wubl.zip that
//      carries the signed manifest and the blob (addresses.json + blobs/<hex>).
//   A2 online with the latest version already cached, an older attached version retains its signed identity.
//   B  offline: every relay WebSocket is closed and every blob fetch aborted. A fresh profile opens a .wubl.zip
//      written here (fflate): the signed attachment is verified and mounted without querying the mutable address. The
//      module says it plays the copy saved with the song, and a note on track 1 reaches the master meter.
//   B2 offline, the zip saved in A: plays from its copy the same way.
//   C  offline, a zip whose blob was changed in place: refused on open (the blob does not match its name).
//   D  offline, a zip whose manifest signature was changed (blobs intact): opens, but the module stays stopped.
//   E  offline, a zip whose manifest is validly signed by someone else: opens, but the module stays stopped.
//   F  offline, a valid signature over a description containing only a BOM: rejected before fetching any blob.
//
//   node tests/e2e/song-file-address.mjs                (expects apps/studio/dist to be built)
//   WUBL_ENGINES=chromium,firefox,webkit node tests/e2e/song-file-address.mjs
//   WUBL_SHOTS=1 node tests/e2e/song-file-address.mjs   also writes docs/song-file/open-address-offline.png
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { launchBrowser, observeStudio } from './fixtures/static-probe.mjs';
import { distribution } from './fixtures/static-distribution.mjs';
import { watchPublication } from './fixtures/static-publication.mjs';
import { starter as loadStarter } from '../../apps/desktop/test/session.mjs';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools';
import { FUZZSAW } from './fixtures/modules.mjs';
import { DEVICE_RUNTIME } from '../../apps/studio/src/generated/device-runtime.ts';
import { wrapModule } from '../../apps/studio/src/module-source.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
// fflate is the studio's dependency, not the root's.
const { strFromU8, strToU8, unzipSync, zipSync } = createRequire(join(root, 'apps/studio/package.json'))('fflate');
const shots = process.env.WUBL_SHOTS === '1';
const SHOTS = join(root, 'docs/song-file');
const OUT = join(root, 'test-results/song-file-address');
const dist = process.env.DIST || join(root, 'apps/studio/dist');
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shot = async (page, name) => { if (shots) { await mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };

// The published module: FUZZSAW's HTML as one blob, named by a signed manifest.
const html = wrapModule('FUZZSAW', FUZZSAW, DEVICE_RUNTIME);
const blob = strToU8(html);
const hex = createHash('sha256').update(blob).digest('hex');
const BLOBS = 'https://blobs.invalid';
const sign = (sk, content = 'A fuzzy saw, for the song file e2e', hash = hex, issued = Math.floor(Date.now() / 1000)) => finalizeEvent({
  kind: 35129, created_at: issued, content,
  tags: [['d', 'fuzzsaw'], ['title', 'FUZZSAW'], ['x', hash], ['server', BLOBS]],
}, sk);
const sk = generateSecretKey();
const event = sign(sk);
const address = nip19.naddrEncode({ kind: 35129, pubkey: getPublicKey(sk), identifier: 'fuzzsaw', relays: ['wss://relay.invalid'] });

/** A fresh profile (its own storage), with relays and the blob server routed before the page loads. */
async function profile(browser, host, { online }) {
  const { url } = host;
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true,
    serviceWorkers: 'block', proxy: host.proxy,
  });
  await context.addInitScript(observeStudio);
  const net = { sockets: 0, blobs: 0, verifiers: 0, localWasm: 0 };
  context.on('response', response => {
    const asset = new URL(response.url());
    if (asset.origin === new URL(url).origin && /\/verification_bg-[^/]+\.wasm$/.test(asset.pathname) && response.ok()) net.localWasm++;
  });
  await context.routeWebSocket(/^wss?:/, (ws) => {
    net.sockets++;
    if (!online) { ws.close(); return; } // refused: the relay is unreachable
    ws.onMessage((raw) => {
      const [type, sub] = JSON.parse(String(raw));
      if (type !== 'REQ') return;
      ws.send(JSON.stringify(['EVENT', sub, event]));
      ws.send(JSON.stringify(['EOSE', sub]));
    });
  });
  await context.route(`${BLOBS}/${hex}`, (r) => {
    net.blobs++;
    if (!online) return r.abort();
    return r.fulfill({ status: 200, body: Buffer.from(blob), headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' } });
  });
  const page = await context.newPage();
  const verification = await watchPublication(page, host, net);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.keyboard.press('Shift');
  try {
    await page.waitForFunction(() => window.__wubl?.devices.length > 0 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  } catch (cause) {
    const status = await page.evaluate(() => ({
      audio: window.__wubl?.audioError, status: window.__wubl?.status,
      devices: window.__wubl?.devices.map(d => [d.status, d.error]),
    }));
    throw new Error(JSON.stringify({ errors, status }), { cause });
  }
  // Every flash, so a short one isn't missed.
  await page.evaluate(() => { const s = window.__wubl; const f = s.flash.bind(s); s.flashes = []; s.flash = (t) => { s.flashes.push(t); f(t); }; });
  return { context, page, errors, net, verification };
}

const openFile = (page, path) => page.locator('input[type=file][accept*=".zip"]').setInputFiles(path);
const deviceOf = (page) => page.evaluate((a) => { const d = window.__wubl.devices.find((d) => d.kind === a); return d && { status: d.status, error: d.error, note: d.note, name: d.hello?.name }; }, address);
const waitStatus = (page, status, timeout = 30000) => page.waitForFunction(([a, st]) => window.__wubl.devices.some((d) => d.kind === a && d.status === st), [address, status], { timeout });

/** A note on track 1 reaches the master meter: the loudest master peak while it sounds. */
const notePeak = (page) => page.evaluate(async () => {
  const s = window.__wubl;
  s.pick(0);
  let max = 0;
  s.noteOn(48, 0.9);
  for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 20)); max = Math.max(max, ...s.meters.master); }
  s.noteOff(48);
  return max;
});

/** A song file as the studio writes one, from parts given here (some of them broken on purpose). */
function songZip(project, ev, blobs) {
  return zipSync({
    'project.json': strToU8(JSON.stringify(project, null, 1)),
    'addresses.json': strToU8(JSON.stringify({ [address]: { title: 'FUZZSAW', event: ev, blobs: Object.keys(blobs) } }, null, 1)),
    ...Object.fromEntries(Object.entries(blobs).map(([h, b]) => [`blobs/${h}`, b])),
  });
}

async function earlierPublication({ page, net, verification }, project) {
  const prior = strToU8(html + '\n<!-- Earlier signed revision -->');
  const hash = createHash('sha256').update(prior).digest('hex');
  const earlier = sign(sk, 'Earlier signed publication', hash, event.created_at - 60);
  const bytes = songZip(project, earlier, { [hash]: prior });
  const before = { ...net };
  await openFile(page, { name: 'earlier.wubl.zip', mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  await page.waitForFunction(id => {
    const device = window.__wubl.studio.deviceInfo('addr-saw');
    return device?.status === 'streaming' && device.pin?.eventId === id;
  }, earlier.id, { timeout: 20000 });
  const pin = { protocol: 'napplet', projection: 'iframe', hash, eventId: earlier.id };
  assert.deepEqual(await page.evaluate(() => window.__wubl.project.tracks[0].instrument.pin), pin);
  assert.deepEqual(await page.evaluate(() => window.__wubl.studio.deviceInfo('addr-saw').pin), pin);
  assert.deepEqual(await verification('A2'), { calls: 3, reads: [hex, hash, hash], success: 3, errors: [] });
  assert.deepEqual(net, before);
  check('A2: the older supplied version streams from its own signed copy', /copy saved with the song/.test((await deviceOf(page))?.note ?? ''));
}

async function savePublication(browser, host) {
  // The song: the starter groove with FUZZSAW, by address, as track 1's instrument.
  const s0 = await profile(browser, host, { online: false });
  await loadStarter(s0.page);
  const starter = await s0.page.evaluate(() => JSON.parse(JSON.stringify(window.__wubl.project)));
  await s0.context.close();
  const project = { ...starter, name: 'tram offline', tracks: starter.tracks.map((t, i) => (i === 0 ? { ...t, name: 'SAW', instrument: { id: 'addr-saw', kind: address, params: {} }, effects: [] } : t)) };
  const jsonPath = join(OUT, 'tram-offline.wubl.json');
  await writeFile(jsonPath, JSON.stringify(project, null, 1));

  // A: online, the module resolves from the network and a save carries a copy of it.
  const a = await profile(browser, host, { online: true });
  await openFile(a.page, jsonPath);
  await waitStatus(a.page, 'streaming');
  const aDev = await deviceOf(a.page);
  check('A: the module resolves from the network and runs', aDev?.name === 'FUZZSAW' && a.net.sockets > 0 && a.net.blobs > 0, `${aDev?.name} · sockets ${a.net.sockets} · blob fetches ${a.net.blobs}`);
  check('A: a local Wasm worker verified the publication', a.net.verifiers === 1 && a.net.localWasm === 1, JSON.stringify(a.net));
  assert.deepEqual(await a.verification('A'), { calls: 1, reads: [hex], success: 1, errors: [] });
  check('A: no copy note when the address answered', !aDev?.note, aDev?.note);
  const dl = a.page.waitForEvent('download');
  await a.page.keyboard.press('ControlOrMeta+Shift+s');
  const download = await dl;
  const savedPath = join(OUT, 'saved.wubl.zip');
  await download.saveAs(savedPath);
  await a.page.waitForTimeout(150);
  console.log(`      flash: ${await a.page.evaluate(() => window.__wubl.status)}`);
  check('A: ⌘⇧S downloads a .wubl.zip', download.suggestedFilename() === 'tram-offline.wubl.zip', download.suggestedFilename());
  const saved = unzipSync(new Uint8Array(await readFile(savedPath)));
  const savedMeta = saved['addresses.json'] ? JSON.parse(strFromU8(saved['addresses.json']))[address] : null;
  console.log(`      zip: ${Object.keys(saved).sort().map((n) => n.replace(/[0-9a-f]{64}/, (h) => `${h.slice(0, 8)}…`)).join(', ')}`);
  check('A: the zip carries the signed manifest', savedMeta?.event?.id === event.id && savedMeta?.event?.sig === event.sig && savedMeta?.title === 'FUZZSAW', JSON.stringify(savedMeta && { id: savedMeta.event?.id?.slice(0, 8), title: savedMeta.title }));
  check('A: and the blob, byte for byte', savedMeta?.blobs?.join() === hex && saved[`blobs/${hex}`] && strFromU8(saved[`blobs/${hex}`]) === html);
  await earlierPublication(a, project);
  check('A: no page errors', a.errors.length === 0, a.errors.slice(0, 2).join(' | '));
  await a.context.close();
  return { project, savedPath };
}

async function offlineCopies(browser, host, { project, savedPath }) {
  // B: offline, a zip written here opens and plays from the copy.
  const zipPath = join(OUT, 'tram-offline.wubl.zip');
  await writeFile(zipPath, songZip(project, event, { [hex]: blob }));
  const b = await profile(browser, host, { online: false });
  await openFile(b.page, zipPath);
  await waitStatus(b.page, 'streaming');
  const bDev = await deviceOf(b.page);
  check('B: an authenticated attachment opens without consulting relays', b.net.sockets === 0, `sockets ${b.net.sockets}`);
  check('B: offline verification reused a local Wasm worker', b.net.verifiers === 1 && b.net.localWasm === 1, JSON.stringify(b.net));
  // Signed archives are checked when imported and again before a module mounts.
  assert.deepEqual(await b.verification('B'), { calls: 2, reads: [hex, hex], success: 2, errors: [] });
  assert.equal(b.net.blobs, 0);
  check('B: the module runs from the copy in the zip', bDev?.name === 'FUZZSAW', bDev?.name);
  check('B: it says it plays the copy saved with the song', /copy saved with the song/.test(bDev?.note ?? ''), bDev?.note);
  const flashes = await b.page.evaluate(() => window.__wubl.flashes);
  check('B: the status bar says so too', flashes.some((f) => /FUZZSAW plays the copy saved with the song/.test(f)), flashes.join(' | '));
  const peak = await notePeak(b.page);
  check('B: a note reaches the master meter', peak > 0.01, peak.toFixed(3));
  await b.page.evaluate(() => {
    const s = window.__wubl;
    s.pick(0); s.selectModule(0);
    s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'chain' } }));
  });
  await b.page.waitForTimeout(300);
  check('B: the module card shows a COPY mark', (await b.page.locator('i.copy[data-from-copy]').count()) > 0);
  check('B: the inspector says it plays the copy', (await b.page.locator('.note[data-from-copy]').count()) > 0);
  check('B: the module text never says napplet', !/napplet/i.test(`${bDev?.note} ${flashes.join(' ')}`));
  await shot(b.page, 'open-address-offline');
  check('B: no page errors', b.errors.length === 0, b.errors.slice(0, 2).join(' | '));
  await b.context.close();

  // B2: offline, the zip the studio saved in A opens and plays from its copy too.
  const b2 = await profile(browser, host, { online: false });
  await openFile(b2.page, savedPath);
  await waitStatus(b2.page, 'streaming');
  const b2Dev = await deviceOf(b2.page);
  assert.deepEqual(await b2.verification('B2'), { calls: 2, reads: [hex, hex], success: 2, errors: [] });
  assert.equal(b2.net.sockets, 0);
  assert.equal(b2.net.blobs, 0);
  assert.deepEqual(b2.errors, []);
  check('B2: the zip saved in A plays offline from its copy', b2Dev?.name === 'FUZZSAW' && /copy saved with the song/.test(b2Dev?.note ?? ''), b2Dev?.note);
  await b2.context.close();
}

async function refusedWorkbench(page, why) {
  await page.evaluate(() => {
    const store = window.__wubl;
    store.pick(0);
    store.deviceSlot = 0;
    store.setLayout(layout => ({ ...layout, right: { open: true, view: 'bench' } }));
  });
  const bench = page.locator('[data-bench]');
  await bench.locator('[data-bench-test]').click();
  assert.match(await bench.locator('.err').innerText(), why);
  assert.equal(await bench.locator('[data-bench-verdict]').count(), 0);
  await bench.locator('[data-bench-source]').click();
  const reason = await bench.getByRole('alert').innerText();
  assert.match(reason, /copy saved with the song was refused/i);
  assert.match(reason, why);
  assert.equal(await bench.locator('[data-bench-code]').count(), 0);
}

async function refusedCopies(browser, host, project) {
  // C: a blob changed in place is refused when the file opens.
  const tampered = new Uint8Array(blob); tampered[tampered.length - 20] ^= 1;
  const cPath = join(OUT, 'tampered-blob.wubl.zip');
  await writeFile(cPath, songZip(project, event, { [hex]: tampered }));
  const c = await profile(browser, host, { online: false });
  const before = await c.page.evaluate(() => window.__wubl.project.name);
  await openFile(c.page, cPath);
  await c.page.waitForFunction(() => window.__wubl.flashes.length > 0, null, { timeout: 10000 });
  const cState = await c.page.evaluate(() => ({ name: window.__wubl.project.name, flashes: window.__wubl.flashes }));
  check('C: a tampered blob is refused on open', /does not match its hash/.test(cState.flashes.join(' ')) && cState.name === before, `${cState.name} · ${cState.flashes.join(' | ')}`);
  assert.equal(c.net.verifiers, 0);
  assert.deepEqual(c.errors, []);
  await c.context.close();

  // The blob is intact but the manifest fails authentication or validation.
  const sig = event.sig.slice(0, -1) + (event.sig.endsWith('0') ? '1' : '0');
  for (const [tag, what, ev, why] of [
    ['D', 'a changed signature', { ...event, sig }, /signature/i],
    ['E', 'a manifest signed by someone else', sign(generateSecretKey()), /not the one this address names/],
    ['F', 'a signed description consisting only of a BOM', sign(sk, '\ufeff'), /description/],
  ]) {
    const path = join(OUT, `refused-${tag}.wubl.zip`);
    await writeFile(path, songZip(project, ev, { [hex]: blob }));
    const x = await profile(browser, host, { online: false });
    await openFile(x.page, path);
    await waitStatus(x.page, 'stopped');
    const dev = await deviceOf(x.page);
    if (tag === 'E') assert.equal(x.net.verifiers, 0);
    else {
      const { calls, reads, success, errors } = await x.verification(tag);
      assert.equal(calls, 2);
      assert.deepEqual(reads, []);
      assert.equal(success, 0);
      assert.equal(errors.length, 2);
      for (const reason of errors) assert.match(reason, why);
    }
    const name = await x.page.evaluate(() => window.__wubl.project.name);
    check(`${tag}: ${what} is refused: the module stays stopped`, name === 'tram offline' && dev?.status === 'stopped' && !dev?.name && /refused/.test(dev?.error ?? '') && why.test(dev?.error ?? ''), dev?.error);
    await refusedWorkbench(x.page, why);
    await x.page.waitForTimeout(500);
    check(`${tag}: and never runs`, (await deviceOf(x.page))?.status === 'stopped');
    assert.equal(x.net.blobs, 0);
    assert.deepEqual(x.errors, []);
    await x.context.close();
  }
}

async function journey(browser, base) {
  const host = await distribution(dist, base);
  try {
    console.log(JSON.stringify({ engine: browser.browserType().name(), version: browser.version(), base }));
    const song = await savePublication(browser, host);
    await offlineCopies(browser, host, song);
    await refusedCopies(browser, host, song.project);
    assert.deepEqual(host.denied, []);
    const wasm = await host.verifyWasm();
    assert.ok(wasm.some(path => path.includes('/verification_bg-')));
  } catch (e) {
    console.error(e);
    failures++;
  } finally {
    host.close();
  }
}

await mkdir(OUT, { recursive: true });
for (const engine of (process.env.WUBL_ENGINES || 'chromium').split(',').map(s => s.trim())) {
  const browser = await launchBrowser(engine);
  try {
    for (const base of ['/app/', '/']) await journey(browser, base);
  } finally {
    await browser.close();
  }
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
