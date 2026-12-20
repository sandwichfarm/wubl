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

export async function withStudio(run) {
  const server = await startPreview();
  try {
    const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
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
