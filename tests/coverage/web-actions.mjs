// A single candidate run for web-cdp.mjs. The separate before/after command
// keeps its clean, uninstrumented profiles and full checkpoint comparisons.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';
import { PARITY } from '../../apps/studio/src/agent/parity.ts';
import { observeStudio } from '../e2e/fixtures/static-probe.mjs';
import { replayActions } from '../parity/actions/replay.mjs';
import { sourceTone } from '../parity/actions/samples.mjs';

async function openStudio(browser, failures) {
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
  await page.goto(previewOrigin);
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.__wubl.audioRunning && window.__wubl.saveState === 'saved');
  return page;
}

async function actions(browser) {
  const failures = [];
  const page = await openStudio(browser, failures);
  const tone = await sourceTone(fileURLToPath(new URL('../../', import.meta.url)));
  const result = await replayActions(page, { platform: 'web', ported: true, tone });
  assert.equal(new URL(page.url()).origin, previewOrigin);
  assert.deepEqual(failures, []);
  const accepted = new Set(result.steps.flatMap(step => step.kind === 'denial' ? [] : step.rows));
  const missing = PARITY.filter((_, i) => !accepted.has(i + 1)).map(row => row.action);
  assert.deepEqual(missing, ['Sign in or out with ChatGPT (ChatGPT plan connection, desktop app)', 'Plug in MIDI hardware']);
  console.log(JSON.stringify({ checkpoints: result.steps.length, accepted: accepted.size, tools: result.catalog.count,
    extraDenials: result.extra.length, wasmCalls: result.hits }));
}

const server = await startPreview();
try {
  const browser = await chromium.launch({ headless: true, args: [
    '--mute-audio', '--use-mock-keychain', '--password-store=basic',
    '--autoplay-policy=no-user-gesture-required', '--disable-background-networking',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=127.0.0.1',
  ] });
  try { await actions(browser); } finally { await browser.close(); }
} finally {
  await server.close();
}
