import assert from 'node:assert/strict';
import { launchBrowser } from './fixtures/static-probe.mjs';
import { visitStudio } from './fixtures/flow-studio-browser.mjs';

function streaming(page, id, projection) {
  return page.waitForFunction(([id, projection]) => {
    const info = window.__wubl.studio.deviceInfo(id);
    return info?.pin?.projection === projection && info.status === 'streaming';
  }, [id, projection]);
}

async function switchEngine(page, id, target) {
  const wasm = target === 'wasm';
  const card = page.locator('section.chain [data-drop-chain="4:0"]');
  await card.getByLabel('Bypass', { exact: true }).press('Shift+F10');
  const row = page.locator('[data-context-menu]').getByRole('group', { name: 'Engine' });
  await row.waitFor();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  const active = row.locator('button:focus');
  assert.equal(await active.getAttribute('aria-checked'), 'true');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.locator('[data-context-menu] button:focus').innerText(), 'Bypass');
  await page.keyboard.press('ArrowDown');
  assert.equal(await active.getAttribute('aria-checked'), 'true');
  await page.keyboard.press(wasm ? 'ArrowRight' : 'ArrowLeft');
  assert.equal(await active.getAttribute('aria-checked'), 'false');
  assert.equal(await active.textContent(), wasm ? 'WASM' : 'HTML');
  await page.keyboard.press(wasm ? 'Enter' : 'Space');
  await streaming(page, id, target);
}

async function addAcid(page) {
  const id = await page.evaluate(() => {
    const s = window.__wubl;
    s.usePreset('MIX');
    s.track = 4;
    s.deviceSlot = 0;
    s.addDevice('acid', 4);
    return s.selectedTrack.instrument.id;
  });
  await streaming(page, id, 'iframe');
  await switchEngine(page, id, 'wasm');
  return id;
}

async function drag(page, canvas) {
  const box = await canvas.boundingBox();
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const dx = Math.round(box.width / 8);
  const dy = Math.round(box.height / 8);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y - dy);
  await page.mouse.up();
  assert(await canvas.evaluate(c => document.activeElement === c));
  await page.waitForFunction(() => {
    const { cutoff, reso } = window.__wubl.selectedTrack.instrument.params;
    return cutoff > 420 && reso > 0.7;
  });
  const { cutoff, reso } = await page.evaluate(() => window.__wubl.selectedTrack.instrument.params);
  assert(Math.abs(cutoff - 420 * 200 ** (dx / box.width)) < 0.01);
  assert(Math.abs(reso - 0.7 - dy / box.height) < 1e-5);
  return { cutoff, reso };
}

async function controls(page) {
  const id = await addAcid(page);
  const canvas = page.locator('canvas[data-flow-surface][data-instance="' + id + '"]');
  const card = page.locator('[data-card-ui="' + id + '"]');
  const win = page.locator('[data-card-win="' + id + '"]');
  await card.click();
  await page.waitForFunction(id => window.__wubl.studio.frameOf(id)?.width === 1280, id);
  const surface = await canvas.elementHandle();
  assert.equal(await page.locator('iframe[data-instance="' + id + '"]').count(), 0);
  const { cutoff, reso } = await drag(page, canvas);
  const clock = await page.evaluate(() => window.__wubl.studio.audibleFrame);
  await page.waitForFunction(clock => window.__wubl.studio.audibleFrame >= clock + 4800, clock);
  await page.keyboard.press('Shift+ArrowDown');
  await page.waitForFunction(reso => {
    const ref = window.__wubl.selectedTrack.instrument;
    return Math.abs(ref.params.reso - reso + 0.001) < 1e-5;
  }, reso);

  // The card and window share the same running surface, with different transforms.
  const width = (await canvas.boundingBox()).width;
  await win.click();
  await page.waitForFunction(c => c.getBoundingClientRect().width === 320, surface);
  assert(await canvas.evaluate((c, surface) => c === surface, surface));
  await canvas.press('ArrowRight');
  await page.waitForFunction(cutoff => {
    const ref = window.__wubl.selectedTrack.instrument;
    return Math.abs(ref.params.cutoff - cutoff * 200 ** 0.01) < 0.01;
  }, cutoff);
  await page.getByLabel('Close acid', { exact: true }).click();
  await page.waitForFunction(([surface, width]) =>
    Math.abs(surface.getBoundingClientRect().width - width) < 0.1, [surface, width]);
  await card.click();
  await page.waitForFunction(c => c.width === 1 && c.tabIndex === -1, surface);
  const patch = await page.evaluate(() => window.__wubl.selectedTrack.instrument.params);
  await switchEngine(page, id, 'iframe');
  assert.equal(await canvas.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.__wubl.selectedTrack.instrument.params), patch);
}

const engines = process.env.WUBL_V8_SNAPSHOTS ? 'chromium' : process.env.WUBL_ENGINES || 'chromium,firefox,webkit';
for (const name of engines.split(',').map(s => s.trim())) {
  const browser = await launchBrowser(name);
  try {
    await visitStudio(browser, '/', controls);
    console.log('PASS  ' + name + ' Acid Wasm card, window, drag, keyboard and scheduled edits');
  } finally { await browser.close(); }
}
