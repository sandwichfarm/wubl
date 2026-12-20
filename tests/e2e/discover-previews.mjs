// pnpm devices && node tests/e2e/discover-previews.mjs
// A read-only account, real workers, instruments, signed items and audio, all on 127.0.0.1.
// WUBL_PORT overrides 4383. WUBL_SHOTS overrides the screenshot directory under the system temp folder.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { npubEncode } from 'nostr-tools/nip19';
import { chromium } from 'playwright';
import { previewCatalogue } from './fixtures/discover-previews.mjs';

const root = fileURLToPath(new URL('../../apps/studio/', import.meta.url));
const vite = await import(pathToFileURL(createRequire(join(root, 'package.json')).resolve('vite')));
const port = Number(process.env.WUBL_PORT ?? 4383);
const shots = process.env.WUBL_SHOTS ?? join(tmpdir(), 'wubl-discover-previews');
mkdirSync(shots, { recursive: true });
const config = { root, mode: 'e2e', logLevel: 'error', build: { outDir: 'node_modules/.e2e-dist-discover-previews-' + port, emptyOutDir: true } };
await vite.build(config);
const server = await vite.preview({ ...config, preview: { host: '127.0.0.1', port, strictPort: true } });
let browser, world;
try {
  // Inspect the audio graph and mixer meters without sending sound to any speakers.
  browser = await chromium.launch({ args: ['--mute-audio', '--disable-audio-output',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
  const page = await browser.newPage({ viewport: { width: 1512, height: 900 }, deviceScaleFactor: 2 });
  const errors = [], offsite = /^(https?|wss?):\/\/(?!(127\.0\.0\.1|localhost)[:/])/;
  await page.route(offsite, (r) => { errors.push(r.request().url()); return r.abort(); });
  await page.routeWebSocket(offsite, (ws) => { errors.push(ws.url()); ws.close(); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.goto('http://127.0.0.1:' + port + '/?starter');
  const booted = async () => {
    await page.waitForFunction(() => !!window.__wubl);
    await page.mouse.click(2, 2); // A real user gesture to unlock Web Audio, including after reload.
    await page.waitForFunction(() => window.__wubl.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 45000 });
  };
  await booted();
  const state = () => page.evaluate(() => {
    const s = window.__wubl;
    return JSON.stringify([s.project, s.track, s.scene, s.samples.map((x) => x.id)]);
  });
  const [keysId, padId] = await page.evaluate(() => {
    const s = window.__wubl;
    s.select({ track: 2 });
    return [s.project.tracks[2].instrument.id, s.project.tracks[3].instrument.id];
  });
  const before = await state();
  world = await previewCatalogue(JSON.parse(before)[0]);
  const { owner, relay, keys, gets } = world;
  await page.evaluate(({ owner, relay }) => {
    localStorage.setItem('wubl:nostr:guest:waveformSource', 'local');
    localStorage.setItem('wubl:nostr:settings:' + owner, JSON.stringify({ version: 1, values: { relays: [relay], lookupRelays: [], allowPrivateHints: true } }));
  }, { owner, relay });
  const find = (s) => page.locator(s);
  await find('[data-nostr-signin-open]').first().click();
  await find('[data-nostr-adapter=readonly]').click();
  await find('[data-nostr-field=person]').fill(npubEncode(owner));
  await find('[data-nostr-action=continue]').click();
  await find('[data-nostr-account]').waitFor();
  await find('[data-nostr-close]').first().click();

  const dialog = find('[data-nostr-discover]');
  const source = find('[data-discover-waveforms]'), instrument = find('[data-discover-instrument]');
  const row = (d) => find('[data-nostr-discover-row="' + keys[d] + '"]');
  const play = (d) => find('[data-discover-play="' + keys[d] + '"]');
  const visual = (d, from) => find('[data-discover-visual="' + keys[d] + '"][data-source="' + from + '"]').waitFor();
  const panel = (kind) => find('[data-discover-panel="' + kind + '"]');
  const playing = find('[data-discover-toggle][data-playing=true]');
  const drawn = (kind) => page.waitForFunction((name) => {
    const canvas = document.querySelector('[data-discover-panel="' + name + '"] canvas');
    if (!canvas?.width || !canvas.height) return false;
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return pixels.some((v, i) => i % 4 !== 3 && v > 180);
  }, kind);
  const open = async () => {
    await page.keyboard.press('Meta+Shift+D');
    await dialog.waitFor();
    await page.waitForFunction((n) => window.__wublE2E?.discoverRows().length === n, Object.keys(keys).length);
  };
  const close = async () => { await dialog.focus(); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); };
  const shot = async (name) => {
    await find('[data-nostr-discover-found="1"]').waitFor();
    await page.mouse.move(2, 2);
    await page.screenshot({ path: join(shots, 'discover-' + name + '.png') });
  };

  await open();
  assert.equal(await source.inputValue(), 'auto', 'the account starts on Auto independently of the guest preference');
  await Promise.all([visual('pocket', 'publisher'), visual('tape', 'local'), visual('bells', 'publisher')]);
  assert.ok((await row('far').boundingBox()).y > page.viewportSize().height, 'the last row is mounted for overscan but not on screen');
  assert.equal(await row('sync').locator('[data-discover-visual]').count(), 0, 'an overscan note clip also waits for the viewport');
  assert.deepEqual(gets, ['tape'], 'only the visible sample missing a waveform was fetched');
  await row('river').click();
  assert.match(await panel('song').innerText(), /96/);
  await drawn('song');
  await shot('song');
  console.log('PASS  Auto uses publisher data and downloads only an on-screen fallback');

  // Change between two live instances of the same instrument. The corresponding mixer peaks prove which played.
  await play('glass').click();
  await playing.waitFor();
  assert.equal(await instrument.inputValue(), keysId);
  await page.waitForFunction(() => window.__wubl.meters.peaks[2] > 0.001);
  await instrument.selectOption(padId);
  await page.waitForFunction(() => window.__wubl.meters.peaks[3] > 0.001);
  await drawn('notes');
  await page.waitForFunction(() => {
    const playhead = document.querySelector('[data-discover-panel="notes"] .bar');
    if (!playhead) return false;
    const plot = playhead.parentElement.getBoundingClientRect();
    return playhead.getBoundingClientRect().left > plot.left + plot.width * 0.39;
  });
  await shot('notes');
  await row('glass').focus();
  await page.keyboard.press('Space');
  await playing.waitFor({ state: 'detached' });
  assert.ok(await state() === before, 'playing through different instruments leaves the song, track and library alone');
  console.log('PASS  One click plays the notes and switching instruments changes the sounding track');

  // Web Audio previews bypass track meters. Observe the actual buffer and its end without changing playback.
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start;
    window.__heard = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args);
      const b = this.buffer;
      if (!b) return;
      const record = { duration: b.duration, offset: args[1], sound: b.getChannelData(0).some((v) => Math.abs(v) > 0.001), ended: false };
      window.__heard.push(record);
      this.addEventListener('ended', () => { record.ended = true; });
    };
  });
  await play('pocket').click();
  await playing.waitFor();
  await drawn('audio');
  await page.waitForFunction(() => window.__heard.some((r) => r.duration === 4 && r.sound && !r.ended));
  assert.deepEqual(gets, ['tape', 'pocket'], 'playing a publisher waveform fetches the actual audio');
  await page.waitForFunction(() => document.querySelector('[data-discover-seek]')?.valueAsNumber > 240);
  await shot('waveform');
  const seek = find('[data-discover-seek]'), range = await seek.boundingBox();
  await seek.click({ position: { x: range.width * 0.6, y: range.height / 2 } });
  await page.waitForFunction(() => window.__heard.some((r) => r.offset > 2 && r.offset < 3 && !r.ended));
  assert.equal(gets.filter((d) => d === 'pocket').length, 1, 'seeking reuses the verified audio');
  await play('pocket').click();
  await page.waitForFunction(() => window.__heard.every((r) => r.ended), null, { timeout: 1200 });
  await play('bells').click();
  await page.waitForFunction(() => window.__heard.some((r) => r.duration === 2 && r.sound && !r.ended));
  await close();
  await page.waitForFunction(() => window.__heard.at(-1)?.ended, null, { timeout: 1500 });
  assert.ok(await state() === before, 'no preview imported a file or changed the project');
  console.log('PASS  Sample playback, audio region, Stop and closing the window');

  await open();
  await source.selectOption('local');
  await visual('dusk', 'local');
  assert.ok(gets.includes('dusk') && !gets.includes('far'), 'Local reads visible audio even when a hint exists');
  await source.selectOption('publisher');
  await visual('dusk', 'publisher');
  await close();
  await page.reload();
  await booted();
  await find('[data-nostr-account-button]').waitFor();
  await open();
  assert.equal(await source.inputValue(), 'publisher');
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl:nostr:guest:waveformSource')), 'local');
  await row('far').scrollIntoViewIfNeeded();
  await visual('far', 'none');
  assert.ok(!gets.includes('far'), 'publisher-only never downloads missing waveform data');
  await source.selectOption('auto');
  await visual('far', 'local');
  assert.ok(gets.includes('far'), 'Auto computes the waveform once the row becomes visible');
  console.log('PASS  Local, publisher-only, scoped persistence and on-scroll fallback');

  await close();
  await page.setViewportSize({ width: 1180, height: 600 });
  await open();
  await row('river').click();
  await page.keyboard.press('ArrowDown');
  await drawn('notes');
  assert.equal(await row('glass').getAttribute('aria-current'), 'true');
  for (const control of [source, instrument, play('glass'), find('[data-discover-toggle]')]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 1180 && box.y + box.height <= 600, 'controls fit the minimum viewport');
  }
  await shot('compact');
  // The note clip needs an instrument. A sample is already audio and remains playable.
  await page.evaluate(() => {
    const { studio } = window.__wubl;
    const ready = studio.freshDevices.bind(studio);
    const hold = Promise.withResolvers();
    studio.freshDevices = async (...args) => { await hold.promise; return ready(...args); };
    const render = studio.renderBuffers([{ row: 0, lengthTicks: 3840 }], 0, [{ only: null }]);
    window.finishPreviewRender = () => {
      studio.freshDevices = ready;
      hold.resolve();
      return render.then(() => undefined);
    };
  });
  assert.equal(await play('glass').getAttribute('aria-describedby'), 'render-reason');
  assert.equal(await find('[data-discover-toggle]').getAttribute('aria-disabled'), 'true');
  assert.equal(await play('pocket').getAttribute('aria-disabled'), null);
  await row('glass').press('Space');
  assert.equal(await playing.count(), 0);
  assert.match(await page.evaluate(() => window.__wubl.status), /live modules are rendering/);
  await page.evaluate(() => window.finishPreviewRender());
  assert.equal(await play('glass').getAttribute('aria-disabled'), null);
  console.log('PASS  Live note previews wait for the renderer while sample previews stay available');

  assert.deepEqual(errors, [], 'no page errors or off-site requests');
  console.log('PASS  1180 × 600 layout and loopback isolation. Screenshots in ' + shots);
} finally {
  await browser?.close();
  world?.close();
  await server.close();
}
