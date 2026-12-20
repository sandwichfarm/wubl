// Both the benchmark and the smoke test use the built Studio and an isolated browser profile.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';

// Install before any page code. WebAudio.start usually calls setSinkId('') after construction.
// Keep that path silent too. A browser without the silent sink must fail before Studio starts.
export function silentAudio() {
  const Base = window.AudioContext;
  if (!Base) return;
  class SilentContext extends Base {
    constructor(options) {
      if (!('sinkId' in Base.prototype)) throw new Error('Chromium with a silent sink is required');
      super({ ...options, sinkId: { type: 'none' } });
      if (this.sinkId?.type !== 'none') {
        void this.close();
        throw new Error('Could not create a silent AudioContext');
      }
    }
    async setSinkId() {
      if (this.sinkId?.type !== 'none') throw new Error('Unexpected non-silent sink');
    }
  }
  window.AudioContext = SilentContext;
  if ('webkitAudioContext' in window) window.webkitAudioContext = SilentContext;
}

export const launchOptions = { headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] };

export async function withStudio(run) {
  const server = await startPreview();
  try {
    const browser = await chromium.launch(launchOptions);
    try {
      return await run(browser, previewOrigin);
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}

export async function openStudio(browser, origin, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...options });
  await page.addInitScript(silentAudio);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(origin + '/?starter');
  await page.waitForFunction(() => window.__wubl?.studio.ctx?.sinkId?.type === 'none');
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s.studio.ctx.state === 'running' && s.devices.length >= 7 && s.devices.every(d => d.status === 'streaming');
  });
  await page.evaluate(() => window.__wubl.projectReady);
  async function check() {
    assert.equal(await page.evaluate(() => window.__wubl.studio.ctx.sinkId?.type), 'none');
    assert.deepEqual(errors, [], 'Studio browser errors');
  }
  await check();
  return { page, check };
}

// One bar, including overlaps, an explicit slide, an accent and a parameter lock.
export function bassline(offset = 0) {
  return [36, 36, 48, 36, 39, 43, 46, 43, 36, 48, 39, 36, 43, 36, 34, 36].map((p, i) => ({
    tick: i * 240, dur: i % 4 === 1 ? 300 : 180, pitch: p + offset, vel: i % 4 === 0 ? 1 : 0.55,
    ...(i === 6 ? { fx: [{ id: 'slide', value: 1 }] }
      : i === 9 ? { fx: [{ id: 'accent', value: 0.9 }] }
      : i === 12 ? { fx: [{ id: 'p:cutoff', value: 1800 }] } : {}),
  }));
}

export async function streaming(page, ids) {
  await page.waitForFunction(ids => ids.every(id => {
    const d = window.__wubl.devices.find(d => d.instanceId === id);
    if (d?.status === 'stopped') throw new Error(d.error || id + ' stopped');
    return d?.status === 'streaming';
  }), ids);
}
