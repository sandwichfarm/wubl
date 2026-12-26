import assert from 'node:assert/strict';
import { frameAt } from './fixtures/attached-frame.mjs';

// Emulate only the browser's permission decision. The historical UI, consent
// controls, orientation handler and fullscreen implementation are the originals.
function motionConsent() {
  if (window === top) return;
  window.choice = 'denied';
  window.requests = 0;
  function requestPermission() {
    window.requests++;
    return Promise.resolve(window.choice);
  }
  for (const sensor of [DeviceMotionEvent, DeviceOrientationEvent]) {
    Object.defineProperty(sensor, 'requestPermission', { value: requestPermission });
  }
}

async function motion(frame) {
  await frame.waitForFunction(() => window.__torus?.ready);
  const state = () => frame.evaluate(() => [window.__torus.getGyroState(), window.requests]);
  assert.deepEqual(await state(), ['prompt', 0]);
  const toggle = frame.getByTestId('gyro-toggle');
  await toggle.click();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'denied');
  assert.deepEqual(await state(), ['denied', 2]);
  await frame.evaluate(() => { window.choice = 'granted'; });
  await toggle.click();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'on');
  assert.deepEqual(await state(), ['on', 4]);
  const initial = await frame.evaluate(() => {
    const { x } = window.__torus.getGravity();
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 15, gamma: 48 }));
    return x;
  });
  await frame.waitForFunction(x => Math.abs(window.__torus.getGravity().x - x) > 0.1, initial);
  await toggle.click();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'off');
}

export async function exerciseHistoricalTorus(page) {
  const debug = await page.context().newCDPSession(page);
  await debug.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.addStyleTag({ content: 'iframe { width: 900px; height: 660px }' });
  const emulate = await page.addInitScript(motionConsent);
  try {
    await page.evaluate(() => window.openHistoricalTorus());
    const frame = await frameAt(page, page.locator('iframe[data-instance="historical"]'));
    const delegated = await frame.evaluate(() =>
      ['accelerometer', 'gyroscope', 'fullscreen'].map(key => document.featurePolicy.allowsFeature(key)));
    assert.deepEqual(delegated, [true, true, true]);
    await motion(frame);
    await frame.getByRole('button', { name: 'Enter fullscreen' }).click();
    await frame.waitForFunction(() => !!document.fullscreenElement);
    await frame.getByRole('button', { name: 'Exit fullscreen' }).click();
    await page.waitForFunction(() => !document.fullscreenElement);
  } finally {
    await page.evaluate(() => window.closeHistoricalTorus?.());
    await emulate.dispose();
    await debug.detach();
  }
}
