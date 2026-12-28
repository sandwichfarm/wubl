import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../../../apps/desktop/server.cjs';
import { config, launchOptions } from './fixture.mjs';

// Install before the app creates a context. Never permit a later sink selection to enable output.
export function silentAudio() {
  const Base = window.AudioContext;
  if (!Base) return;
  class SilentContext extends Base {
    constructor(options) {
      if (!('sinkId' in Base.prototype)) throw Error('A silent Chromium sink is required');
      super({ ...options, sinkId: { type: 'none' } });
      if (this.sinkId?.type !== 'none') {
        void this.close();
        throw Error('Silent AudioContext unavailable');
      }
    }
    async setSinkId() {
      if (this.sinkId?.type !== 'none') throw Error('Audio sink changed');
    }
  }
  window.AudioContext = SilentContext;
  if ('webkitAudioContext' in window) window.webkitAudioContext = SilentContext;
}

// A fresh process for every measured observation. The untimed checks may reuse
// the same process, but every Studio instance has its own private context.
export async function withStudio({ dist, workDir, signal, launch }, run) {
  mkdirSync(workDir, { recursive: true });
  const dir = mkdtempSync(join(workDir, 'acid-'));
  let server;
  try {
    server = await serve(dist, dir);
    signal.throwIfAborted();
    const session = launch ? await launch(launchOptions) : { browser:await chromium.launch(launchOptions) };
    const stop = () => void session.browser.close({ reason: 'Acid budget expired' });
    signal.addEventListener('abort', stop, { once: true });
    try {
      signal.throwIfAborted();
      return await run({ ...session, origin: server.origin });
    } finally {
      signal.removeEventListener('abort', stop);
      if (session.close) await session.close();
      else await session.browser.close();
    }
  } finally {
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function clearStarter(page, origin) {
  await page.goto(origin + '/?starter');
  await page.waitForFunction(() => window.__wubl?.studio.ctx?.sinkId?.type === 'none');
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => {
    const s = window.__wubl;
    if (s.audioError) throw Error(s.audioError);
    return s.audioRunning && s.devices.length >= 7 && s.devices.every(d => d.status === 'streaming');
  });
  await page.evaluate(async horizon => {
    const s = window.__wubl;
    await s.projectReady;
    s.studio.horizonLock = horizon;
    s.usePreset('MIX');
    s.replaceProject({
      ...s.project, bpm: 120, tracks: s.project.tracks.map(t => ({
        ...t, effects: [], instrument: null, slots: t.slots.map(() => null), pan: 0,
      })),
    });
  }, config.horizonMs);
  await page.waitForFunction(() => window.__wubl.devices.length === 0 && window.__wubl.studio.quiet.depth === 0);
}

export async function freshProfile({ browser, origin, attach, mark }, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  try {
    await context.route(/^https?:/, route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    await context.routeWebSocket(/^wss?:/, socket => socket.close());
    await context.addInitScript(silentAudio);
    const page = await context.newPage();
    await attach?.(page);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await clearStarter(page, origin);
    await mark?.('ready');
    assert.deepEqual(errors, [], 'Studio startup error');
    const build = await page.locator('script[type="module"][src]:not([async])').getAttribute('src');
    assert(build, 'Missing Studio entry');
    const result = await run(page, build);
    const state = await page.evaluate(() => {
      const st = window.__wubl.studio;
      return [st.audio.driver, st.ctx.sinkId?.type, st.ctx.sampleRate, st.ctx.state];
    });
    assert.deepEqual(state, ['AudioWorklet', 'none', config.sampleRate, 'running']);
    assert.deepEqual(errors, [], 'Studio browser error');
    return result;
  } finally {
    await context.close();
  }
}
