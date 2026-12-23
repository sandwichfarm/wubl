import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, _electron as electron, firefox } from 'playwright';
import { serve } from '../../../apps/desktop/server.cjs';
import { observeStudio } from '../../e2e/fixtures/static-probe.mjs';

// The same disposable origin is reopened by three different processes. Block DNS and
// non-loopback traffic even during Electron's first navigation, before Playwright attaches.
const flags = [
  '--mute-audio', '--use-mock-keychain', '--password-store=basic',
  '--autoplay-policy=no-user-gesture-required', '--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=127.0.0.1',
];

async function browser(root, profile, engine) {
  const files = await serve(join(root, 'apps/studio/dist'), profile);
  let context;
  async function close() {
    try { await context?.close(); } finally { files.close(); }
  }
  try {
    const driver = { chromium, firefox }[engine];
    context = await driver.launchPersistentContext(profile, {
      headless: true, viewport: { width: 1440, height: 900 }, serviceWorkers: 'block',
      ...(engine === 'firefox' ? { firefoxUserPrefs: { 'media.volume_scale': '0.0' } } : { args: flags }),
    });
    await context.addInitScript(observeStudio);
    const page = context.pages()[0] ?? await context.newPage();
    return { page, origin: files.origin, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function desktop(root, profile) {
  const paths = pathToFileURL(join(root, 'apps/desktop/paths.mjs'));
  const { executable } = await import(paths.href);
  const app = await electron.launch({
    executablePath: executable, chromiumSandbox: true,
    args: [...flags, '--user-data-dir=' + profile],
    env: { ...process.env, WUBL_TEST_CLOCK: '1', WUBL_TEST_HIDDEN: '1' },
  });
  try {
    const page = await app.firstWindow();
    const props = await app.evaluate(({ app, BrowserWindow }) => ({
      hidden: !BrowserWindow.getAllWindows()[0].isVisible(), profile: app.getPath('userData'),
    }));
    assert.ok(props.hidden);
    assert.equal(realpathSync(props.profile), realpathSync(profile));
    const port = await readFile(join(profile, 'studio-port'), 'utf8');
    return { page, origin: 'http://127.0.0.1:' + port, close: () => app.close() };
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function boot({ page, origin }, platform) {
  page.setDefaultTimeout(30_000);
  const failures = [];
  page.on('pageerror', error => failures.push(error.stack ?? error.message));
  const context = page.context();
  await context.routeWebSocket('**/*', ws => {
    failures.push('Unexpected WebSocket in an offline profile');
    return ws.close();
  });
  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (['blob:', 'data:'].includes(url.protocol)) return route.continue();
    if (url.origin === origin && ['GET', 'HEAD'].includes(request.method())) return route.continue();
    failures.push('Unexpected ' + request.method() + ' to ' + url.origin);
    return route.abort();
  });
  if (platform === 'web') {
    await page.goto(origin + '/');
    // AudioContext exists before the worklet connects. Give the activation
    // gesture to the live graph, including on a fresh Firefox profile.
    await page.waitForFunction(() => window.__staticProof.muted ||
      window.__wubl?.status?.startsWith('could not start audio:'));
    await page.keyboard.press('Shift');
  }
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s?.audioError || s?.status?.startsWith('could not start audio:') ||
      (s?.audioRunning && s.saveState === 'saved' && s.devices.length > 0);
  }).catch(async error => {
    const state = await page.evaluate(() => {
      const s = window.__wubl;
      return { running: s?.audioRunning, context: s?.studio.ctx?.state, saved: s?.saveState, status: s?.status };
    });
    throw new Error('Studio startup failed ' + JSON.stringify({ state, failures }), { cause: error });
  });
  const result = await page.evaluate(() => {
    const s = window.__wubl;
    const wasm = performance.getEntriesByType('resource').filter(r => r.name.endsWith('.wasm')).length;
    const error = s.audioError || (s.status?.startsWith('could not start audio:') && s.status);
    return { error, native: !!s.studio.audio?.native, driver: s.studio.audio?.driver, wasm };
  });
  assert.ok(!result.error, result.error);
  assert.equal(result.native, platform === 'desktop');
  if (result.native) assert.equal(result.driver, 'simulated');
  else assert.ok(await page.evaluate(() => window.__staticProof.muted));
  assert.equal(new URL(page.url()).origin, origin);
  return { origin, failures, wasm: result.wasm };
}

export async function visit({ platform, root, profile, ported, engine }, run) {
  await mkdir(profile, { recursive: true });
  const session = await (platform === 'web' ? browser(root, profile, engine) : desktop(root, profile));
  try {
    const { failures, origin, wasm } = await boot(session, platform);
    if (ported) assert.ok(wasm > 0, 'No Wasm loaded by the candidate studio');
    else assert.equal(wasm, 0, 'Expected a pre-port reference build');
    const data = await run(session.page);
    assert.deepEqual(failures, []);
    return { origin, wasm, ...data };
  } finally {
    await session.close();
  }
}
