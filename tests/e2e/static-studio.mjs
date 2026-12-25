// After pnpm build, run node tests/e2e/static-studio.mjs.
// WUBL_ENGINES=chromium,firefox,webkit checks all three Playwright browsers.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportScene, ready, starter } from '../../apps/desktop/test/session.mjs';
import { distribution } from './fixtures/static-distribution.mjs';
import { standaloneHost } from './fixtures/standalone-host.mjs';
import { holdBindings, launchBrowser, observeStudio } from './fixtures/static-probe.mjs';

const dist = resolve(process.env.DIST || fileURLToPath(new URL('../../apps/studio/dist', import.meta.url)));
// Starter groove, scene 2, reference build 7023da45137667b2fc06129a4b33eb51a95f6f21.
const reference = '40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce';

// Check each library by an export that is unique to it. This also distinguishes
// the engine from community and publication bindings in combined builds.
const calls = [
  'metergrid_anchors', 'planner_next', 'rendercursor_block_frames', 'clean_license',
  'slow_share', 'editwriter_musician', 'gainmatrix_create', 'header_error',
];

function startupModules(host) {
  const modules = new Set();
  // The starter song loads the sample library but does not edit a sample.
  for (const name of [...calls, 'audio_bars']) {
    const matches = host.modules.filter(asset => asset.exports.includes(name));
    assert.equal(matches.length, 1, 'Expected one Wasm implementation of ' + name);
    modules.add(matches[0]);
  }
  return [...modules].map(asset => ({ ...asset, watch: calls.filter(name => asset.exports.includes(name)) }));
}

async function wake(page, devices) {
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.keyboard.press('Shift');
  await ready(page, devices);
  const state = await page.evaluate(() => ({
    driver: window.__wubl.studio.audio.driver,
    running: window.__wubl.studio.ctx.state,
    error: window.__wubl.audioError,
    isolated: crossOriginIsolated,
    controlled: !!navigator.serviceWorker?.controller,
    bridge: typeof window.wublAudio,
    masks: Array.from(document.querySelectorAll('iframe[data-instance]'), frame => frame.sandbox.value),
  }));
  assert.deepEqual(state, {
    driver: 'AudioWorklet', running: 'running', error: '', isolated: false,
    controlled: false, bridge: 'undefined', masks: Array(devices).fill('allow-scripts'),
  });
  const frame = await page.locator('iframe[data-instance]').first().elementHandle();
  const guest = await (await frame.contentFrame()).evaluate(() => {
    try { return [self.origin, !!parent.document]; } catch (error) { return [self.origin, error.name]; }
  });
  assert.deepEqual(guest, ['null', 'SecurityError']);
}

async function play(page) {
  await page.evaluate(() => window.__wubl.launchScene(1));
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s.playing && s.tracks[0].slot === 1 && Math.max(...s.meters.master) > 0.01;
  });
  const start = await page.evaluate(() => window.__wubl.studio.audibleFrame);
  await page.waitForFunction(frame => window.__wubl.studio.audibleFrame > frame + 48000, start);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !window.__wubl.playing);
}

async function render(page) {
  const wav = await exportScene(page);
  assert.equal(wav.bytes, 6_329_848);
  assert.equal(wav.sha, reference);
  return wav;
}

async function offlineSignInMenu(page, host) {
  await page.locator('[data-nostr-signin-open]').first().click();
  for (const id of ['key', 'readonly']) {
    await page.locator(`[data-nostr-adapter="${id}"]`).waitFor({ timeout: 5000 });
  }
  await page.locator('[data-nostr-close]').click();
  await page.locator('[data-nostr-signin]').waitFor({ state: 'hidden' });
  for (const name of ['check_header', 'verifyPublication']) {
    const asset = host.modules.find(m => m.exports.includes(name));
    assert.ok(asset, 'Expected Wasm implementation of ' + name);
    assert.ok(!host.downloads.has(asset.url), 'Signed-out studio downloaded ' + asset.url);
  }
}

async function editAndSave(page) {
  const { before, edited, saving } = await page.evaluate(() => {
    const s = window.__wubl;
    const before = s.project.bpm;
    s.setBpm(137.25);
    return { before, edited: s.project.bpm, saving: s.saveState };
  });
  assert.notEqual(before, 137.25);
  assert.equal(edited, 137.25);
  assert.equal(saving, 'pending');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await page.evaluate(() => window.__wubl.project.bpm), before);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await page.evaluate(() => window.__wubl.project.bpm), edited);
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('ControlOrMeta+Shift+s'),
  ]);
  const name = download.suggestedFilename();
  assert.match(name, /\.wubl\.json$/);
  const file = { name, mimeType: 'application/json', buffer: await readFile(await download.path()) };
  return { file, saved: await page.evaluate(() => window.__wubl.project) };
}

async function reopen(page, saved, file) {
  await page.reload();
  await wake(page, 7);
  assert.deepEqual(await page.evaluate(() => window.__wubl.project), saved);
  // Change the visible song again to distinguish the file from the IndexedDB copy.
  await page.evaluate(() => window.__wubl.setBpm(100));
  assert.equal(await page.evaluate(() => window.__wubl.project.bpm), 100);
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles(file);
  await page.waitForFunction(bpm => window.__wubl.project.bpm === bpm, saved.bpm);
  await ready(page, 7);
  assert.deepEqual(await page.evaluate(() => window.__wubl.project.tracks), saved.tracks);
}

function mixerModule(host) {
  const matches = host.modules.filter(m => /\/mixer-[^/]+\.wasm$/.test(m.url));
  assert.equal(matches.length, 1, 'Expected one Web mixer');
  return matches[0];
}

function assertRust(host, report) {
  for (const asset of host.modules.filter(m => m.url.includes('_bg-'))) {
    assert.equal(asset.named, process.env.WUBL_WASM_NAMES === '1', 'Rust function names in ' + asset.url);
  }
  for (const asset of startupModules(host)) {
    assert.ok(report.wasm.includes(asset.url), 'Missing Rust asset ' + asset.url);
  }
  const mixer = mixerModule(host);
  assert.ok(report.wasm.includes(mixer.url) && mixer.exports.includes('process'), 'Rust mixer asset');
  const { mixer: passed, ready, peak, clock, muted, errors, calls } = report.proof;
  assert.deepEqual(passed, mixer.exports);
  assert.deepEqual(ready, { t: 'ready', engine: 'rust', version: 1 });
  assert.ok(muted && peak > 0.01 && clock > 48000 && errors === 0, 'Live Rust mixer');
  if (report.base === '/app/') {
    for (const asset of startupModules(host)) {
      for (const name of asset.watch) assert.equal(calls[name], asset.url, 'Executed ' + name + ' from ' + asset.url);
    }
    assert.ok(report.liveBlocks > 0, 'Rust planner advanced during playback');
    assert.ok(report.exportBlocks > 0, 'Rust planner advanced during offline export');
  }
}

// Read the packed instrument for the first time after disconnecting. Its
// identity must still cover every byte of the standalone guest, including Wasm.
async function offlineTorus(page) {
  const { actual, expected } = await page.evaluate(async () => {
    const { html, hash } = await window.__wubl.moduleBytes('torus');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html));
    const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    return { actual, expected: hash };
  });
  assert.equal(actual, expected, 'Torus bytes changed during browser startup');
  return actual;
}

function olderBrowser() {
  if (self !== top) return;
  Reflect.deleteProperty(Uint8Array, 'fromBase64');
  Reflect.deleteProperty(Uint8Array.prototype, 'toBase64');
  Reflect.deleteProperty(window, 'DecompressionStream');
}

async function journey(context, host, report) {
  await host.fence(context);
  const modules = startupModules(host);
  const downloads = [...modules, mixerModule(host)];
  if (report.base === '/app/') {
    await context.addInitScript(holdBindings, downloads.map(m => m.url));
    await context.addInitScript(olderBrowser);
  }
  await context.addInitScript(observeStudio, report.base === '/app/' ? modules : []);
  const page = await context.newPage();
  page.on('pageerror', error => report.errors.push(error.message));
  await page.goto(host.url);
  await wake(page, 16);
  if (report.base === '/app/') {
    report.lateBindings = await page.evaluate(() => window.__lateBindings);
    assert.deepEqual(report.lateBindings, [], 'All startup bindings must start fetching before the first reply');
    assert.deepEqual(await page.evaluate(() => window.__afterHead), [], 'Begin both downloads while parsing the head');
  }
  await starter(page);
  // Give the header its normal idle turn to check for a remembered account.
  await page.evaluate(() => new Promise(resolve => {
    if (window.requestIdleCallback) window.requestIdleCallback(() => resolve(), { timeout: 3000 });
    else setTimeout(resolve, 1500);
  }));
  // Load the lazily imported render worker once, then disconnect even from
  // the file host while playing, exporting again, editing and saving.
  report.first = await render(page);
  await context.setOffline(true);
  const requests = host.requests;
  const plans = () => page.evaluate(() => window.__staticProof.plans);
  const before = await plans();
  await play(page);
  const after = await plans();
  report.offline = await render(page);
  report.torusHash = await offlineTorus(page);
  if (report.base === '/app/') {
    report.liveBlocks = after - before;
    report.exportBlocks = await plans() - after;
  }
  const { file, saved } = await editAndSave(page);
  await offlineSignInMenu(page, host);
  report.offlineSignInMenu = true;
  report.proof = await page.evaluate(() => window.__staticProof);
  assert.ok(report.proof.shared.includes('wubl-render'), 'Render worker must request the compiled engine');
  for (const asset of downloads) assert.equal(host.downloads.get(asset.url), 1, 'Duplicate download ' + asset.url);
  assert.deepEqual(report.proof.rendered, [report.first.bytes, report.offline.bytes]);
  assert.equal(host.requests, requests, 'Nothing reached the file host while disconnected');
  await context.setOffline(false);
  await reopen(page, saved, file);
  report.reopened = { file: file.name, bpm: saved.bpm };
}

async function check(browser, engine, base) {
  const host = await distribution(dist, base);
  const report = { engine, version: browser.version(), base, errors: [], denied: host.denied };
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', proxy: host.proxy,
    });
    try {
      await journey(context, host, report);
    } catch (error) {
      const [page] = context.pages();
      if (page) report.failure = await page.evaluate(() => ({
        audio: window.__wubl?.audioError,
        context: window.__wubl?.studio.ctx?.state,
        time: window.__wubl?.studio.ctx?.currentTime,
        frame: window.__wubl?.studio.audibleFrame,
        status: window.__wubl?.status,
        devices: window.__wubl?.devices.map(d => [d.kind, d.status]),
        proof: window.__staticProof,
      })).catch(reason => reason.message);
      throw error;
    } finally { await context.close(); }
    assert.deepEqual(host.denied, []);
    assert.deepEqual(report.errors, []);
    report.files = host.served.size;
    report.wasm = await host.verifyWasm();
    assertRust(host, report);
    report.passed = true;
  } finally {
    host.close();
    console.log(JSON.stringify(report));
  }
}

// Interrupt both requests before any module can observe the failures.
// The engine fetches again during initialization. The mixer waits for RETRY.
async function recoverDownloads(browser) {
  const host = await distribution(dist, '/app/');
  let page;
  try {
    page = await browser.newPage({
      viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', proxy: host.proxy,
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await host.fence(page.context());
    await page.addInitScript(observeStudio, []);
    const engine = startupModules(host)[0].url;
    const mixer = mixerModule(host).url;
    await page.addInitScript(paths => {
      if (self !== top || sessionStorage.getItem('tried')) return;
      sessionStorage.setItem('tried', 'yes');
      const first = new Set(paths);
      const request = window.fetch;
      window.fetch = (input, options) => {
        const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
        if (first.delete(path)) return Promise.reject(new TypeError('Interrupted startup download'));
        return request(input, options);
      };
    }, [engine, mixer]);
    await page.goto(host.url);
    const retry = page.locator('[data-audio-off]');
    await retry.waitFor();
    assert.match(await retry.getAttribute('title'), /Interrupted startup download/);
    assert.equal(host.downloads.get(engine), 1);
    assert.ok(!host.downloads.has(mixer));
    // RETRY reloads the document on the Web backend.
    await Promise.all([page.waitForEvent('framenavigated', frame => frame === page.mainFrame()), retry.click()]);
    await wake(page, 16);
    assert.equal(host.downloads.get(mixer), 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(host.denied, []);
  } finally {
    host.close();
    await page?.close();
  }
}

const failures = [];
for (const engine of (process.env.WUBL_ENGINES || 'chromium').split(',').map(s => s.trim())) {
  const browser = await launchBrowser(engine);
  try {
    try { await standaloneHost(browser); }
    catch (error) { failures.push(new Error(engine + ' standalone guest', { cause: error })); }
    try { await recoverDownloads(browser); }
    catch (error) { failures.push(new Error(engine + ' interrupted downloads', { cause: error })); }
    for (const base of ['/app/', '/']) {
      try { await check(browser, engine, base); }
      catch (error) { failures.push(new Error(engine + ' ' + base, { cause: error })); }
    }
  } finally {
    await browser.close();
  }
}
if (failures.length) throw new AggregateError(failures, 'Static studio parity failed');
