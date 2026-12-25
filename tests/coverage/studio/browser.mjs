import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { previewOrigin, startPreview } from '../../../apps/studio/test/preview.mjs';
import { observeStudio } from '../../e2e/fixtures/static-probe.mjs';

async function openStudio(browser, failures, configure) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page.on('pageerror', e => failures.push(e.message));
  // Page-specific routes supply the scripted model and signed module fixture.
  // Stop every other request outside this preview, including relay sockets.
  await page.context().routeWebSocket(/^wss?:/, socket => {
    failures.push('Unexpected WebSocket');
    return socket.close();
  });
  await page.context().route(/^https?:/, route => {
    const { origin } = new URL(route.request().url());
    const method = route.request().method();
    if (origin === previewOrigin && ['GET', 'HEAD'].includes(method)) return route.continue();
    failures.push(method + ' ' + origin);
    return route.abort();
  });
  await page.addInitScript(observeStudio);
  await configure?.(page);
  await page.goto(previewOrigin);
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.__wubl.audioRunning && window.__wubl.saveState === 'saved');
  return page;
}

async function checkPath(browser, { exercise, configure }) {
  const failures = [];
  const page = await openStudio(browser, failures, configure);
  try {
    await exercise(page);
    assert.equal(new URL(page.url()).origin, previewOrigin);
    assert.deepEqual(failures, []);
  } finally {
    await page.close();
  }
}

// Give each path a fresh profile and verify both navigation and background errors.
export async function checkStudio(cases) {
  const server = await startPreview();
  try {
    const browser = await chromium.launch({ headless: true, args: [
      '--mute-audio', '--use-mock-keychain', '--password-store=basic', '--enable-unsafe-swiftshader',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-networking',
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=127.0.0.1',
    ] });
    try {
      for (const path of cases) await checkPath(browser, path);
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}
