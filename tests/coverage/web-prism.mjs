// Run after GLASS SUPERSAW and the MACRO 1 → FIL CUT route are selected.
import assert from 'node:assert/strict';

function expectParams(page, expected) {
  return page.waitForFunction(values => {
    const actual = window.__wubl.selectedDevice.params;
    return Object.entries(values).every(([id, value]) => actual[id] === value);
  }, expected, { timeout: 5000 });
}

async function drag(page, control, from, to, modifier) {
  const box = await control.boundingBox();
  assert(box, 'Prism control should be on screen');
  const move = ([x, y], steps) => page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps });
  await move(from, 1);
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.down();
  try {
    await move(to, 4);
  } finally {
    await page.mouse.up();
    if (modifier) await page.keyboard.up(modifier);
  }
}

async function reorder(page, frame) {
  await frame.locator('button[data-tab="FX"]').click();
  const order = () => frame.locator('.fxg .fxp').evaluateAll(panels => panels.map(p => p.dataset.fx));
  // The host can echo fx1 and fx2 in separate renders. While the slots
  // duplicate a value, Prism appends the missing effect to the end of the grid.
  const waitForPair = (first, second) => frame.locator(
    `.fxg > .fxp[data-fx="${first}"]:first-child + .fxp[data-fx="${second}"]`,
  ).waitFor({ timeout: 5000 });
  await waitForPair('CHORUS', 'DELAY');
  const original = await order();
  const chorus = frame.locator('[data-fx="CHORUS"] .grip');
  const delay = frame.locator('[data-fx="DELAY"] .grip');
  await chorus.dragTo(delay);
  await expectParams(page, { fx1: 5, fx2: 4 });
  await waitForPair('DELAY', 'CHORUS');
  assert.deepEqual(await order(), ['DELAY', 'CHORUS', ...original.slice(2)]);
  await delay.dragTo(chorus);
  await expectParams(page, { fx1: 4, fx2: 5 });
  await waitForPair('CHORUS', 'DELAY');
  assert.deepEqual(await order(), original);
  await frame.locator('button[data-tab="OSC"]').click();
}

async function menu(frame, control, title) {
  await control.click({ button: 'right' });
  await frame.locator('.menu button').filter({ hasText: title }).click();
}

async function modulation(page, frame) {
  const pitch = frame.locator('[data-param="asemi"]');
  await pitch.hover();
  await page.mouse.wheel(0, -50);
  await expectParams(page, { asemi: 1 });
  await drag(page, pitch, [0.5, 0.5], [0.5, -0.5]);
  await page.waitForFunction(() => window.__wubl.selectedDevice.params.asemi > 1);
  await menu(frame, pitch, 'RESET');
  await expectParams(page, { asemi: 0 });

  const fine = frame.locator('[data-param="afine"]');
  await fine.hover();
  await page.mouse.wheel(0, -50);
  await expectParams(page, { afine: 4 });
  await fine.dblclick();
  await expectParams(page, { afine: 0 });

  const source = frame.locator('[data-src="4"]');
  await source.dragTo(pitch);
  await expectParams(page, { x1src: 4, x1dst: 2, x1amt: 12.5, x1bi: 1 });
  await menu(frame, pitch, 'LFO 1');
  await expectParams(page, { x1src: 0, x1dst: 0, x1amt: 0, x1bi: 0 });

  const knob = frame.locator('[data-param="apos"] svg');
  await source.dragTo(knob);
  await expectParams(page, { x1src: 4, x1dst: 1, x1amt: 50, x1bi: 1 });
  await knob.locator('g path').waitFor();
  await drag(page, knob, [0.5, 0.5], [0.5, 1], 'Alt');
  await page.waitForFunction(() => window.__wubl.selectedDevice.params.x1amt < 50);
  await expectParams(page, { apos: 66.7 });
  await menu(frame, knob, 'REMOVE ALL');
  await expectParams(page, { x1src: 0, x1dst: 0, x2src: 10, x2dst: 21 });
  await drag(page, knob, [0.5, 0.5], [0.5, 0], 'Shift');
  await page.waitForFunction(() => {
    const { apos } = window.__wubl.selectedDevice.params;
    return apos > 66.7 && apos < 71;
  });
  await menu(frame, knob, 'RESET');
  await expectParams(page, { apos: 33 });
}

async function writeParams(page, params) {
  await page.evaluate(values => {
    const state = window.__wubl;
    const { id } = state.selectedDevice;
    for (const [param, value] of Object.entries(values)) {
      if (state.selectedDevice.params[param] !== value) state.setParam(id, param, value);
    }
  }, params);
}

// At 1/16 of a cycle the seven shapes have distinct levels. Look for the
// green stroke rather than a changing yellow playback cursor or node labels.
async function expectLfo(frame, level) {
  await frame.waitForFunction(value => {
    const canvas = document.querySelector('canvas[data-lfo="1"]');
    const scale = canvas.width / 380;
    const x = (10 + 360 / 16) * scale, y = (124 - value * 114) * scale;
    const { data } = canvas.getContext('2d').getImageData(x - 2, y - 2, 5, 5);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1] > 100 && data[i + 1] > 2 * data[i] && data[i + 1] > data[i + 2]) return true;
    }
    return false;
  }, level, { timeout: 5000 });
}

async function editors(page, frame) {
  // For GLASS SUPERSAW, the decay handle is at (204,33) in the 380×138
  // envelope editor. Its curve handle is halfway from the hold to decay.
  await frame.locator('[data-mod="ENV 1"]').click();
  const env = frame.locator('canvas[data-env="1"]');
  await drag(page, env, [114 / 380, 21 / 138], [114 / 380, 37 / 138]);
  await page.waitForFunction(() => window.__wubl.selectedDevice.params.e1dc < -60);
  await drag(page, env, [204 / 380, 33 / 138], [224 / 380, 45 / 138]);
  await page.waitForFunction(() => {
    const { e1d, e1s } = window.__wubl.selectedDevice.params;
    return e1d > 900 && e1s < 80;
  });

  await frame.locator('[data-mod="LFO 1"]').click();
  const lfo = frame.locator('canvas[data-lfo="1"]');
  const oscillator = frame.locator('.osc canvas').first();
  const shapes = [
    ['TRI', 0.125, 1], ['SAW UP', 0.0625, 3], ['SAW DN', 0.9375, 4], ['SQUARE', 1, 5],
    ['S&H', 0.7, 6], ['SMOOTH', 0.45, 7], ['DRAW', 0.25, 11],
  ];
  const previews = new Set();
  for (const [i, [label, level, awarp]] of shapes.entries()) {
    await writeParams(page, { awamt: 50, awarp, l1shape: i + 1 });
    await frame.locator('[data-param="l1shape"] .nm').filter({ hasText: label }).waitFor();
    await expectLfo(frame, level);
    previews.add(await oscillator.evaluate(canvas => canvas.toDataURL()));
  }
  assert.equal(previews.size, shapes.length, 'The oscillator preview should reflect its selected warp');
  // Node three is a quarter-cycle in. Shift should snap it to exactly 6/8.
  await drag(page, lfo, [100 / 380, 0.6], [100 / 380, 39 / 138], 'Shift');
  await expectParams(page, { l1n2: 75 });
  await frame.locator('[data-mod="ENV 1"]').click();
}

export async function exercisePrism(page, frame) {
  await reorder(page, frame);
  await modulation(page, frame);
  await editors(page, frame);
  await writeParams(page, { apos: 66.7, e1dc: -60, e1d: 900, e1s: 80, awarp: 0, awamt: 0, l1shape: 0, l1n2: 100 });
}
