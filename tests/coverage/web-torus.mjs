// Additional controls on the live instrument. The separate Torus journey
// verifies playback, sequence editing, undo and restoration across reloads.
import assert from 'node:assert/strict';
import { phone, shelves, shortcuts } from './web-torus-gestures.mjs';

const snapshot = frame => frame.evaluate(() => window.__torus.snapshotSetup());
const canvas = frame => frame.locator('.stage-root > canvas');

async function pinch(frame) {
  // Both fingers move in the same frame so the result is independent of the
  // animation rate of the software renderer. Exercise the DOM input handlers.
  const result = await canvas(frame).evaluate(surface => {
    const stage = window.__torus;
    const before = { pan: stage.getPan(), roll: stage.getRoll(), zoom: stage.getZoom() };
    const x = innerWidth / 2, y = innerHeight / 2;
    const touch = (type, id, dx, dy) => surface.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerType: 'touch', pointerId: id, clientX: x + dx, clientY: y + dy,
    }));
    touch('pointerdown', 1, -60, 0);
    touch('pointerdown', 2, 60, 0);
    touch('pointermove', 1, -90, -50);
    touch('pointermove', 2, 90, -10);
    touch('pointerup', 2, 90, -10);
    touch('pointerup', 1, -90, -50);
    return { before, pan: stage.getPan(), roll: stage.getRoll(), zoom: stage.getZoom() };
  });
  assert(result.pan > result.before.pan, 'Moving the pair upwards lifts the ring');
  assert(result.roll < result.before.roll, 'A clockwise twist lowers the right edge');
  assert(result.zoom < result.before.zoom, 'Spreading the pair moves the camera closer');
}

async function audition(page, frame) {
  const button = name => frame.getByTestId(name);
  assert.equal(await snapshot(frame), null);
  await button('voice-harp').click();
  await button('voice-organ').click();
  assert.equal(await button('voice-organ').getAttribute('aria-pressed'), 'true');
  await button('add-sphere').click();
  await frame.waitForFunction(() => window.__torus.containment().length === 1);
  assert.equal((await snapshot(frame)).probes[0].instrument, 'organ');
  await page.waitForFunction(() => window.__wubl.selectedTrack.instrument.params.voice === 5);
  const object = button('power-0');
  await object.click();
  await frame.waitForFunction(() => !window.__torus.snapshotSetup().probes[0].on);
  await object.click();
  await frame.waitForFunction(() => window.__torus.snapshotSetup().probes[0].on);
  await object.dispatchEvent('wheel', { deltaY: 100 });
  const volume = button('volume-slider').getByRole('slider');
  assert.equal(await volume.inputValue(), '0.75');
  await volume.fill('0.37');
  await frame.waitForFunction(() => window.__torus.snapshotSetup().probes[0].volume === 0.37);
  await volume.press('Escape');
  await volume.waitFor({ state: 'detached' });
}

async function glassGesture(frame, action) {
  // A probe is moving. Sample its projection and deliver the initial pointer
  // in one animation frame instead of relying on fixed screen coordinates.
  await canvas(frame).evaluate((surface, action) => {
    const stage = window.__torus;
    const probe = action === 'rim' ? null : stage.probeScreen()[0];
    const point = (type, clientX, clientY) => surface.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerType: 'touch', pointerId: 7, clientX, clientY,
    }));
    if (probe) point('pointerdown', probe.x, probe.y);
    if (action === 'hold') return;
    if (action === 'remove') {
      point('pointermove', 1, 1);
      point('pointerup', 1, 1);
      return;
    }
    const { left, width, top, height } = stage.getBounds();
    for (const fraction of [0.2, 0.8, 0.1, 0.9, 0.3, 0.7]) {
      const dx = left + fraction * width, dy = top + height / 2;
      if (probe && Math.hypot(probe.x - dx, probe.y - dy) < 10) continue;
      if (!stage.shellAt(dx, dy)) continue;
      if (!probe) {
        point('pointerdown', dx, dy);
        point('pointermove', dx + 15, dy + 10);
        point('pointermove', dx + 35, dy + 20);
        point('pointerup', dx + 35, dy + 20);
        return;
      }
      point('pointermove', dx, dy);
      if (action !== 'drag') point('pointerup', dx, dy);
      return;
    }
    throw Error('Could not find a second point on the glass');
  }, action);
}

async function deleteWhileDragging(frame) {
  // A keyboard delete can arrive between dragging a shape onto the glass
  // and lifting the finger. Releasing must not leave a pin in the vacant slot.
  await frame.waitForFunction(() => window.__torus.probeScreen().length === 1);
  await glassGesture(frame, 'drag');
  await frame.getByTestId('unpin-selected').waitFor();
  await frame.getByTestId('recenter').press('Delete');
  await frame.waitForFunction(() => window.__torus.getBodies().length === 0);
  await canvas(frame).dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch' });
  await frame.waitForFunction(() => window.__torus.probeScreen().length === 0);
  await frame.getByTestId('add-box').click();
  await frame.waitForFunction(() => window.__torus.getNotes()[0]?.length > 0);
  const [probe] = (await snapshot(frame)).probes;
  assert.equal(probe.shape, 'box');
  assert.equal(probe.pinned, false);
}

async function pinAndRetune(frame) {
  await glassGesture(frame, 'pin');
  await frame.getByTestId('unpin-selected').waitFor();
  assert.equal((await snapshot(frame)).probes[0].pinned, true);
  await glassGesture(frame, 'hold');
  const menu = frame.getByTestId('voice-menu-bass');
  await menu.waitFor();
  await canvas(frame).dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch' });
  await menu.click();
  const probe = (await snapshot(frame)).probes[0];
  assert.equal(probe.instrument, 'bass');
  assert.equal(probe.pinned, true, 'Changing the voice preserves the pin');
  assert.equal(probe.volume, 0.37);
}

async function sound(page, frame) {
  const button = name => frame.getByTestId(name);
  await button('info').click();
  await button('info-tab-guide').click();
  for (const mode of ['off', 'inside', 'wide']) {
    await button('info-spatial-' + mode).click();
    assert.equal(await frame.evaluate(() => window.__torus.getSpatialMode()), mode);
  }
  await button('info-tab-advanced').click();
  await button('tuning-slider').fill('438');
  await button('tuning-nudge-p0_5').click();
  assert.equal((await snapshot(frame)).a4Hz, 438.5);
  await button('eq-preset-deep-sub').click();
  await shelves(frame);
  await button('eq-bypass').click();
  assert.equal((await snapshot(frame)).eq.enabled, false);
  const eq = { lowGain: -3, lowFreq: 144, midGain: 4, midFreq: 1240, midQ: 2, highGain: -1, highFreq: 7600 };
  for (const [param, value] of Object.entries(eq)) {
    const id = param.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    await button('eq-' + id).fill(String(value));
  }
  assert.deepEqual((await snapshot(frame)).eq, { ...eq, enabled: true });
  await page.waitForFunction(() => {
    const p = window.__wubl.selectedTrack.instrument.params;
    return p.lowGain === -3 && p.midGain === 4 && p.highGain === -1 && p.a4 === 438.5;
  });
  await button('adv-reset-all').click();
  const reset = await snapshot(frame);
  assert.equal(reset.a4Hz, 432);
  assert.deepEqual([reset.eq.lowGain, reset.eq.midGain, reset.eq.highGain], [0, 0, 0]);
  assert(await button('adv-reset-all').isDisabled());
}

async function encoders(page, frame) {
  // Edits can also arrive from the host. A parameter message must reach the
  // selected shape without changing the saved pin or volume.
  await page.evaluate(() => {
    const state = window.__wubl;
    const { id } = state.selectedTrack.instrument;
    for (const [param, value] of Object.entries({ voice: 11, space: 2, chord: 2, grid: 14, lowGain: -5 })) {
      state.setParam(id, param, value);
    }
  });
  await frame.waitForFunction(() => {
    const t = window.__torus;
    const saved = t.snapshotSetup();
    return t.getMerge() === 2 && t.getSpatialMode() === 'off' && t.getEq().lowGain === -5
      && saved.detail === 14 && saved.probes[0].instrument === 'choir';
  });
  const [probe] = (await snapshot(frame)).probes;
  assert(probe.pinned);
  assert.equal(probe.volume, 0.37);
}

async function managePresets(page, frame) {
  const button = name => frame.getByTestId(name);
  await button('info-tab-presets').click();
  await button('presets-more-popular').click();
  assert.equal(await button('presets-more-popular-list').locator('button').count(), 5);
  await button('preset-tier-foundations').click();
  assert.equal(await button('presets-catalog').locator('.preset-list button').count(), 5);
  await button('save-preset-open').click();
  await button('save-preset-name').fill('Pinned bass');
  await button('save-preset-desc').fill('One quiet sphere');
  await button('save-preset-submit').click();
  await page.waitForFunction(() => window.__wubl.selectedTrack.instrument.state?.includes('One quiet sphere'));
  // Recall the saved ID from the host after changing the live shape. A
  // personal preset must restore its own pin, voice and level.
  const saved = await page.evaluate(() => JSON.parse(window.__wubl.selectedTrack.instrument.state).presets[0]);
  await frame.getByLabel('Close', { exact: true }).click();
  await button('remove-selected').click();
  await frame.waitForFunction(() => !window.__torus.snapshotSetup());
  await frame.evaluate(id => window.__torus.applyPreset(id), saved.id);
  await frame.waitForFunction(() => window.__torus.snapshotSetup()?.probes.length === 1);
  const [restored] = (await snapshot(frame)).probes;
  assert.deepEqual([restored.instrument, restored.volume, restored.pinned], ['bass', 0.37, true]);
  await button('preset-current').click();
  await frame.getByRole('button', { name: 'Delete saved preset Pinned bass' }).click();
  await page.waitForFunction(() => {
    const state = JSON.parse(window.__wubl.selectedTrack.instrument.state);
    return state.presets.length === 0 && state.active === null && state.setup.probes.length === 1;
  });
  await frame.getByLabel('Close', { exact: true }).click();
}

async function camera(frame) {
  const zoom = () => frame.evaluate(() => window.__torus.getZoom());
  const initial = await zoom();
  const key = name => frame.getByTestId('recenter').press(name);
  await key('=');
  assert(await zoom() < initial);
  await key('-');
  assert(Math.abs(await zoom() - initial) < 0.01);
  await canvas(frame).dispatchEvent('wheel', { deltaMode: 1, deltaY: -2 });
  assert(await zoom() < initial);
  const pose = await frame.evaluate(() => window.__torus.getPose());
  await glassGesture(frame, 'rim');
  assert.notDeepEqual(await frame.evaluate(() => window.__torus.getPose()), pose);
  await key('ArrowRight');
  await key('ArrowLeft');
  await pinch(frame);
  // Supply an orientation sample through the stage's simulator. No motion
  // permission or device is needed for the gravity and recenter checks.
  const before = await frame.evaluate(() => window.__torus.getGravity());
  await frame.evaluate(() => window.__torus.applyOrient(32, 18, 90));
  assert.notDeepEqual(await frame.evaluate(() => window.__torus.getGravity()), before);
  await key('0');
  await frame.waitForFunction(() => {
    const t = window.__torus;
    return Math.abs(t.getZoom() - t.getFitZoom()) < 0.05;
  });
}

async function openStage(page, instance) {
  await page.evaluate(id => window.__wubl.openWindow(id), instance);
  const iframe = page.locator('iframe[data-instance="' + instance + '"]');
  const frame = await (await iframe.elementHandle()).contentFrame();
  await frame.waitForFunction(() => window.__torus?.ready && window.__torus.getBounds()?.width > 400);
  return frame;
}

async function motion(page, frame) {
  const toggle = () => frame.getByTestId('gyro-toggle').click();
  const allow = () => page.getByRole('button', { name: 'Allow tilt' }).click();
  assert.equal(await frame.evaluate(() => typeof window.motionAccess), 'undefined');
  await toggle();
  await page.getByRole('dialog', { name: 'Share tilt with Torus?' }).press('Escape');
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'off');
  await toggle();
  await allow();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'denied');
  await frame.getByText('Motion access is turned off in your browser settings.').waitFor();
  await page.evaluate(() => { window.motionAccess = 'granted'; });
  await toggle();
  await allow();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'on');
  // Motion is the fallback until the first orientation reading. A relative
  // reading then takes precedence over absolute events from the same frame.
  await page.evaluate(() => window.dispatchEvent(new DeviceMotionEvent('devicemotion', {
    accelerationIncludingGravity: { x: 0, y: 0, z: 9.2 },
  })));
  await frame.waitForFunction(() => Math.abs(window.__torus.getGravity().z) > 7);
  await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {
    beta: 90, gamma: 0, absolute: true,
  })));
  await frame.waitForFunction(() => Math.abs(window.__torus.getGravity().z) < 2);
  await page.evaluate(() => {
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 0, gamma: 0 }));
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { beta: 90, gamma: 0 }));
  });
  await frame.waitForFunction(() => window.__torus.getGravity().z < -7);
  await toggle();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'off');
  assert.deepEqual(await frame.evaluate(() => window.__torus.getGravity()), { x: 0, y: -9.2, z: 0 });
}

async function touch(page) {
  // Use a fresh browser context so the simulated permission and motion API
  // cannot leak into the other devices, storage or the actual permission UI.
  const mobile = await page.context().browser().newPage({ hasTouch: true, viewport: { width: 1440, height: 900 } });
  const errors = [];
  mobile.on('pageerror', error => errors.push(error));
  try {
    await mobile.addInitScript(() => {
      if (window !== window.top) return;
      window.motionAccess = 'denied';
      class MotionReading extends Event {
        static async requestPermission() { return window.motionAccess; }
        constructor(name, values) {
          super(name);
          Object.assign(this, values);
        }
      }
      window.DeviceOrientationEvent = window.DeviceMotionEvent = MotionReading;
    });
    await mobile.goto(page.url());
    await mobile.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every(d => d.status === 'streaming'));
    const id = await mobile.evaluate(() => {
      const state = window.__wubl;
      state.track = 4;
      state.addDevice('torus', 4);
      return state.selectedTrack.instrument.id;
    });
    await mobile.waitForFunction(id => window.__wubl.devices.some(d => d.instanceId === id && d.status === 'streaming'), id);
    const frame = await openStage(mobile, id);
    assert.equal(await frame.evaluate(() => window.__torus.getGyroState()), 'prompt');
    await motion(mobile, frame);
    await phone(frame);
    assert.deepEqual(errors, []);
  } finally {
    await mobile.close();
  }
}

export async function exerciseTorus(page, instance) {
  const frame = await openStage(page, instance);
  await audition(page, frame);
  await pinAndRetune(frame);
  await sound(page, frame);
  await managePresets(page, frame);
  await encoders(page, frame);
  await glassGesture(frame, 'remove');
  assert.equal(await snapshot(frame), null);
  // Removal updates the model immediately. Wait for the next placement to
  // retire its pickable mesh before using the glass to turn the camera.
  await frame.waitForFunction(() => window.__torus.probeScreen().length === 0);
  const tilt = frame.getByTestId('gyro-toggle');
  assert.equal(await tilt.getAttribute('aria-pressed'), 'false');
  assert.match(await tilt.getAttribute('aria-label'), /tap to enable tilt/);
  await camera(frame);
  assert.equal(await tilt.getAttribute('aria-pressed'), 'true');
  await shortcuts(frame);
  await deleteWhileDragging(frame);
  await page.getByLabel('Close torus', { exact: true }).click();
  await touch(page);
}
