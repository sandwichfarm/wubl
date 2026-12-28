// Run on a built Studio with optional original song-file-address archives.
//   node tests/e2e/flow-legacy-signed.mjs [saved.wubl.zip ...]
// The bundled regression needs no key, relay, upload or third-party artifact.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { nip19, verifyEvent } from 'nostr-tools';
import { installHostObserver, observeFlow, verifyGuest, verifyHostGuest } from './fixtures/flow.mjs';
import { visitStudio } from './fixtures/flow-studio-browser.mjs';
import { swap16 } from './fixtures/legacy-module.mjs';
import { launchBrowser } from './fixtures/static-probe.mjs';
import signed from './fixtures/legacy-swap16.json' with { type: 'json' };
import draft from './fixtures/draft-74a7b53c.wubl.json' with { type: 'json' };

const { unzipSync, zipSync } = createRequire(new URL('../../apps/studio/package.json', import.meta.url))('fflate');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value));
const parse = bytes => JSON.parse(new TextDecoder().decode(bytes));
const pin = event => ({
  protocol: 'napplet', projection: 'iframe', eventId: event.id, hash: event.tags.find(tag => tag[0] === 'x')[1],
});

/** The original two signed files exercise aggregate identity, initial BOM handling
 * and a stereo effect written before either FLOW binding existed. */
function fixture() {
  const song = structuredClone(draft);
  const address = nip19.neventEncode({ id: signed.id });
  const html = Buffer.from('\uFEFF' + swap16);
  const data = Uint8Array.of(0, 255, 1, 128);
  const blobs = [sha(html), sha(data)];
  const previous = song.tracks[0].effects[0].id;
  song.name = 'Signed stereo swap';
  song.tracks[0].effects = [{ id: 'signed-swap', kind: address, pin: pin(signed), params: {} }];
  song.arrangement.automation = song.arrangement.automation.filter(lane => lane.device !== previous);
  return Buffer.from(zipSync({
    'project.json': json(song),
    'addresses.json': json({ [address + '#' + signed.id]: { event: signed, title: 'SWAP16', blobs } }),
    ['blobs/' + blobs[0]]: html,
    ['blobs/' + blobs[1]]: data,
  }, { mtime: new Date(2020, 0, 1, 12) }));
}

function publication(bytes) {
  let total = 0;
  const files = unzipSync(bytes, { filter(entry) {
    total += entry.originalSize;
    assert.ok(total <= 16 * 1024 * 1024, 'Expected a bounded module test archive');
    return true;
  } });
  const project = parse(files['project.json']);
  const addresses = Object.entries(parse(files['addresses.json']));
  assert.equal(addresses.length, 1, 'Expected a single signed publication');
  const [[key, { event, blobs }]] = addresses;
  assert.ok(verifyEvent(structuredClone(event)), 'Invalid fixture signature');
  for (const hash of blobs) assert.equal(sha(files['blobs/' + hash]), hash);
  const address = key.split('#')[0];
  const track = project.tracks[0];
  const ref = [track.instrument, ...track.effects].find(device => device?.kind === address);
  assert.ok(ref, 'Expected the signed instrument or effect on the first track');
  if (ref.pin) assert.deepEqual(ref.pin, pin(event));
  assert.equal(key, ref.pin ? address + '#' + event.id : address);
  const index = event.tags.find(([name, path]) => name === 'path' && ['/', 'index.html', '/index.html'].includes(path));
  const html = new TextDecoder().decode(files['blobs/' + (index?.[2] ?? pin(event).hash)]);
  const api = html.includes('.flow.onOpened') ? 'napplet' : 'legacy';
  return { id: ref.id, api, address: sha(address), digest: sha(html), signed: pin(event), stored: ref.pin, blobs: [...blobs].sort(), signature: sha(event.sig) };
}

async function importProject(page, bytes, original, observe) {
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles({
    name: 'test.wubl.zip', mimeType: 'application/zip', buffer: bytes,
  });
  const result = await page.waitForFunction(id => {
    const s = window.__wubl;
    const device = s.studio.deviceInfo(id);
    if (!device) return false;
    const stopped = s.devices.find(d => d.status === 'stopped');
    if (stopped) throw new Error(stopped.error);
    const track = s.project.tracks[0];
    const rack = [track.instrument, ...track.effects];
    return rack.every(ref => s.studio.deviceInfo(ref.id)?.status === 'streaming') && device.pin;
  }, original.id, { timeout: 20000 });
  assert.deepEqual(await result.jsonValue(), original.signed);
  await result.dispose();
  const frame = page.locator('iframe[data-instance="' + original.id + '"]');
  assert.match(await frame.getAttribute('allow'), /accelerometer 'none'; gyroscope 'none'; fullscreen 'none'/);
  const peak = await page.evaluate(async () => {
    const s = window.__wubl;
    s.pick(0);
    s.noteOn(48, 0.9);
    try {
      const deadline = performance.now() + 2000;
      while (performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 20));
        const level = Math.max(...s.meters.master);
        if (level > 0.01) return level;
      }
      return 0;
    } finally { s.noteOff(48); }
  });
  if (!(peak > 0.01)) {
    const rack = await page.evaluate(() => {
      const s = window.__wubl;
      return s.devices.map(d => ({ name: d.hello?.name, status: d.status, blocks: s.studio.devices.get(d.instanceId)?.blocks }));
    });
    assert.fail('The signed track did not reach the master ' + JSON.stringify(rack));
  }
  const counts = await observe(page, original.id, original.api);
  return { counts, peak };
}

async function audition(page, original) {
  const result = await page.evaluate(async id => {
    const s = window.__wubl;
    const track = s.project.tracks[0];
    const ref = [track.instrument, ...track.effects].find(device => device?.id === id);
    const file = await s.moduleBytes(ref.kind, ref.pin ?? null);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(file.html)));
    const trial = await s.studio.probeSource(file, { exercise: true });
    const copy = await s.studio.probeSource({ ...file, html: file.html + ' ' });
    return {
      trial: trial.ok ? trial.pin : trial.reason,
      edited: copy.ok || copy.reason,
      exposed: ['legacyProof', 'event', 'blobs'].some(key => key in file),
      digest: Array.from(hash, b => b.toString(16).padStart(2, '0')).join(''),
    };
  }, original.id);
  assert.deepEqual(result.trial, original.signed);
  assert.equal(result.exposed, false);
  assert.match(result.edited, /differs from its verified publication/);
  assert.equal(result.digest, original.digest);
}

async function render(page) {
  const result = await page.evaluate(async () => {
    const region = [{ row: 0, bars: 1 }];
    const stem = [{ only: new Set([0]), tap: 'post-fx' }];
    const { skipped, pcm, sampleRate, frames } = await window.__wubl.studio.renderBuffers(region, 0, stem);
    let peak = 0;
    for (const sample of pcm[0]) peak = Math.max(peak, Math.abs(sample));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', pcm[0]));
    return { skipped, sampleRate, frames, peak, sha256: Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') };
  });
  assert.deepEqual(result.skipped, []);
  assert.equal(result.sampleRate, 48000);
  assert.ok(result.frames > 0 && result.peak > 0.01 && Number.isFinite(result.peak));
  return result;
}

// Capture the actual local export Blob before a native desktop save dialog.
async function desktopExport(page) {
  await page.evaluate(() => {
    const click = HTMLAnchorElement.prototype.click;
    const url = URL.createObjectURL;
    URL.createObjectURL = blob => {
      if (blob.type === 'application/zip') window.__signedExport = blob;
      return url.call(URL, blob);
    };
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download.endsWith('.wubl.zip')) return click.call(this);
      URL.createObjectURL = url;
      HTMLAnchorElement.prototype.click = click;
    };
  });
  await page.keyboard.press('ControlOrMeta+Shift+s');
  await page.waitForFunction(() => window.__signedExport instanceof Blob);
  return Buffer.from(await page.evaluate(async () => {
    const zip = window.__signedExport;
    delete window.__signedExport;
    return Array.from(new Uint8Array(await zip.arrayBuffer()));
  }));
}

async function save(page) {
  await page.evaluate(() => document.activeElement?.blur());
  if (await page.evaluate(() => !!window.wublAudio)) return desktopExport(page);
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('ControlOrMeta+Shift+s')]);
  assert.match(file.suggestedFilename(), /\.wubl\.zip$/);
  return readFile(await file.path());
}

async function revoke(page, id) {
  const result = await page.evaluate(async key => {
    const handle = window.__wubl.studio.devices.get(key).handle;
    const frame = handle.frame;
    frame.setAttribute('sandbox', '');
    await new Promise(resolve => setTimeout(resolve, 0));
    let refused = false;
    try { handle.send({ type: 'state.get', id: 'retired' }); }
    catch (error) { refused = /closed/.test(error.message); }
    return { connected: frame.isConnected, refused };
  }, id);
  assert.deepEqual(result, { connected: false, refused: true });
}

async function open(page, bytes, original, witness, exporting = false) {
  if (witness === 'host') await installHostObserver(page);
  let blockedRelays = 0;
  if (!original.stored) {
    await page.routeWebSocket(/^wss?:/, socket => {
      blockedRelays++;
      return socket.close();
    });
  }
  const live = await importProject(page, bytes, original, witness === 'host' ? verifyHostGuest : verifyGuest);
  await audition(page, original);
  const pcm = await render(page);
  const saved = exporting && await save(page);
  if (saved) assert.deepEqual(publication(saved), { ...original, stored: original.signed });
  await revoke(page, original.id);
  assert.equal(blockedRelays, 0, 'A verified historical attachment must precede the mutable relay address');
  return { pcm, ...live, blockedRelays, saved, witness };
}

function receipt(bytes, original, first, second) {
  assert.deepEqual(second.pcm, first.pcm, 'Reopened signed session produced different PCM');
  const { witness } = first;
  assert.equal(witness, second.witness);
  const native = [first.counts.native, second.counts.native];
  return { archive: sha(bytes), pin: original.signed, api: original.api, files: original.blobs.length,
    PCM: first.pcm, live: [first.peak, second.peak], witness, native,
    ...(witness === 'guest' && { detached: [first.counts.detached, second.counts.detached] }),
    blockedRelays: first.blockedRelays + second.blockedRelays, originalBytes: true, editedRefused: true, revoked: true };
}

/** For a local packaged application. The browser runner below also discards
 * the complete profile, verification worker and file cache between opens. */
export async function exerciseSigned(page, archive = fixture()) {
  const original = publication(archive);
  const first = await open(page, archive, original, 'host', true);
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New project/ }).click();
  await page.waitForFunction(() => !window.__wubl.devices.length);
  const second = await open(page, first.saved, original, 'host');
  return receipt(archive, original, first, second);
}

async function verifyArchive(browser, base, bytes, witness) {
  const original = publication(bytes);
  const options = witness === 'guest' ? { initScript: observeFlow } : {};
  const first = await visitStudio(browser, base, page => open(page, bytes, original, witness, true), options);
  const second = await visitStudio(browser, base, page => open(page, first.saved, original, witness), options);
  return receipt(bytes, original, first, second);
}

async function verifyBrowser(engine, inputs, witness) {
  // Full Chromium can start a srcdoc prelude ahead of Playwright's init script.
  // Observe both sides independently, using its headless shell for detachment.
  const browser = engine === 'chromium' && witness === 'guest'
    ? await chromium.launch({ headless: true, args: ['--mute-audio', '--use-mock-keychain'] })
    : await launchBrowser(engine);
  try {
    for (const [index, bytes] of inputs.entries()) {
      const base = index === 0 ? '/app/' : '/';
      const result = await verifyArchive(browser, base, bytes, witness);
      console.log(JSON.stringify({ engine, version: browser.version(), base, ...result }));
    }
  } finally { await browser.close(); }
}

async function run(paths) {
  const inputs = [fixture(), ...await Promise.all(paths.map(path => readFile(path)))];
  const engines = process.env.WUBL_ENGINES || 'chromium,firefox,webkit';
  for (const engine of engines.split(',').map(name => name.trim())) {
    await verifyBrowser(engine, inputs, 'guest');
    if (engine === 'chromium') await verifyBrowser(engine, inputs, 'host');
  }
}

if (import.meta.main) await run(process.argv.slice(2));
