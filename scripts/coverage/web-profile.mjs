// Profile every V8 isolate using DevTools. No counters or debug hooks enter the studio code.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../../apps/desktop/server.cjs';
import { ready, starter, exportScene } from '../../apps/desktop/test/session.mjs';

const detailed = { callCount: true, detailed: true };

// Playwright exposes a CDP session for the page. A child worker or AudioWorklet
// needs its own profiler and may disappear before the page finishes exporting.
async function watchChildren(cdp, profiles) {
  const sessions = new Map();
  const active = new Set();
  const waiting = new Map();
  const errors = [];
  let serial = 0;
  async function send(sessionId, method, params = {}) {
    const id = ++serial;
    const message = JSON.stringify({ id, method, params });
    const ack = Promise.withResolvers();
    waiting.set(id, { sessionId, resolve: ack.resolve });
    try {
      await cdp.send('Target.sendMessageToTarget', { sessionId, message });
      await ack.promise;
    } catch (error) {
      if (sessions.has(sessionId)) errors.push(error);
    } finally {
      waiting.delete(id);
    }
  }

  cdp.on('Target.receivedMessageFromTarget', ({ sessionId, message }) => {
    const { id, result, error } = JSON.parse(message);
    const realm = sessions.get(sessionId);
    if (error) errors.push(Error(error.message));
    if (realm && result?.result?.length) profiles.push({ realm, result: result.result });
    waiting.get(id)?.resolve();
  });
  cdp.on('Target.detachedFromTarget', ({ sessionId }) => {
    sessions.delete(sessionId);
    active.delete(sessionId);
    for (const request of waiting.values()) if (request.sessionId === sessionId) request.resolve();
  });
  cdp.on('Target.attachedToTarget', async ({ sessionId, targetInfo }) => {
    sessions.set(sessionId, targetInfo.type);
    await send(sessionId, 'Profiler.enable');
    await send(sessionId, 'Profiler.startPreciseCoverage', detailed);
    if (sessions.has(sessionId)) active.add(sessionId);
    await send(sessionId, 'Runtime.runIfWaitingForDebugger');
  });
  await cdp.send('Target.setAutoAttach', {
    autoAttach: true, waitForDebuggerOnStart: true, flatten: false,
    filter: [{ type: 'worker' }, { type: 'worklet' }],
  });

  // takePreciseCoverage returns deltas and resets the counters. Poll short-lived workers
  // before they are terminated. The final snapshot also collects the persistent worklet.
  const snapshot = id => send(id, 'Profiler.takePreciseCoverage');
  const timer = setInterval(() => {
    for (const id of active) if (sessions.get(id) === 'worker') void snapshot(id);
  }, 100).unref();
  return async () => {
    clearInterval(timer);
    await Promise.all(Array.from(active, snapshot));
    if (errors.length) throw new AggregateError(errors, 'Worker profiling failed');
  };
}

async function virtualInput(page) {
  return page.evaluate(async () => {
    const audio = window.__wubl.studio.audio;
    const input = Promise.withResolvers();
    await audio.arm(samples => {
      if (samples.length) input.resolve(samples.length);
    });
    const timer = setTimeout(() => input.reject(Error('Missing Chromium test microphone input')), 10000);
    try {
      return await input.promise;
    } finally {
      clearTimeout(timer);
      audio.disarm();
    }
  });
}

async function play(page, origin) {
  const profiles = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', detailed);
  const finish = await watchChildren(cdp, profiles);
  try {
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.goto(origin);
    await ready(page, 16);
    await starter(page);
    await page.evaluate(() => window.__wubl.launchScene(1));
    await page.waitForFunction(() => {
      const state = window.__wubl;
      return state.playing && state.tick > 0 && Math.max(...state.meters.master) > 0.01;
    });
    const { sha, bytes } = await exportScene(page);
    const inputSamples = await virtualInput(page);
    profiles.push({ realm: 'page', ...await cdp.send('Profiler.takePreciseCoverage') });
    if (errors.length) throw new AggregateError(errors, 'Studio failed under coverage');
    return { profiles, recording: { sha, bytes, inputSamples } };
  } finally {
    await finish();
  }
}

export async function collectProfiles(directory) {
  const profile = mkdtempSync(join(tmpdir(), 'wubl-coverage-'));
  let server, browser;
  try {
    server = await serve(directory, profile);
    browser = await chromium.launch({ headless: true, args: [
      '--mute-audio', '--autoplay-policy=no-user-gesture-required',
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const result = await play(page, server.origin);
    for (const realm of ['page', 'worker', 'worklet']) {
      assert(result.profiles.some(entry => entry.realm === realm), 'No V8 coverage for ' + realm);
    }
    return { ...result, chromium: browser.version() };
  } finally {
    await browser?.close();
    server?.close();
    rmSync(profile, { recursive: true, force: true });
  }
}
