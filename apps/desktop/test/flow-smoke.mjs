// Run against the packaged executable. The simulated Rust mixer never opens a physical device.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { flowSignal } from '../../../iso/flow-playback.mjs';
import { flowProfile, installFlowProfile } from '../../../iso/flow-profile.mjs';
import { arrange, checkRack, verifyAudio, verifyTiming } from '../../../tests/e2e/fixtures/flow-studio-graph.mjs';
import { launch, profileDir, ready } from './session.mjs';

// The one-bar arrangement can be silent before the Playwright timeout. Retain
// peak observations and the final poll so a failure identifies the missing signal.
function playingRoute(probe) {
  const s = window.__wubl;
  const { studio } = s;
  const frames = studio.audibleFrame - probe.frame;
  const callbacks = studio.audio.diagnostics.callbacks - probe.callbacks;
  const master = Math.max(...s.meters.master);
  const blocks = probe.counters.map(([id, n]) => studio.healthOf(id).blocks - n);
  probe.polls++;
  probe.uiPeak = Math.max(probe.uiPeak, master);
  probe.enginePeak = Math.max(probe.enginePeak, ...studio.meters.master);
  probe.latest = { playing: s.playing, frames, callbacks, master, blocks, xruns: s.xruns, error: s.audioError };
  probe.first ??= probe.latest;
  if (!probe.playing && s.playing) probe.playing = probe.latest;
  if (!probe.produced && blocks.every(n => n > 0)) probe.produced = probe.latest;
  if (!probe.audible && master > 0.01) probe.audible = probe.latest;
  return s.playing && frames > 4096 && callbacks > 0 && master > 0.01 && blocks.every(n => n > 0);
}

async function playRoute(page, pins) {
  const probe = await page.evaluateHandle(() => {
    const s = window.__wubl;
    const counters = s.studio.health().map(d => [d.id, d.blocks]);
    if (counters.length !== 3) throw new Error('Expected three processors before playback');
    s.backToTimeline();
    s.seek(0);
    s.togglePlay();
    return {
      counters, callbacks: s.studio.audio.diagnostics.callbacks, frame: s.studio.audibleFrame,
      polls: 0, uiPeak: 0, enginePeak: 0,
    };
  });
  try {
    await page.waitForFunction(playingRoute, probe);
    const result = await page.evaluate(before => {
      const s = window.__wubl;
      s.togglePlay();
      return { error: s.audioError, callbacks: s.studio.audio.diagnostics.callbacks - before.callbacks };
    }, probe);
    assert.equal(result.error, '');
    await page.waitForFunction(() => !window.__wubl.playing);
    return result.callbacks;
  } catch (cause) {
    const record = await probe.jsonValue().catch(error => ({ unavailable: error.message }));
    throw new Error(`Playback failed for ${pins.join(' → ')}\n${JSON.stringify(record)}`, { cause });
  } finally {
    await probe.dispose();
  }
}

async function routes(page) {
  await arrange(page);
  const pins = ['iframe', 'iframe', 'iframe'];
  const ids = await checkRack(page, pins);
  const reports = [];
  for (const [slot, projection] of [[0, 'iframe'], [1, 'wasm'], [0, 'wasm'], [1, 'iframe']]) {
    const ok = await page.evaluate(([id, target]) => window.__wubl.setProjection(id, target), [ids[slot], projection]);
    assert.ok(ok);
    pins[slot] = projection;
    assert.deepEqual(await checkRack(page, pins), ids);
    const callbacks = await playRoute(page, pins);
    const pcm = await verifyAudio(page);
    const timing = await verifyTiming(page);
    reports.push({ route: pins.slice(0, 2), callbacks, pcm, timing });
  }
  return reports;
}

// One track per mixed direction. The two inserts change output gain in
// opposite directions halfway through the first bar. See iso/flow-playback.
async function writePattern(page) {
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New project/ }).click();
  await page.waitForFunction(() => window.__wubl.project.name === 'untitled' && !window.__wubl.devices.length);
  const placed = await page.evaluate(() => {
    const s = window.__wubl;
    s.setBpm(120);
    for (const i of [0, 1]) {
      s.createClip(i, 0);
      s.addDevice('acid', i, i ? 'iframe' : 'wasm');
      s.addDevice('fx-saturate', i, i ? 'wasm' : 'iframe');
      s.setClipNotes(i, 0, () => [0, 1920].map(tick => ({
        pitch: 48, tick: tick + i * 960, dur: 360, vel: 0.75,
      })));
      s.setMix(i, { pan: i ? 1 : -1 });
      const fx = s.project.tracks[i].effects[0].id;
      s.setParam(fx, 'mix', 100);
      const first = i ? -18 : 0;
      const second = i ? 0 : -18;
      s.setAutomation(fx, 'out', [
        { tick: 0, value: first }, { tick: 1440, value: first },
        { tick: 1800, value: second }, { tick: 3600, value: second },
      ]);
    }
    return s.placeScene(0, 0, 4);
  });
  assert.equal(placed, true);
  await ready(page, 4);
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
}

// Never distribute the test app profile. Use a separate blank storage partition,
// intercept its one page locally and write only the 'current' song. A v1 song
// also exercises the normal upgrade that adds library metadata on reopen.
async function stageProject(session) {
  const song = await session.page.evaluate(() => JSON.parse(JSON.stringify(window.__wubl.project)));
  const [page, partition] = await Promise.all([
    session.app.waitForEvent('window', { timeout: 15000 }),
    session.app.evaluate(async ({ BrowserWindow }) => {
      const win = new BrowserWindow({
        show: false,
        webPreferences: { partition: 'persist:flow-live', sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      await win.loadURL('about:blank');
      return win.webContents.session.storagePath;
    }),
  ]);
  const url = new URL('/flow-seed', session.page.url());
  await page.route(url.href, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(url.href);
  await page.evaluate(project => new Promise((resolve, reject) => {
    const open = indexedDB.open('wubl', 1);
    open.onerror = () => reject(open.error);
    open.onupgradeneeded = () => open.result.createObjectStore('projects');
    open.onsuccess = () => {
      const tx = open.result.transaction('projects', 'readwrite');
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.objectStore('projects').add(project, 'current');
    };
  }), song);
  await page.close();
  return { partition, port: Number(url.port) };
}

async function mixedRack(page) {
  await ready(page, 4);
  const rack = await page.evaluate(() => {
    const s = window.__wubl;
    return s.project.tracks.slice(0, 2).flatMap(t => [t.instrument, ...t.effects]).map(ref => ({
      id: ref.id, kind: ref.kind, stored: ref.pin, running: s.studio.deviceInfo(ref.id).pin,
    }));
  });
  assert.deepEqual(rack.map(d => d.kind), ['acid', 'fx-saturate', 'acid', 'fx-saturate']);
  assert.deepEqual(rack.map(d => d.stored.projection), ['wasm', 'iframe', 'iframe', 'wasm']);
  for (const ref of rack) {
    assert.equal(ref.stored.protocol, 'flow');
    assert.match(ref.stored.hash, /^[0-9a-f]{64}$/);
    assert.deepEqual(ref.running, ref.stored);
  }
  return rack;
}

// Mirror the focus click and Space sequence sent to the Live guest. Arm
// the mixer first so the first attack cannot be lost to automation latency.
async function capture({ page, info: { viewport: [width, height] } }) {
  await page.mouse.click(width / 2, height / 2);
  const pending = await page.evaluateHandle(() => {
    const s = window.__wubl;
    const before = s.studio.audio.diagnostics.callbacks;
    const blocks = s.studio.health().map(d => d.blocks);
    return { before, blocks, request: s.studio.listen(3, null) };
  });
  await page.keyboard.press('Space');
  const result = await pending.evaluate(async ({ before, blocks, request }) => {
    const s = window.__wubl;
    const { pcm, missingFrames } = await request;
    const playing = s.playing;
    const callbacks = s.studio.audio.diagnostics.callbacks - before;
    const advanced = s.studio.health().map((d, i) => d.blocks - blocks[i]);
    return { callbacks, advanced, playing, missingFrames, pcm: new Uint8Array(pcm.buffer).toBase64() };
  });
  await pending.dispose();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !window.__wubl.playing);
  return result;
}

async function confirmSeed(seed, expected) {
  const profile = profileDir();
  let reopened;
  try {
    installFlowProfile(profile, seed);
    reopened = await launch('desktop', { simulated: true, profile });
    assert.deepEqual(await mixedRack(reopened.page), expected);
    const { pcm, ...report } = await capture(reopened);
    assert.equal(report.playing, true);
    assert.ok(report.callbacks > 0);
    assert.equal(report.missingFrames, 0);
    assert.equal(report.advanced.length, 4);
    assert.ok(report.advanced.every(n => n > 0));
    const data = Buffer.from(pcm, 'base64');
    const signal = flowSignal(new Float32Array(data.buffer, data.byteOffset, data.length / 4), 48000);
    assert.deepEqual(reopened.errors, []);
    return { ...report, signal };
  } finally {
    await reopened?.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const profile = profileDir();
try {
  const session = await launch('desktop', { simulated: true, profile });
  const result = { version: session.version, ...session.info };
  let fixture;
  try {
    await ready(session.page, 16);
    result.routes = await routes(session.page);
    await writePattern(session.page);
    result.mixed = await mixedRack(session.page);
    fixture = await stageProject(session);
    assert.deepEqual(session.errors, []);
  } finally {
    await session.close();
  }
  assert.equal(realpathSync(fixture.partition), join(realpathSync(profile), 'Partitions', 'flow-live'));
  const seed = flowProfile(fixture.partition, fixture.port);
  result.reopened = await confirmSeed(seed, result.mixed);
  const dir = resolve(process.env.WUBL_EVIDENCE || 'test-results/native', 'desktop');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify(result, null, 2));
  writeFileSync(join(dir, 'flow-live.json'), JSON.stringify(seed));
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
