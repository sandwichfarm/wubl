// pnpm build && node tests/e2e/torus.mjs
// Test the shipped, sandboxed instrument with desktop playback muted.
import assert from 'node:assert/strict';
import { previewPort as port, startPreview } from '../../apps/studio/test/preview.mjs';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkSequence } from './torus-sequence.mjs';
import { torusStage } from './fixtures/torus.mjs';
import { chromium } from 'playwright';

const url = `http://127.0.0.1:${port}/`;
const server = await startPreview();
const gpu = process.platform === 'darwin' && !process.env.WUBL_SOFTWARE
  ? ['--enable-gpu', '--use-angle=metal'] : ['--enable-unsafe-swiftshader'];
let browser;

try {
  browser = await chromium.launch({ headless: true, args: ['--mute-audio', ...gpu] });
  const html = readFileSync(new URL('../../devices/torus/dist/device.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /\b(fetch|WebSocket|EventSource|RTCPeerConnection|XMLHttpRequest|sendBeacon)\s*\(|\/api\/(rtc|ws|popular)/);

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('request', (req) => {
    if (/^(https?|wss?):/.test(req.url()) && req.frame().parentFrame()) errors.push(req.url());
  });
  await page.addInitScript(() => {
    // Observe the actual Web Audio graph inside the opaque-origin device.
    if (window === window.top) return;
    const waves = [];
    const compressors = [];
    const destinations = [];
    window.audio = { waves, compressors, destinations };
    const proto = BaseAudioContext.prototype;
    const wave = proto.createPeriodicWave;
    const compressor = proto.createDynamicsCompressor;
    const connect = AudioNode.prototype.connect;
    proto.createPeriodicWave = function (real, imag, ...args) {
      waves.push([...imag]);
      return wave.call(this, real, imag, ...args);
    };
    proto.createDynamicsCompressor = function () {
      const c = compressor.call(this);
      compressors.push(c);
      return c;
    };
    AudioNode.prototype.connect = function (node, ...args) {
      if (node instanceof AudioDestinationNode) destinations.push(this.constructor.name);
      return connect.call(this, node, ...args);
    };
  });
  await page.goto(url + '?starter');
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'));
  await page.evaluate(() => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4;
    s.deviceSlot = 0;
    s.setLayout((l) => ({ ...l, bottom: { open: true, view: 'chain', max: false } }));
  });
  await page.locator('button[title^="Add torus to "]').click();
  await page.waitForFunction(() => window.__wubl.devices.some((d) => d.kind === 'torus' && d.status === 'streaming'));
  const id = await page.evaluate(() => window.__wubl.selectedTrack.instrument.id);
  const win = page.locator(`[data-card-win="${id}"]`);
  const card = page.locator(`[data-card-ui="${id}"]`);
  const frame = page.locator(`iframe[data-instance="${id}"]`);
  const stage = await torusStage(page, id);
  const click = (id) => stage.getByTestId(id).click();
  const snapshot = () => stage.evaluate(() => window.__torus.snapshotSetup());
  await card.click();
  await stage.waitForFunction(() => window.__torus?.ready && window.__torus.getBounds()?.width > 400);
  assert.equal(await stage.locator('a, form, [data-testid*="pair"], [data-testid*="share"]').count(), 0);
  assert.equal(await page.evaluate(() => window.__wubl.meters.peaks[4]), 0);
  await click('add-sphere');
  await win.click();
  await page.waitForFunction((id) => document.querySelector(`iframe[data-instance="${id}"]`).getBoundingClientRect().width > 1000, id);
  assert.equal((await snapshot()).probes.length, 1, 'same playing surface in card and window');
  await click('add-triangle');
  await click('add-box');
  await click('merge-3');
  await stage.getByTestId('triangles').fill('12');
  await click('size-up');
  await click('volume-down-2');
  await click('voice-bell');
  await page.waitForFunction(() => {
    const { grid, voice, chord } = window.__wubl.selectedTrack.instrument.params;
    return grid === 12 && voice === 3 && chord === 3;
  });
  const setup = await snapshot();
  assert.deepEqual(setup.probes.map((p) => p.shape), ['sphere', 'triangle', 'box']);
  assert.ok(setup.probes[2].scale > 1 && setup.probes[2].volume < 0.8);
  assert.equal(setup.probes[2].instrument, 'bell');
  await stage.waitForFunction(() => window.__torus.getNotes().some((n) => n.length === 3));
  await page.waitForFunction(() => window.__wubl.meters.peaks[4] > 0.005);
  assert.deepEqual(await stage.evaluate(() => window.audio.compressors.map((c) => [c.threshold.value, c.ratio.value])), [[-16, 2.5], [-3, 12]]);
  assert.deepEqual(await stage.evaluate(() => window.audio.destinations), ['ScriptProcessorNode']);
  assert.ok(await stage.evaluate(() => window.audio.waves.length >= 3 && window.audio.waves[0][1] === 1));
  console.log('PASS  three shapes, voice editing, stereo graph and track output');

  const b = await frame.boundingBox();
  const drag = async (x, y, dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 10 });
    await page.mouse.up();
  };
  const zoom = await stage.evaluate(() => window.__torus.getZoom());
  await click('zoom-in');
  await stage.waitForFunction((before) => window.__torus.getZoom() < before, zoom);
  const yaw = (await snapshot()).pose.yaw;
  await drag(b.x + 185, b.y + 290, 128, -25);
  assert.notEqual((await snapshot()).pose.yaw, yaw);
  await click('spin-lock');
  assert.ok((await snapshot()).spinLocked);
  await click('spatial-toggle');
  assert.equal((await snapshot()).spatial, 'inside');
  await click('mute');
  await page.waitForFunction(() => window.__wubl.meters.peaks[4] < 0.0001);
  await click('mute');
  await page.waitForFunction(() => window.__wubl.meters.peaks[4] > 0.005);
  await click('preset-current');
  assert.equal(await stage.locator('[data-testid="presets-catalog"] [data-testid^="preset-"]:not([data-testid^="preset-tier"])').count(), 20);
  // A surface edit replaces the instrument. Start the quiet interval again on
  // every replacement, even when the last edit left the selected voice alone.
  const observed = await page.evaluateHandle(() => ({ instrument: null, since: 0 }));
  try {
    await page.waitForFunction(last => {
      const ref = window.__wubl.selectedTrack.instrument;
      const now = performance.now();
      if (ref !== last.instrument) {
        last.instrument = ref;
        last.since = now;
      }
      if (now - last.since <= 300 || ref?.params.voice !== 3) return false;
      return JSON.parse(ref.state ?? '{}').setup?.probes[2]?.instrument === 'bell';
    }, observed);
  } finally {
    await observed.dispose();
  }
  const beforePreset = await page.evaluate(() => window.__wubl.undoCount);
  // Every scheduled control must see the final instrument. This catches a
  // partial edit even when delivery is fast enough to merge undo entries.
  const scheduled = await page.evaluateHandle(id => {
    const s = window.__wubl;
    const scheduler = s.studio.scheduler;
    const param = scheduler.param;
    const refs = [];
    scheduler.param = function (inst, ...args) {
      if (inst === id) refs.push(s.selectedTrack.instrument);
      return param.call(this, inst, ...args);
    };
    return () => {
      scheduler.param = param;
      return refs.length > 0 && refs.every(ref => ref === s.selectedTrack.instrument);
    };
  }, id);
  await click('preset-aurora-vortex');
  await stage.waitForFunction(() => window.__torus.getBodies().length === 7);
  const aurora = await snapshot();
  assert.equal(aurora.pattern, 'vortex');
  assert.equal(aurora.probes.filter((p) => p.pinned).length, 3);
  assert.equal(aurora.eq.midFreq, 720);
  await page.waitForFunction(() => {
    const ref = window.__wubl.selectedTrack.instrument;
    return ref.params.voice === 13 && JSON.parse(ref.state ?? '{}').setup?.probes.length === 7;
  });
  assert.equal(await page.evaluate(() => window.__wubl.undoCount), beforePreset + 1, 'Aurora takes one undo step');
  assert.ok(await scheduled.evaluate(check => check()), 'Aurora commits its scene and controls together');
  await scheduled.dispose();
  const pendingVoice = await page.evaluate((id) => {
    const s = window.__wubl;
    // Simulate undo reaching the Studio before the next block sends the preset's voice echo.
    s.studio.scheduler.param(id, 'voice', s.selectedTrack.instrument.params.voice);
    s.undo();
    // Observe the next public plan without advancing the clock or consuming it
    // behind the studio's back. Both schedulers have to deliver a real block.
    const scheduler = s.studio.scheduler;
    return new Promise((resolve, reject) => {
      const deadline = setTimeout(() => {
        delete scheduler.next;
        reject(new Error('No playback plan after undo'));
      }, 4000);
      scheduler.next = (...args) => {
        clearTimeout(deadline);
        delete scheduler.next;
        const plan = scheduler.next(...args);
        resolve(plan.params.has(id));
        return plan;
      };
    });
  }, id);
  assert.equal(pendingVoice, false, 'undo discards the queued preset voice');
  await stage.waitForFunction(() => window.__torus.getBodies().length === 3);
  assert.equal((await snapshot()).probes[2].instrument, 'bell');
  await page.evaluate(() => window.__wubl.redo());
  await stage.waitForFunction(() => window.__torus.getBodies().length === 7);
  await click('unpin-selected');
  assert.equal((await snapshot()).probes.filter((p) => p.pinned).length, 2);
  await click('info');
  await click('info-tab-advanced');
  await click('tuning-preset-444');
  const handle = stage.getByTestId('eq-node-mid');
  await handle.scrollIntoViewIfNeeded();
  const h = await handle.boundingBox();
  await drag(h.x + h.width / 2, h.y + h.height / 2, 45, -32);
  const edited = await snapshot();
  assert.ok(edited.eq.midGain > -2 && edited.eq.midFreq > 720);
  assert.equal(edited.a4Hz, 444);
  await stage.waitForFunction(() => {
    const bins = new Uint8Array(1024);
    return window.__torus.getSpectrum(bins) && bins.some((v) => v > 0);
  });
  console.log('PASS  zoom, spin, spatial mode, mute, presets, pin release, concert tuning and live EQ');

  await click('info-tab-presets');
  await click('save-preset-open');
  await stage.getByTestId('save-preset-name').fill('Seven lights');
  await stage.getByTestId('save-preset-name').press('Enter');
  await page.waitForFunction(() => window.__wubl.selectedTrack.instrument.state?.includes('Seven lights'));
  const saved = await page.evaluate(() => JSON.parse(window.__wubl.selectedTrack.instrument.state)
    .presets.find(p => p.name === 'Seven lights'));
  assert.deepEqual(saved.eq, edited.eq);
  await stage.getByLabel('Close', { exact: true }).click();
  await page.evaluate((id) => window.__wubl.setParam(id, 'a4', 440), id);
  await stage.waitForFunction(() => window.__torus.getA4Hz() === 440);
  await page.evaluate(() => window.__wubl.undo());
  await stage.waitForFunction(() => window.__torus.getA4Hz() === 444);
  await click('preset-next');
  // The label changes before the fade installs the new bodies. Confirm the
  // intervening preset really played before asking for the saved one.
  await stage.waitForFunction(() => window.__torus.getBodies().length === 1 && window.__torus.getA4Hz() === 432);
  assert.match(await stage.getByTestId('preset-current').innerText(), /Crystal Drop/i);
  assert.equal((await snapshot()).eq.midGain, 0);
  await click('info');
  await stage.locator('[data-testid^="custom-preset-custom-"]').first().click();
  await stage.waitForFunction(() => window.__torus.getBodies().length === 7 && window.__torus.getA4Hz() === 444);
  assert.deepEqual((await snapshot()).eq, edited.eq);
  await page.getByLabel('Close torus', { exact: true }).click();
  await page.waitForFunction(() => window.__wubl.meters.peaks[4] > 0.005);
  await win.click();
  await stage.waitForFunction(() => window.__torus.getBodies().length === 7);
  assert.ok(await page.evaluate(() => window.__wubl.devices.every((d) => d.status !== 'stopped')));
  await click('power-1');
  const expected = (await snapshot()).probes.map((p) => p.instrument);
  await page.waitForFunction(() => JSON.parse(window.__wubl.selectedTrack.instrument.state).slot === 1);
  await sleep(650); // The studio debounces the IndexedDB save by 400 ms.
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.some((d) => d.kind === 'torus' && d.status === 'streaming'));
  await page.evaluate((id) => window.__wubl.openWindow(id), id);
  const reopened = await torusStage(page, id);
  await reopened.waitForFunction(() => window.__torus?.getBodies().length === 7);
  assert.deepEqual(await reopened.evaluate(() => window.__torus.snapshotSetup().probes.map((p) => p.instrument)), expected);
  assert.equal(await reopened.evaluate(() => window.__torus.getA4Hz()), 444);
  await reopened.getByTestId('info').click();
  assert.match(await reopened.locator('[data-testid^="custom-preset-custom-"]').first().innerText(), /Seven lights/);
  assert.deepEqual(errors, []);
  console.log('PASS  named setup, preset undo/redo, encoder undo, window reopen, project reload and no network traffic');
  await page.close();
  await checkSequence(browser, url);
} finally {
  await browser?.close();
  await server.close();
}
