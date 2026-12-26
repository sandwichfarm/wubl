// Drive the controls through the same iframe and host APIs used in the studio.
// The original OP-1 and Prism journeys also check for audio underruns.
import assert from 'node:assert/strict';
import { frameAt } from '../e2e/fixtures/attached-frame.mjs';
import { exerciseTorus } from './web-torus.mjs';
import { exercisePrism } from './web-prism.mjs';

async function screen(page, frame) {
  // A mounted canvas can still be blank while its frame is off screen.
  await frame.waitForFunction(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return false;
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 180) return true;
    }
    return false;
  }, null, { timeout: 8000 });
  const changed = await page.evaluate(() => {
    const state = window.__wubl;
    const selected = state.selectedDevice;
    const { pages, params } = state.hello(selected);
    const controls = [pages[0], ...pages.filter(page => page.name === 'SHIFT')];
    return controls.map(page => {
      const id = page.params[0];
      const spec = params.find(param => param.id === id);
      const next = spec.default === spec.max ? spec.min : spec.max;
      state.setParam(selected.id, id, next);
      return state.selectedDevice.params[id] === next;
    });
  });
  assert(changed.length > 0 && changed.every(Boolean));
}

// Dr Wave's red trace animates horizontally. An RMS/peak ratio across two
// periods distinguishes the shapes even with a changing phase and level.
async function drWave(page, frame) {
  for (const [wave, ratio] of [[99, 0.97], [0, Math.SQRT1_2], [25, 1 / Math.sqrt(3)]]) {
    await page.evaluate(wave => {
      const state = window.__wubl;
      const { id } = state.selectedDevice;
      state.setParam(id, 'filter', 0);
      state.setParam(id, 'chorus', 0);
      state.setParam(id, 'wave', wave);
    }, wave);
    await frame.waitForFunction(expected => {
      const canvas = document.querySelector('canvas');
      const scale = canvas.width / 480;
      // Ignore the encoder label. Measure the red stroke's centre per column.
      const area = canvas.getContext('2d').getImageData(20 * scale, 87 * scale, 360 * scale, 60 * scale);
      let peak = 0, squares = 0;
      for (let x = 0; x < area.width; x++) {
        let weight = 0, sum = 0;
        for (let y = 0; y < area.height; y++) {
          const red = area.data[4 * (y * area.width + x)];
          weight += red;
          sum += red * (y + 0.5);
        }
        if (!weight) return false;
        const height = Math.abs(sum / weight - area.height / 2);
        peak = Math.max(peak, height);
        squares += height * height;
      }
      return peak > 15 * scale && Math.abs(Math.sqrt(squares / area.width) / peak - expected) < 0.05;
    }, ratio, { timeout: 8000 });
  }
}

async function patch(page, frame) {
  const menu = async (control, title) => {
    await frame.locator(control).click();
    await frame.locator('.menu button').filter({ hasText: title }).first().click();
  };
  await menu('[data-role="preset"]', 'GLASS SUPERSAW');
  await page.waitForFunction(() => window.__wubl.selectedDevice.params.auni === 9);
  const tab = name => frame.locator('button[data-tab="' + name + '"]').click();
  await tab('FX');
  await tab('MATRIX');
  await menu('tr[data-slot="2"] td:nth-child(2) button', 'MACRO 1');
  await menu('tr[data-slot="2"] td:nth-child(4) button', 'FIL CUT');
  await page.waitForFunction(() => {
    const values = window.__wubl.selectedDevice.params;
    return values.x2src === 10 && values.x2dst === 21;
  });
  await tab('GLOBAL');
  await tab('OSC');
  await exercisePrism(page, frame);
}

async function equalize(page, frame) {
  // The second bell starts at 800 Hz and 0 dB on the 20 Hz–20 kHz log grid.
  const canvas = frame.locator('canvas');
  // This is the first surface after the Workbench. Let Playwright wait for
  // a stable, reachable iframe before converting graph coordinates to pixels.
  await canvas.hover();
  const box = await canvas.boundingBox();
  const x = box.x + box.width * (34 + 516 * Math.log10(800 / 20) / 3) / 560;
  const y = box.y + box.height * 144 / 280;
  await page.mouse.move(x, y);
  await frame.waitForFunction(() => document.querySelector('canvas').style.cursor === 'grab');
  await page.mouse.down();
  await page.mouse.move(x + 10, y - 25, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => window.__wubl.selectedDevice.params.p2_g > 0);
  await page.mouse.wheel(0, -50);
  await page.waitForFunction(() => window.__wubl.selectedDevice.params.p2_q > 1);
  await page.mouse.dblclick(x + 10, y - 25);
  await page.waitForFunction(() => window.__wubl.selectedDevice.params.p2_g === 0);
}

async function preset(page, frame) {
  const before = await page.evaluate(() => window.__wubl.undoCount);
  await frame.locator('button[data-preset]').nth(1).click();
  await page.waitForFunction(count => window.__wubl.undoCount > count, before);
  assert.equal(await page.evaluate(() => window.__wubl.undoCount), before + 1);
}

export async function exerciseControls(page, id, instance) {
  if (id === 'torus') return exerciseTorus(page, instance);
  const handlers = { 'fx-eq': equalize, prism: patch, bow: preset, skin: preset, piano: preset };
  const drive = id.startsWith('op1-') ? screen : handlers[id];
  if (!drive) return;
  await page.evaluate(() => window.__wubl.setLayout(layout => ({
    ...layout, bottom: { open: true, view: 'surface', max: false }, right: { open: true, view: 'params' },
  })));
  const iframe = page.locator('iframe[data-instance="' + instance + '"]');
  await iframe.waitFor({ state: 'visible' });
  const frame = await frameAt(page, iframe);
  await drive(page, frame);
  if (id === 'op1-drwave') await drWave(page, frame);
}
