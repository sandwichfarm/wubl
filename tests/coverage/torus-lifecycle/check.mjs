import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mergeScriptCovs } from '@bcoe/v8-coverage';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { transformWithOxc } from 'vite';
import torus from '../../../devices/torus/build.mjs';

// Keep TSX statement locations consistent with Vitest's source inventory.
// The standalone esbuild transform can map an else-if onto the previous line.
const surfaceJsx = {
  name: 'surface-jsx',
  setup(builder) {
    builder.onLoad({ filter: /\.tsx$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8');
      const { code, map } = await transformWithOxc(source, path, { sourcemap: true, lang: 'tsx' });
      assert.equal(map.sourcesContent[0], source);
      const trace = Buffer.from(JSON.stringify(map)).toString('base64');
      return { loader: 'js', contents: code + '\n//# sourceMappingURL=data:application/json;base64,' + trace };
    });
  },
};

async function bundle(root) {
  const { outputFiles } = await build({
    absWorkingDir: root,
    entryPoints: ['tests/coverage/torus-lifecycle/mount.mjs'],
    nodePaths: [join(root, 'devices/torus/node_modules')],
    outdir: 'tests/coverage/torus-lifecycle', write: false, bundle: true, format: 'iife',
    target: 'es2022', sourcemap: 'external', legalComments: 'none', plugins: [surfaceJsx, torus],
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const js = outputFiles.find(file => file.path.endsWith('.js'));
  const css = outputFiles.find(file => file.path.endsWith('.css'));
  const map = outputFiles.find(file => file.path.endsWith('.js.map'));
  return { path: js.path, sourceMap: JSON.parse(map.text), code: js.text, css: css.text };
}

async function pullPastRim(page) {
  // Continue a drag beyond the projected silhouette. When the original point
  // can no longer follow the pointer, the ring must still turn with the hand.
  const { x, y } = await page.evaluate(() => {
    const stage = window.__torus;
    stage.zoomBy(-1.5);
    const bounds = stage.getBounds();
    const y = bounds.top + bounds.height / 2;
    for (let x = bounds.right; x > bounds.left; x -= 2) {
      if (stage.shellAt(x, y)) return { x, y };
    }
    throw Error('No visible rim');
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 54, y);
  const start = await page.evaluate(() => window.__torus.getSpin().yaw);
  await page.mouse.move(x + 86, y);
  const end = await page.evaluate(() => window.__torus.getSpin().yaw);
  await page.mouse.up();
  assert(Math.sin(end - start) > 0.1);
}

async function checkUnmount(page) {
  await page.waitForFunction(() => window.__torus?.ready && window.__torus.getBounds());
  await page.getByTestId('add-sphere').click();
  await page.waitForFunction(() => window.surface.saved?.setup?.probes.length === 1
    && window.__torus.getSpectrum(new Uint8Array(512)));
  assert.equal(await page.evaluate(() => window.surface.capture().bodies.length), 1);
  await page.setViewportSize({ width: 740, height: 390 });
  await page.locator('.landscape-toast.is-show').waitFor();
  // Tear down during a gesture while the landscape hint is still scheduled.
  await page.mouse.move(8, 8);
  await page.mouse.down();
  assert.equal(await page.evaluate(() => document.body.style.cursor), 'grabbing');
  const previous = await page.evaluateHandle(() => window.__torus);
  await page.evaluate(() => window.surface.unmount());
  await page.mouse.up();
  const state = await page.evaluate(stage => ({
    cursor: document.body.style.cursor, children: document.getElementById('root').childElementCount,
    active: '__torus' in window, capture: window.surface.capture(),
    analyser: stage.getSpectrum(new Uint8Array(512)),
  }), previous);
  assert.deepEqual(state, { cursor: '', children: 0, active: false, capture: null, analyser: false });
  await page.setViewportSize({ width: 390, height: 740 });
  await page.evaluate(() => window.surface.mount());
  await page.waitForFunction(() => window.__torus?.ready && window.__torus.getZoom() > 0);
  const read = () => page.evaluate(stage => ({ old: stage.getZoom(), current: window.__torus.getZoom() }), previous);
  const before = await read();
  await page.keyboard.press('=');
  const after = await read();
  assert.equal(after.old, before.old, 'The removed surface must ignore keyboard events');
  assert(after.current < before.current);
  assert.equal(await page.evaluate(() => window.surface.capture().bodies.length), 0);
  await pullPastRim(page);
  await previous.dispose();
  await page.evaluate(() => window.surface.unmount());
}

async function pressProbe(page, index) {
  const { x, y } = await page.evaluate(i => window.__torus.probeScreen()[i], index);
  const pointer = { pointerType: 'touch', pointerId: 7, clientX: x, clientY: y };
  const canvas = page.locator('.stage-root > canvas');
  await canvas.dispatchEvent('pointerdown', pointer);
  return () => canvas.dispatchEvent('pointerup', pointer);
}

async function chooseVoice(page, index, name) {
  const release = await pressProbe(page, index);
  const menu = page.getByRole('menu', { name: 'Options for the Sphere' });
  await menu.waitFor();
  await release();
  await menu.getByRole('menuitemradio', { name, exact: true }).click();
  await menu.waitFor({ state: 'detached' });
}

async function checkProbeGestures(page) {
  const probes = () => page.evaluate(() => window.__torus.snapshotSetup().probes);
  await page.evaluate(() => window.surface.failNextFlush());
  await chooseVoice(page, 0, 'Bell');
  assert(await page.evaluate(() => window.surface.flushFailed), 'The first hold must reach the failing React commit');
  assert.equal((await probes())[0].instrument, 'bell');

  // Only the hit test is supplied. The stage must copy the muted sphere,
  // switch the copy on and select it without changing the source.
  await page.getByTestId('size-down').click();
  await page.getByTestId('power-0').click();
  const [source] = await probes();
  assert.equal(source.on, false);
  assert.equal(source.scale, 0.85);
  await page.evaluate(() => window.surface.pickPlusOnce(0));
  const release = await pressProbe(page, 0);
  await release();
  await page.waitForFunction(() => window.__torus.probeScreen().length === 2);
  const [original, copy] = await probes();
  assert.deepEqual(original, source);
  assert(Number.isFinite(copy.u) && copy.u !== source.u, 'The copy starts beside the original');
  assert.deepEqual(copy, { ...source, u: copy.u, on: true });
  assert.match(await page.getByTestId('power-1').getAttribute('aria-label'), /selected \(Bell\)/);

  // Both boundaries are back to normal. A hold on the copy edits only it.
  await chooseVoice(page, 1, 'Pulse');
  assert.deepEqual(await probes(), [source, { ...copy, instrument: 'pulse' }]);
}

async function checkStaticPresets(page) {
  // The preset preview should retain both voices and their labels even when
  // the browser cannot compile the physics module.
  await page.getByTestId('preset-current').click();
  const catalog = page.getByTestId('presets-catalog');
  await catalog.getByTestId('preset-tier-all').waitFor();
  assert(await catalog.locator('.preset-dot').count() > 0);
  assert(await catalog.locator('.preset-tag').count() > 0);
  await page.getByTestId('save-preset-open').click();
  await page.getByTestId('save-preset-name').fill('Two static voices');
  await page.getByTestId('save-preset-submit').click();
  const saved = page.locator('.custom-preset-main', { hasText: 'Two static voices' });
  await saved.waitFor();
  assert.equal(await saved.locator('.preset-dot').count(), 2);
  assert(await saved.locator('.preset-tag').count() > 0);
  await page.getByTestId('info-tab-advanced').click();
  const tuning = page.getByTestId('tuning-slider');
  const before = Number(await tuning.inputValue());
  await page.getByTestId('tuning-nudge-p1').click();
  assert.equal(Number(await tuning.inputValue()), before + 1);
}

async function checkStaticStage(page) {
  // CSP may permit the component script but deny compilation of its embedded
  // physics module. The instrument should still place shapes and play notes.
  await page.waitForFunction(() => window.__torus?.ready && window.__torus.getBounds());
  await page.getByTestId('add-sphere').click();
  await page.waitForFunction(() => window.__torus.getNotes()[0]?.length === 1);
  const { before, after } = await page.evaluate(async () => {
    const stage = window.__torus;
    const before = stage.getBodies();
    stage.setDrive(1, -1);
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return { before, after: stage.getBodies() };
  });
  assert.equal(before.length, 1);
  assert.deepEqual(after, before);
  assert.equal(await page.evaluate(() => window.__torus.probeScreen().length), 1);
  await checkProbeGestures(page);
  await checkStaticPresets(page);
  await page.evaluate(() => window.surface.unmount());
}

async function measure(browser, { code, css }, check, policy = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 740 }, hasTouch: true, serviceWorkers: 'block' });
  const origin = 'http://127.0.0.1/';
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url === origin + 'mount.js') return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: code });
    if (url !== origin) return route.abort();
    return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: policy,
      body: '<!doctype html><style>' + css + '</style><div id="root"></div><script src="/mount.js"></script>' });
  });
  await page.coverage.startJSCoverage();
  await page.goto(origin);
  await check(page);
  assert.deepEqual(errors, []);
  const scripts = await page.coverage.stopJSCoverage();
  const script = scripts.find(entry => entry.url === origin + 'mount.js');
  assert(script?.source === code, 'Unexpected component fixture bytes');
  await page.close();
  return { url: script.url, scriptId: script.scriptId, functions: script.functions };
}

export async function checkTorusLifecycle(root) {
  const { path, sourceMap, code, css } = await bundle(root);
  const browser = await chromium.launch({ headless: true, args: [
    '--mute-audio', '--enable-unsafe-swiftshader', '--use-mock-keychain', '--password-store=basic',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1',
  ] });
  try {
    const regular = await measure(browser, { code, css }, checkUnmount);
    const limited = await measure(browser, { code, css }, checkStaticStage, {
      'Content-Security-Policy': "script-src 'self'",
    });
    const profile = mergeScriptCovs([regular, limited]);
    return { path, sourceMap, code, profile };
  } finally {
    await browser.close();
  }
}

if (import.meta.main) await checkTorusLifecycle(process.cwd());
