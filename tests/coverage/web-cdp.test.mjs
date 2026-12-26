import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { chromium } from 'playwright';

// Exercise the real preload around an in-memory CDP target. Never open a browser.
async function observe(t, processor) {
  const directory = mkdtempSync(join(tmpdir(), 'wubl-cdp-'));
  const env = process.env;
  process.env = { ...env, WUBL_V8_PROCESSOR: processor ? '1' : '0', WUBL_V8_REALMS: '1', WUBL_V8_SNAPSHOTS: directory };
  const cdp = new EventEmitter(), main = [], worker = [];
  cdp.send = async (method, params) => {
    if (method !== 'Target.sendMessageToTarget') {
      main.push(method);
      return { result: [{ scriptId: '1', url: 'http://localhost:3000/assets/studio.js' }] };
    }
    const request = JSON.parse(params.message);
    worker.push(request.method);
    const reply = message => cdp.emit('Target.receivedMessageFromTarget', {
      sessionId: params.sessionId, message: JSON.stringify(message),
    });
    const script = { scriptId: '2', url: 'blob:null/processor' };
    if (request.method === 'Debugger.enable') reply({ method: 'Debugger.scriptParsed', params: { ...script, hash: 'verified' } });
    const result = request.method === 'Profiler.takePreciseCoverage' ? [script] : [];
    reply({ id: request.id, result: { result } });
  };
  const context = { route() {}, routeWebSocket() {}, newCDPSession: () => cdp };
  const page = Object.assign(new EventEmitter(), {
    context: () => context, url: () => 'http://localhost:3000/', isClosed: () => false,
    close() {}, goto() {}, reload() {}, waitForTimeout() {},
  });
  const browser = { newPage: () => page, newContext() {}, close() {} };
  t.after(async () => {
    try { await page.close(); }
    finally { process.env = env; rmSync(directory, { recursive: true, force: true }); }
  });
  t.mock.method(chromium, 'launch', async () => browser);
  // Each journey process installs its own preload exactly once.
  await import('../../scripts/coverage/web-cdp.mjs?fixture=' + encodeURIComponent(t.name));
  await (await chromium.launch()).newPage();
  function samples() {
    return readdirSync(directory).flatMap(name => JSON.parse(gunzipSync(readFileSync(join(directory, name)))));
  }
  return { cdp, page, main, worker, samples };
}

test('processor-only coverage leaves the page unprofiled and records precise worker deltas', async t => {
  const { cdp, page, main, worker, samples } = await observe(t, true);
  cdp.emit('Target.attachedToTarget', { sessionId: 'worker', targetInfo: { type: 'worker' } });
  await setImmediate();
  await page[Symbol.for('wubl.coverage.sample')]();
  assert.deepEqual(main, ['Target.setAutoAttach']);
  assert.equal(page[Symbol.for('wubl.coverage.deferSample')], undefined);
  assert.deepEqual(worker.slice(0, 6), ['Debugger.enable', 'Profiler.enable', 'Profiler.getBestEffortCoverage',
    'Profiler.startPreciseCoverage', 'Runtime.runIfWaitingForDebugger', 'Profiler.takePreciseCoverage']);
  assert.deepEqual(samples()[0], { realm: 'worker', scriptId: '2', url: 'blob:null/processor', hash: 'verified' });
});

test('the ordinary browser profiler still collects the page before and after timing checks', async t => {
  const { page, main, samples } = await observe(t, false);
  assert.equal(page.listenerCount('console'), 0);
  const resume = await page[Symbol.for('wubl.coverage.deferSample')]();
  await resume(0);
  await page.reload();
  assert.deepEqual(main, ['Debugger.enable', 'Profiler.enable', 'Target.setAutoAttach', 'Profiler.startPreciseCoverage',
    'Profiler.takePreciseCoverage', 'Profiler.stopPreciseCoverage', 'Profiler.startPreciseCoverage', 'Profiler.takePreciseCoverage']);
  assert.deepEqual(samples().map(script => script.scriptId), ['1', '1']);
});

test('only bounded processor watchdog fields enter the diagnostic log', async t => {
  const { page } = await observe(t, true);
  const warnings = [];
  t.mock.method(console, 'warn', line => warnings.push(line));
  const emit = (text, type = 'warning') => page.emit('console', { type: () => type, text: () => text });
  const acid = '[wubl] acid on track 1 stopped: no audio for 1502 ms';
  emit('prefix ' + acid);
  emit(acid + ' suffix');
  emit(acid.replace('track 1', 'track 0'));
  emit(acid.replace('track 1', 'track 33'));
  emit(acid.replace('1502', '1'.repeat(4096)));
  emit(acid.replace('acid', 'unknown'));
  emit(acid + '\n::warning::unexpected');
  emit(acid, 'log');
  emit(acid);
  emit('[wubl] fx-saturate on track 32 stopped: no audio for 123456 ms');
  assert.deepEqual(warnings, [
    '[wubl coverage] acid track 1 watchdog 1502 ms',
    '[wubl coverage] fx-saturate track 32 watchdog 123456 ms',
  ]);
});
