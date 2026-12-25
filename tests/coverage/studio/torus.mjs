// Real Torus surfaces in the studio's sandbox. Mobile sites may have immediate
// motion readings, a permission prompt or a blocked WebGL context.
import assert from 'node:assert/strict';
import { openEditor } from './notes-controls.mjs';

export async function configure(page) {
  // Match the Torus e2e session. Replacing a demo instrument retains its
  // inserts, so the short audition would also measure the lead's delay and reverb.
  await page.addInitScript(() => {
    if (self === top) history.replaceState(history.state, '', '?starter');
  });
  const emulation = await page.context().newCDPSession(page);
  await emulation.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}

async function mount(page, track, environment) {
  const settings = await page.addInitScript(environment);
  try {
    const id = await page.evaluate(track => {
      const studio = window.__wubl;
      studio.track = track;
      const { instrument, effects } = studio.selectedTrack;
      if (instrument || effects.length) throw Error('Expected an empty Torus track');
      studio.addDevice('torus', track);
      return studio.selectedTrack.instrument.id;
    }, track);
    await page.waitForFunction(id => window.__wubl.devices.some(d =>
      d.instanceId === id && d.status === 'streaming'), id);
    await page.evaluate(id => window.__wubl.openWindow(id), id);
    const iframe = page.locator('iframe[data-instance="' + id + '"]');
    const frame = await (await iframe.elementHandle()).contentFrame();
    await frame.waitForFunction(() => window.__torus?.ready);
    return frame;
  } finally {
    await settings.dispose();
  }
}

async function fullscreen(frame) {
  const page = frame.page();
  const toggle = frame.getByTestId('fullscreen-toggle');
  // The host can expand the focused stage. No fullscreen capability goes to its child.
  assert.equal(await frame.evaluate(() => document.fullscreenEnabled), false);
  await toggle.click();
  await page.waitForFunction(() => document.fullscreenElement?.tagName === 'IFRAME');
  assert.equal(await frame.evaluate(() => document.fullscreenElement), null);
  await frame.getByRole('button', { name: 'Exit fullscreen' }).click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await frame.getByRole('button', { name: 'Enter fullscreen' }).waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
}

// The instrument handle makes both writers optional. A read-only binding
// should still let the musician adjust the local panel without altering DSP.
async function localTuning(frame) {
  const pitch = frame.getByTestId('tuning-slider');
  const bypass = frame.getByTestId('eq-bypass');
  const current = await pitch.inputValue();
  const next = current === '444' ? '440' : '444';
  const enabled = await bypass.getAttribute('aria-pressed');
  const settings = () => frame.evaluate(() => [window.__torus.getA4Hz(), window.__torus.getEq()]);
  const before = await settings();
  const original = await frame.evaluateHandle(() => {
    const handle = window.__torus;
    window.__torus = { ...handle, setA4Hz: undefined, setEq: undefined };
    return handle;
  });
  try {
    await frame.getByTestId('tuning-preset-' + next).click();
    await bypass.click();
    assert.equal(await pitch.inputValue(), next);
    assert.equal(await bypass.getAttribute('aria-pressed'), String(enabled !== 'true'));
    assert.deepEqual(await settings(), before);
    await frame.getByTestId('tuning-preset-' + current).click();
    await bypass.click();
    assert.equal(await pitch.inputValue(), current);
    assert.equal(await bypass.getAttribute('aria-pressed'), enabled);
  } finally {
    await frame.evaluate(handle => { window.__torus = handle; }, original);
    await original.dispose();
  }
}

async function browse(frame) {
  await frame.evaluate(() => window.__torus.openInfo());
  await frame.getByTestId('preset-tier-foundations').click();
  await frame.getByTestId('preset-tier-all').click();
  assert.equal(await frame.getByTestId('presets-catalog').locator('.preset-list button').count(), 20);
  await frame.getByRole('button', { name: /Tuning & EQ/ }).click();
  await frame.getByTestId('info-advanced-panel').waitFor();
  await localTuning(frame);
  const dialog = frame.getByRole('dialog', { name: 'About Torus' });
  await frame.getByTestId('tuning-slider').press('Escape');
  await dialog.waitFor({ state: 'detached' });
}

async function shapeMenu(frame, name, offset = 0) {
  // Start the hold at the moving probe's current projection in a single frame.
  const canvas = frame.locator('.stage-root > canvas');
  await canvas.evaluate((surface, offset) => {
    const [{ x, y }, other] = window.__torus.probeScreen();
    const clientX = other?.x > x ? x - offset : x + offset;
    surface.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 31, pointerType: 'touch', bubbles: true, clientX, clientY: y,
    }));
  }, offset);
  const action = frame.getByRole('menuitem', { name, exact: true });
  await action.waitFor();
  await canvas.dispatchEvent('pointerup', { pointerId: 31, pointerType: 'touch' });
  await action.press('Enter');
  await frame.getByTestId('voice-menu').waitFor({ state: 'detached' });
}

async function steer(frame) {
  const result = await frame.evaluate(async () => {
    const stage = window.__torus;
    const read = () => ({ bodies: stage.getBodies(), drone: stage.getNotes()[0], shelves: stage.getShelves() });
    const before = read();
    stage.setDrive(-2, 1);
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    stage.setDrive(0, 0);
    return { before, after: read() };
  });
  const { before, after } = result;
  assert(before.drone.length > 0);
  assert.deepEqual(after.drone, before.drone);
  assert.deepEqual(after.bodies[0], before.bodies[0], 'The pin holds the drone in the same cell');
  assert.notDeepEqual(after.bodies[1], before.bodies[1]);
  assert.deepEqual(after.shelves, before.shelves);
}

async function releaseDrone(frame) {
  await frame.evaluate(() => window.__torus.applyPreset('breath-of-fifths'));
  await frame.waitForFunction(() => {
    const stage = window.__torus;
    return stage.probeScreen().length === 2 && stage.getSceneGain() > 0.5;
  });
  const probes = () => frame.evaluate(() => window.__torus.snapshotSetup().probes);
  assert.equal((await probes())[0].pinned, true);
  await steer(frame);
  // A finger can land just beside a tiny shape at the widest zoom.
  await frame.evaluate(() => window.__torus.zoomBy(-1.5));
  await shapeMenu(frame, 'Drop free', 30);
  assert.equal((await probes())[0].pinned, false);
  await shapeMenu(frame, 'Remove shape');
  assert.deepEqual((await probes()).map(p => p.instrument), ['harp']);
}

// Exercise the guest's stage handle through the actual shell. A
// duplicated voice must retain its sound when the selected geometry changes.
async function duplicateHarp(page, frame) {
  await frame.evaluate(() => {
    const stage = window.__torus;
    stage.addLike(0);
    stage.selectShape(1, 'triangle');
    stage.setMerge(3);
  });
  await page.waitForFunction(() => {
    const { state, params } = window.__wubl.selectedTrack.instrument;
    const patch = state && JSON.parse(state);
    return params.chord === 3 && patch?.slot === 1 && patch.setup?.probes.length === 2;
  });
  const saved = await page.evaluate(() => JSON.parse(window.__wubl.selectedTrack.instrument.state).setup);
  assert.equal(saved.merge, 3);
  assert.deepEqual(saved.probes.map(p => [p.shape, p.instrument, p.volume]), [
    ['sphere', 'harp', 0.88], ['triangle', 'harp', 0.88],
  ]);
  assert.match(await frame.getByTestId('power-1').getAttribute('aria-label'), /selected \(Harp\)/);
}

async function camera(frame) {
  const control = frame.getByTestId('zoom-in');
  const initial = await frame.evaluate(() => window.__torus.getZoom());
  await control.dispatchEvent('pointerdown', { pointerType: 'touch', pointerId: 7 });
  await frame.waitForFunction(start => window.__torus.getZoom() < start * 0.75, initial);
  await control.dispatchEvent('pointercancel', { pointerType: 'touch', pointerId: 7 });
  const result = await frame.evaluate(async () => {
    const stage = window.__torus;
    const released = stage.getZoom();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const stopped = stage.getZoom();
    stage.fitView();
    const spin = stage.getSpin();
    stage.setTilt(0.1, -0.07, 0.08);
    return { released, stopped, fit: stage.getFitZoom(), actual: stage.getZoom(), spin,
      after: stage.getSpin(), pose: stage.getPose() };
  });
  assert.equal(result.stopped, result.released);
  assert.equal(result.actual, result.fit);
  assert.deepEqual(result.after, result.spin);
  assert(Math.abs(result.pose.yaw - result.spin.yaw - 0.1) < 1e-8);
  assert(Math.abs(result.pose.pitch - result.spin.pitch + 0.07) < 1e-8);
}

async function rotate(frame) {
  const host = await frame.frameElement();
  const resize = (width, height) => host.evaluate((el, [w, h]) => {
    el.style.setProperty('width', w + 'px', 'important');
    el.style.setProperty('height', h + 'px', 'important');
  }, [width, height]);
  await frame.getByTestId('preset-next').click();
  await frame.waitForFunction(() => window.__torus.getPattern() === 'pendulum');
  await frame.getByTestId('spin-lock').click();
  await frame.waitForFunction(() => window.__torus.getPattern() === 'steady');
  const portrait = frame.locator('.stage-root[data-orientation="portrait"]');
  await resize(390, 740);
  await portrait.waitFor();
  await resize(740, 390);
  await frame.locator('.landscape-toast.is-show').waitFor();
  // Returning before the reminder expires should immediately restore controls.
  await resize(390, 740);
  await portrait.waitFor();
  await frame.locator('.landscape-toast.is-show').waitFor({ state: 'detached' });
  assert.equal(await frame.getByTestId('spin-lock').getAttribute('aria-pressed'), 'false');
  assert.equal(await frame.evaluate(() => window.__torus.snapshotSetup().probes.length), 2);
  await frame.evaluate(() => window.__torus.setInstrument(1, 'pulse'));
  await frame.getByTestId('power-1').click();
  await frame.waitForFunction(() => {
    const strip = document.querySelector('[data-testid="voice-strip"]');
    return strip.scrollLeft > 0 && strip.scrollWidth - strip.clientWidth - strip.scrollLeft < 2;
  });
  assert.equal(await frame.getByTestId('voice-pulse').getAttribute('aria-pressed'), 'true');
}

function olderBrowser() {
  if (self === top) return;
  const allowed = new Promise(resolve => window.addEventListener('playbackallowed', resolve, { once: true }));
  window.AudioContext = class extends AudioContext {
    constructor(options) {
      super(options);
      window.previewSuspended = this.suspend().then(() => this.state);
    }
    async resume() {
      await allowed;
      await super.resume();
    }
  };
}

async function deferredPreview(page) {
  await page.evaluate(() => {
    delete window.DeviceOrientationEvent;
    delete window.DeviceMotionEvent;
    delete window.ondeviceorientation;
    // Keep the browser's real fullscreen implementation under the old names.
    Element.prototype.webkitRequestFullscreen = Element.prototype.requestFullscreen;
    Document.prototype.webkitExitFullscreen = Document.prototype.exitFullscreen;
    delete Element.prototype.requestFullscreen;
    delete Document.prototype.exitFullscreen;
  });
  const frame = await mount(page, 6, olderBrowser);
  // A real click creates the graph. Finish suspending it before choosing the voice.
  await fullscreen(frame);
  assert.equal(await frame.evaluate(() => window.previewSuspended), 'suspended');
  // The 260 ms audition can pass between UI repaints. Capture each post-fader report.
  const tap = await page.evaluateHandle(() => window.__wubl.studio.openLevels());
  try {
    await frame.getByTestId('voice-organ').click();
    assert.equal(await frame.evaluate(() => window.__torus.snapshotSetup()), null);
    await page.waitForFunction(tap => tap.window.strips[6] !== undefined, tap);
    assert.equal(await tap.evaluate(tap => tap.window.strips[6]), 0);
    await frame.evaluate(() => window.dispatchEvent(new Event('playbackallowed')));
    await page.waitForFunction(tap => tap.window.strips[6] > 0.005, tap);
  } finally {
    await tap.evaluate(tap => tap.close());
    await tap.dispose();
  }
  await frame.getByTestId('gyro-toggle').click();
  await frame.getByRole('status').filter({ hasText: 'Motion sensor isn’t available' }).waitFor();
  assert.equal(await frame.evaluate(() => window.__torus.getGyroState()), 'unavailable');
  await frame.getByTestId('info').click();
  const dialog = frame.getByRole('dialog', { name: 'About Torus' });
  await dialog.locator('..').dispatchEvent('click');
  await dialog.waitFor({ state: 'detached' });
  return frame;
}

async function spatialHandoff(page, frame) {
  // The clip and the live stage own separate audio graphs. Changing the host
  // encoder to match a playing clip should survive the handoff on stop.
  assert.equal(await frame.evaluate(() => window.__torus.getSpatialMode()), 'wide');
  await page.getByLabel('Close torus', { exact: true }).click();
  await openEditor(page, 'steps', 6);
  const editor = page.locator('[data-torus-editor]');
  await editor.getByLabel('Spatial', { exact: true }).selectOption('inside');
  await editor.locator('[data-torus-step="0:0"]').click();
  await editor.getByRole('button', { name: '▶ LAUNCH' }).click();
  await editor.getByRole('button', { name: 'STAGE ↗' }).click();
  await frame.waitForFunction(() => window.__torus.snapshotSetup()?.spatial === 'inside');
  const start = await page.evaluate(() => {
    const state = window.__wubl;
    state.setParam(state.selectedTrack.instrument.id, 'space', 1);
    return state.studio.audibleFrame;
  });
  await page.waitForFunction(start => window.__wubl.studio.audibleFrame > start + 9600, start);
  await page.evaluate(() => window.__wubl.togglePlay());
  await frame.waitForFunction(() => !window.__torus.snapshotSetup());
  assert.equal(await frame.evaluate(() => window.__torus.getSpatialMode()), 'inside');
}

function restrictedMotion() {
  // Simulate a webview withdrawing its permission method after a failed
  // request. A tap during that gap must leave the next retry available.
  window.motionAccess = 'prompt';
  window.DeviceMotionEvent = window.DeviceOrientationEvent = class extends Event {
    static get requestPermission() {
      if (window.motionAccess === 'missing') return undefined;
      if (window.motionAccess === 'granted') return () => Promise.resolve('granted');
      return () => {
        window.motionAccess = 'missing';
        throw new DOMException('Gesture required', 'NotAllowedError');
      };
    }
  };
}

function restrictedBrowser() {
  if (self === top) return;
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
    return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...options);
  };
  // Keep the real audio graph. Emulate a host that permits playback only
  // after a separate interaction, even when the first preset is already live.
  window.AudioContext = class extends AudioContext {
    constructor(options) {
      super(options);
      void this.suspend();
    }
    async resume() {
      if (!window.allowPlayback) throw new DOMException('Gesture required', 'NotAllowedError');
      await super.resume();
    }
  };
}

async function requestTilt(page, frame) {
  await frame.getByTestId('gyro-toggle').click();
  await page.getByRole('button', { name: 'Allow tilt' }).click();
}

async function recover(page) {
  await page.evaluate(restrictedMotion);
  const frame = await mount(page, 5, restrictedBrowser);
  assert.equal(await frame.evaluate(() => window.__torus.getBounds()), null);
  await frame.getByTestId('voice-organ').click();
  assert.equal(await frame.getByTestId('voice-organ').getAttribute('aria-pressed'), 'true');
  await frame.getByTestId('preset-next').click();
  await frame.waitForFunction(() => window.__torus.getNotes()[0]?.length === 1);
  assert.equal(await page.evaluate(() => window.motionAccess), 'prompt');
  assert.equal(await frame.evaluate(() => window.__torus.getGyroState()), 'prompt');
  await requestTilt(page, frame);
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'denied');
  assert.equal(await page.evaluate(() => window.motionAccess), 'missing');
  await requestTilt(page, frame);
  assert.equal(await frame.evaluate(() => window.__torus.getGyroState()), 'denied');
  await page.evaluate(() => { window.motionAccess = 'granted'; });
  await requestTilt(page, frame);
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'on');
  const enable = frame.getByTestId('enable-sound');
  await enable.waitFor();
  await frame.evaluate(() => { window.allowPlayback = true; });
  await enable.click();
  await enable.waitFor({ state: 'detached' });
  await page.waitForFunction(() => window.__wubl.meters.peaks[5] > 0.005);
}

export async function exercise(page) {
  await page.evaluate(() => {
    window.DeviceOrientationEvent = window.DeviceMotionEvent = class extends Event {};
  });
  const frame = await mount(page, 4, () => {
    delete window.DeviceOrientationEvent;
    delete window.DeviceMotionEvent;
  });
  assert.equal(await frame.evaluate(() => window.__torus.getGyroState()), 'prompt');
  await requestTilt(page, frame);
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'on');
  await fullscreen(frame);
  await browse(frame);
  await releaseDrone(frame);
  await duplicateHarp(page, frame);
  await frame.evaluate(() => window.__torus.applyPreset('crystal-drop'));
  await frame.waitForFunction(() => window.__torus.snapshotSetup()?.detail === 4);
  await camera(frame);
  await rotate(frame);
  await page.getByLabel('Close torus', { exact: true }).click();
  await recover(page);
  await page.getByLabel('Close torus', { exact: true }).click();
  const preview = await deferredPreview(page);
  await spatialHandoff(page, preview);
}
