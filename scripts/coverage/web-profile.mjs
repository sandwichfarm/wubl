// Profile every V8 isolate using DevTools. No counters or debug hooks enter the studio code.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../../apps/desktop/server.cjs';
import { ready, starter, exportScene } from '../../apps/desktop/test/session.mjs';
import { pageScripts } from './web-frame-targets.mjs';

const detailed = { callCount: true, detailed: true };

// Chrome can return a worker's first coverage delta before scriptParsed.
// Keep that delta private to the target and script until the digest arrives.
// Script ids repeat across workers, and subsequent samples reset V8's counts.
function childCapture(realm, profiles, blobs) {
  const hashes = new Map(), pending = new Map();
  function parsed({ scriptId, hash }) {
    hashes.set(scriptId, hash);
    if (!pending.has(scriptId) || !hash) return;
    const result = pending.get(scriptId).map(script => ({ ...script, hash }));
    pending.delete(scriptId);
    profiles.push({ realm, result });
  }
  function measured(scripts, activation) {
    const result = [];
    for (const sample of scripts) {
      const script = activation ? { ...sample, activation: true } : sample;
      const { scriptId, url } = script;
      const hash = hashes.get(scriptId);
      if (hash || !/^https?:/.test(url) && !(blobs && url.startsWith('blob:'))) result.push({ ...script, hash });
      else {
        if (!pending.has(scriptId)) pending.set(scriptId, []);
        pending.get(scriptId).push(script);
      }
    }
    if (result.length) profiles.push({ realm, result });
  }
  function verify(errors) {
    for (const [id, scripts] of pending) {
      errors.push(new Error('Missing digest for ' + realm + ' script ' + id + ' at ' + scripts[0].url));
    }
    pending.clear();
  }
  return { realm, pending, parsed, measured, verify };
}

// Playwright exposes a CDP session for the page. A child worker or AudioWorklet
// needs its own profiler and may disappear before the page finishes exporting.
export async function watchChildren(cdp, profiles, { blobs = false } = {}) {
  const sessions = new Map();
  const active = new Set();
  const waiting = new Map();
  const errors = [];
  let serial = 0;
  async function send(sessionId, method, params = {}) {
    const id = ++serial;
    const message = JSON.stringify({ id, method, params });
    const ack = Promise.withResolvers();
    waiting.set(id, { sessionId, method, resolve: ack.resolve });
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
    const { id, result, error, method, params } = JSON.parse(message);
    const session = sessions.get(sessionId);
    if (error) errors.push(Error(error.message));
    if (method === 'Debugger.scriptParsed') session?.parsed(params);
    const request = waiting.get(id);
    if (result?.result?.length) session?.measured(result.result, request?.method === 'Profiler.getBestEffortCoverage');
    request?.resolve();
  });
  cdp.on('Target.detachedFromTarget', ({ sessionId }) => {
    sessions.get(sessionId)?.verify(errors);
    sessions.delete(sessionId);
    active.delete(sessionId);
    for (const request of waiting.values()) if (request.sessionId === sessionId) request.resolve();
  });
  cdp.on('Target.attachedToTarget', async ({ sessionId, targetInfo }) => {
    sessions.set(sessionId, childCapture(targetInfo.type, profiles, blobs));
    await send(sessionId, 'Debugger.enable');
    await send(sessionId, 'Profiler.enable');
    // Playwright may already have resumed the new worker. Preserve first
    // activation for identity only. Line credit still requires block counters.
    const startup = blobs && targetInfo.type === 'worker' ? send(sessionId, 'Profiler.getBestEffortCoverage') : undefined;
    // Queue these in order, without a debugger round trip between the two.
    await Promise.all([startup, send(sessionId, 'Profiler.startPreciseCoverage', detailed)]);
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
    for (const id of active) if (sessions.get(id).realm === 'worker') void snapshot(id);
  }, 100).unref();
  return async (stop = true) => {
    if (stop) clearInterval(timer);
    await Promise.all(Array.from(active, snapshot));
    if (stop) {
      // Give a final scriptParsed notification a protocol round trip. A
      // missing identity after that or on detach invalidates the run.
      const incomplete = [...active].filter(id => sessions.get(id).pending.size);
      await Promise.all(incomplete.map(snapshot));
      for (const capture of sessions.values()) capture.verify(errors);
    }
    if (errors.length) throw new AggregateError(errors, 'Worker profiling failed');
  };
}

export async function observePage(cdp) {
  const describe = pageScripts(cdp);
  await cdp.send('Debugger.enable');
  await cdp.send('Profiler.enable');
  return async () => {
    const { result } = await cdp.send('Profiler.takePreciseCoverage');
    return result.map(describe);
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

// A stopped transport deliberately drops hidden views. Switch both editors
// while the starter plays so the outgoing scroll handlers run in Studio.
async function retainedEditors(page) {
  const original = await page.evaluate(() => window.__wubl.preset);
  const show = async (preset, selector) => {
    await page.evaluate(name => window.__wubl.usePreset(name), preset);
    await page.locator(selector + ':visible').first().waitFor();
    assert(await page.evaluate(() => window.__wubl.playing), 'Editor switch interrupted playback');
  };
  await show('ARRANGE', '.tlwrap');
  await show('MIX', '.centrehost .mix');
  const mixer = await page.locator('.centrehost .mix:visible').elementHandle();
  await show('ARRANGE', '.tlwrap');
  assert(await mixer.evaluate(node => node.isConnected && node.hidden && node.inert), 'Inactive mixer was not retained');
  await show('MIX', '.centrehost .mix');
  assert(await mixer.isVisible(), 'The retained mixer did not return');
  await page.evaluate(name => window.__wubl.usePreset(name), original);
}

async function play(page, origin, query = '') {
  const profiles = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  const cdp = await page.context().newCDPSession(page);
  const sample = await observePage(cdp);
  await cdp.send('Profiler.startPreciseCoverage', detailed);
  const finish = await watchChildren(cdp, profiles);
  try {
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.goto(origin + '/' + query);
    await ready(page, 16);
    await starter(page);
    await page.evaluate(() => window.__wubl.launchScene(1));
    await page.waitForFunction(() => {
      const state = window.__wubl;
      return state.playing && state.tick > 0 && Math.max(...state.meters.master) > 0.01;
    });
    if (!query) await retainedEditors(page);
    let route;
    if (query) {
      const sink = new URLSearchParams(query).get('sink') === 'worker';
      if (sink) await page.waitForFunction(() => window.__wubl.studio.routingDiagnostics.sinkBlocks > 0);
      route = await page.evaluate(() => window.__wubl.studio.routingDiagnostics);
      assert.equal(route.sinkBlocks > 0, sink);
      assert.equal(route.sinkErrors, 0);
      assert.equal(route.sinkWorkerFailures, 0);
    }
    const { sha, bytes } = await exportScene(page);
    const inputSamples = await virtualInput(page);
    profiles.push({ realm: 'page', result: await sample() });
    if (errors.length) throw new AggregateError(errors, 'Studio failed under coverage');
    return { profiles, recording: { sha, bytes, inputSamples, route } };
  } finally {
    await finish();
  }
}

const routes = [
  ['sinkWorker', '?sink=worker', 'main'],
  ['runtimeWorker', '?kehto=worker', 'worker'],
  ['combinedWorker', '?sink=worker&kehto=worker', 'worker'],
  ['runtimeFallback', '?sink=worker&kehto=worker', 'main'],
  ['sinkControlFallback', '?sink=worker&kehto=worker', 'worker', 'wubl-sink-control'],
  ['deviceControlFallback', '?sink=worker&kehto=worker', 'main', 'wubl-device-control'],
];

function interruptWorkerSetup({ control, main }) {
  const Worker = window.Worker;
  let interrupted = false;
  window.Worker = class extends Worker {
    constructor(url, options) {
      const combined = options?.name === 'wubl-runtime-sink';
      if ((combined && !control) || (interrupted && main && !options?.name)) {
        throw new DOMException('Worker blocked by host policy', 'SecurityError');
      }
      super(url, options);
      if (!combined) return;
      this.postMessage = (message, ...args) => {
        if (message?.t === 'media-port' && message.name === control) {
          interrupted = true;
          throw new DOMException('Control port transfer failed', 'DataCloneError');
        }
        super.postMessage(message, ...args);
      };
    }
  };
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
    const options = { viewport: { width: 1440, height: 900 } };
    const page = await browser.newPage(options);
    const result = await play(page, server.origin);
    await page.close();
    // FLOW supports both runtime placements. Exercise the failure fallback
    // separately so silent fallback cannot make a requested worker look healthy.
    for (const [name, query, expected, control] of routes) {
      const session = await browser.newPage(options);
      const main = expected === 'main' && query.includes('kehto=worker');
      if (main || control) await session.addInitScript(interruptWorkerSetup, { control, main });
      const warnings = [];
      session.on('console', message => {
        if (message.type() === 'warning') warnings.push(message.text());
      });
      const worker = await play(session, server.origin, query).catch(cause => {
        throw new Error(`${name} playback failed. ${warnings.join('\n')}`, { cause });
      });
      assert.equal(worker.recording.route.runtime, expected, name);
      assert.equal(warnings.some(text => text.includes('using main runtime')), main, name);
      assert.equal(warnings.some(text => text.includes('trying independent sink')), !!control, name);
      assert.equal(worker.recording.sha, result.recording.sha, 'Sink placement changed exported audio');
      result.profiles.push(...worker.profiles);
      result.recording[name] = worker.recording;
      await session.close();
    }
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
