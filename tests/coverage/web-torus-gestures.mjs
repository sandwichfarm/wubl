// Gestures that start in the dock, on the frequency graph and on a phone.
// Each check uses the live, sandboxed instrument mounted by web-torus.
import assert from 'node:assert/strict';

export async function shelves(frame) {
  const handles = frame.getByTestId('eq-graph').locator('svg');
  await handles.scrollIntoViewIfNeeded();
  for (const [band, fraction] of [['low', 0.18], ['high', 0.82]]) {
    const node = frame.getByTestId('eq-node-' + band);
    const pos = await handles.evaluate((svg, x) => {
      const r = svg.getBoundingClientRect();
      return { clientX: r.x + r.width * x, clientY: r.y + r.height * 0.65, pointerId: 3 };
    }, fraction);
    await node.dispatchEvent('pointerdown', pos);
    await handles.dispatchEvent('pointermove', pos);
    await handles.dispatchEvent('pointercancel', pos);
    const gain = band + 'Gain';
    await frame.waitForFunction(key => window.__torus.getEq()[key] < 0, gain);
    // A canceled pointer must stay released even if the pointer moves again.
    await handles.dispatchEvent('pointermove', { ...pos, clientY: 0 });
    assert(await frame.evaluate(key => window.__torus.getEq()[key] < 0, gain));
  }
  for (const band of ['low', 'mid', 'high']) {
    await frame.getByTestId('eq-node-' + band).dispatchEvent('dblclick');
    await frame.waitForFunction(key => window.__torus.getEq()[key] === 0, band + 'Gain');
  }
}

async function holdForVolume(frame, id) {
  const mouse = frame.page().mouse;
  const slider = frame.getByTestId('volume-slider').getByRole('slider');
  await frame.getByTestId(id).hover();
  await mouse.down();
  try {
    // Releasing before the iframe handles its long-press timer turns the hold into a tap.
    await slider.waitFor();
  } finally {
    await mouse.up();
  }
  return slider;
}

async function dock(frame) {
  const button = name => frame.getByTestId(name);
  await button('power-1').click();
  const volume = await holdForVolume(frame, 'power-1');
  assert.equal(await volume.inputValue(), '0.84');
  await volume.press('Escape');
  await volume.waitFor({ state: 'detached' });
  assert.equal(await frame.evaluate(() => window.__torus.snapshotSetup().probes[1].on), true);
  // Drag the unselected shape out of its strip. The selected shape should
  // keep its voice and volume when its index changes.
  await button('add-box').click();
  await button('power-1').click();
  await button('power-0').dragTo(frame.locator('.stage-root > canvas'), { targetPosition: { x: 220, y: 290 } });
  await frame.waitForFunction(() => window.__torus.getBodies().length === 2);
  assert.match(await button('power-0').getAttribute('aria-label'), /selected \(Kalimba\)/);
  assert.equal(await frame.evaluate(() => window.__torus.snapshotSetup().probes[0].volume), 0.84);
  await button('power-0').press('Delete');
  await frame.waitForFunction(() => window.__torus.getBodies().length === 1);
  assert.equal(await frame.evaluate(() => window.__torus.snapshotSetup().probes[0].shape), 'box');
  await button('remove-selected').click();
  await frame.waitForFunction(() => window.__torus.getBodies().length === 0);
}

async function nextVoice(frame) {
  const button = name => frame.getByTestId(name);
  // A studio encoder can select a sound before the first object is dropped.
  await frame.page().evaluate(() => {
    const state = window.__wubl;
    state.setParam(state.selectedTrack.instrument.id, 'voice', 14);
  });
  await frame.locator('[data-testid="voice-pulse"][aria-pressed="true"]').waitFor();
  await button('add-triangle').click();
  await button('size-down').click();
  await button('volume-up-0').click();
  await frame.waitForFunction(() => window.__torus.snapshotSetup()?.probes[0].volume > 0.9);
  const sound = await frame.evaluate(() => window.__torus.snapshotSetup().probes[0]);
  assert.equal(sound.instrument, 'pulse');
  assert(Math.abs(sound.scale - 0.85) < 0.001);
  assert(Math.abs(sound.volume - 0.95) < 0.001);
  const slider = await holdForVolume(frame, 'voice-glass');
  await slider.press('Escape');
  assert.equal(await frame.evaluate(() => window.__torus.snapshotSetup().probes[0].instrument), 'pulse');
  await button('remove-selected').click();
  await frame.waitForFunction(() => !window.__torus.snapshotSetup());
}

async function doubleTap(frame) {
  const canvas = frame.locator('.stage-root > canvas');
  await canvas.evaluate(surface => {
    // Both taps in the same animation frame keep this independent of GPU load.
    for (const id of [5, 6]) {
      for (const name of ['pointerdown', 'pointerup']) {
        surface.dispatchEvent(new PointerEvent(name, {
          bubbles: true, pointerId: id, pointerType: 'touch', clientX: innerWidth / 2, clientY: innerHeight / 2,
        }));
      }
    }
  });
  await frame.waitForFunction(() => window.__torus.getZoom() < 0.8 * window.__torus.getFitZoom());
  const before = await frame.evaluate(() => window.__torus.getZoom());
  await canvas.dispatchEvent('wheel', { deltaMode: 2, deltaY: 1 });
  assert(await frame.evaluate(() => window.__torus.getZoom()) > before);
  await frame.getByTestId('recenter').click();
  await frame.waitForFunction(() => Math.abs(window.__torus.getZoom() - window.__torus.getFitZoom()) < 0.04);
}

export async function shortcuts(frame) {
  const key = value => frame.getByTestId('recenter').press(value);
  await doubleTap(frame);
  await nextVoice(frame);
  // Start without any sounding shape so the first preset can fade straight in.
  await key(']');
  await frame.waitForFunction(() => window.__torus.snapshotSetup()?.detail === 4);
  assert.equal((await frame.evaluate(() => window.__torus.getBodies())).length, 1);
  await key(']');
  await frame.waitForFunction(() => window.__torus.getPattern() === 'pendulum');
  assert.deepEqual(await frame.evaluate(() => window.__torus.snapshotSetup().probes.map(p => p.instrument)), ['mallet', 'kalimba']);
  await dock(frame);
  const zoom = () => frame.evaluate(() => window.__torus.getZoom());
  await frame.getByTestId('zoom-out').press('Enter');
  const start = await zoom();
  await frame.getByTestId('zoom-in').click({ delay: 230 });
  assert(await zoom() < start * 0.78, 'Holding the zoom control continues past the initial step');
  await frame.getByTestId('preset-prev').click();
  await frame.waitForFunction(() => window.__torus.snapshotSetup()?.detail === 4);
  assert.match(await frame.getByTestId('preset-current').textContent(), /Crystal Drop/);
  assert.equal(await frame.evaluate(() => window.__torus.snapshotSetup().probes[0].instrument), 'glass');
}

export async function phone(frame) {
  // Resize only this disposable iframe's viewport. The surrounding host and
  // its other instruments keep their desktop layout and audio clocks.
  const iframe = await frame.frameElement();
  const resize = (width, height) => iframe.evaluate((el, size) => {
    el.style.setProperty('width', size.width + 'px', 'important');
    el.style.setProperty('height', size.height + 'px', 'important');
  }, { width, height });
  const stage = frame.locator('.stage-root');
  await resize(390, 740);
  await frame.locator('.stage-root[data-orientation="portrait"]').waitFor();
  await frame.getByTestId('gyro-toggle').click();
  await frame.page().getByRole('button', { name: 'Allow tilt' }).click();
  await frame.waitForFunction(() => window.__torus.getGyroState() === 'on');
  await frame.page().evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', {
    beta: 0, gamma: 0,
  })));
  await frame.getByTestId('voice-strip-right').click();
  await frame.getByTestId('voice-strip-left').click();
  await frame.waitForFunction(() => document.querySelector('[data-testid="voice-strip"]').scrollLeft <= 4);
  await frame.getByTestId('add-box').click();
  await frame.waitForFunction(() => window.__torus.getBodies().length === 1);
  await resize(740, 390);
  await frame.locator('.stage-root[data-chrome-hidden="true"]').waitFor();
  assert.equal(await stage.getAttribute('data-orientation'), 'landscape');
  const toast = frame.locator('[data-testid="landscape-toast"].is-show');
  await toast.waitFor();
  assert.match(await toast.textContent(), /Rotate upright/);
  await frame.waitForFunction(() => {
    const hint = document.querySelector('[data-testid="landscape-toast"]');
    return !hint.classList.contains('is-show') && getComputedStyle(hint).opacity === '0';
  });
  await resize(390, 740);
  await frame.locator('.stage-root[data-chrome-hidden="false"]').waitFor();
  assert.equal(await stage.getAttribute('data-orientation'), 'portrait');
  assert.equal(await frame.evaluate(() => window.__torus.snapshotSetup().probes[0].shape), 'box');
}
