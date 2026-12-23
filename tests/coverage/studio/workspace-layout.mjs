import assert from 'node:assert/strict';
import { dismiss, download, find, finder, layoutButton, shortcut } from './workspace-commands.mjs';

const layout = page => page.evaluate(() => window.__wubl.layout);
const preset = page => page.evaluate(() => window.__wubl.preset);

async function choose(page, label) {
  await layoutButton(page).click();
  await page.getByRole('menuitem').getByText(label, { exact: true }).click();
}

async function presets(page) {
  await find(page, 'Toggle browser');
  assert.equal((await layout(page)).left.open, false);
  const mine = await layout(page);
  await choose(page, 'save current as new');
  assert.equal(await preset(page), 'MY 1');
  await choose(page, 'ARRANGE');
  assert.equal((await layout(page)).centre.view, 'timeline');
  await choose(page, 'save current as new');
  assert.equal(await preset(page), 'MY 2');
  await shortcut(page, 'Shift+Digit6');
  assert.deepEqual(await layout(page), mine);
  await shortcut(page, 'Shift+Digit4');
  assert.equal(await preset(page), 'MIX + DECK');
  await find(page, 'Layout MY 1');
  assert.deepEqual(await layout(page), mine);
  const file = await download(page, () => choose(page, 'Save layout as file'));
  assert.equal(file.name, 'wubl-layout.json');
  assert.deepEqual(JSON.parse(file.bytes), mine);
  await choose(page, 'MY 2');
  assert.equal(await preset(page), 'MY 2');
  for (const label of ['MY 2', 'MY 1']) await choose(page, 'delete ' + label);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('wubl.layouts'))), {});
  await shortcut(page, 'Shift+Digit1');
  assert.equal(await preset(page), 'COMPOSE');
}

async function finderKeys(page) {
  const box = await finder(page);
  const input = box.getByLabel('Find');
  // The preceding file picker left the pointer over the list. Keep it on the
  // input so a new option cannot receive pointerenter after a keyboard move.
  await input.hover();
  await input.fill('command number 1234567');
  await box.getByText('nothing matches').waitFor();
  await input.press('ArrowDown');
  assert.equal(await input.getAttribute('aria-activedescendant'), null);
  await input.fill('Layout');
  const choices = box.getByRole('option');
  const first = await choices.first().getAttribute('id');
  const last = await choices.last().getAttribute('id');
  assert.notEqual(first, last);
  assert.equal(await input.getAttribute('aria-activedescendant'), first);
  await input.press('ArrowUp');
  assert.equal(await input.getAttribute('aria-activedescendant'), last);
  await choices.last().focus();
  await page.keyboard.press('ArrowDown');
  const active = box.locator('[aria-selected="true"]:focus');
  assert.equal(await active.getAttribute('id'), first);
  assert.equal(await input.getAttribute('aria-activedescendant'), first);
  await dismiss(page, box);
}

async function togglePane(page, { pane, target, reopen }) {
  const pin = target.locator('.pin');
  await pin.click();
  const view = (await layout(page))[pane].view;
  assert.ok(view);
  await pin.click();
  assert.equal((await layout(page))[pane].view, null);
  await target.getByRole('button', { name: 'Collapse pane' }).click();
  assert.equal((await layout(page))[pane].open, false);
  await find(page, reopen);
  assert.equal((await layout(page))[pane].open, true);
}

async function resizeEditor(page) {
  const handle = page.getByRole('separator', { name: 'Resize editor' });
  const height = () => handle.evaluate(el => el.parentElement.offsetHeight);
  const initial = await height();
  const { x, y, height: h } = await handle.boundingBox();
  const top = y + h / 2;
  await page.mouse.move(x + 40, top);
  await page.mouse.down();
  await page.mouse.move(x + 40, top - 60, { steps: 3 });
  await page.mouse.up();
  // Moving past the released handle must leave both layout and preference alone.
  await page.mouse.move(x + 40, top - 100);
  assert.equal(await height(), initial + 60);
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.bottomH')), String(initial + 60));
}

async function sidebar(page) {
  const resize = page.getByRole('separator', { name: 'Resize sidebar' });
  const width = () => resize.evaluate(el => el.parentElement.offsetWidth);
  const before = await width();
  const { x, y, width: w } = await resize.boundingBox();
  await page.mouse.move(x + w / 2, y + 20);
  await page.mouse.down();
  await page.mouse.move(x + w / 2 - 240, y + 20, { steps: 4 });
  await page.mouse.up();
  assert.equal(await width(), before + 240);
  const saved = () => page.evaluate(() => localStorage.getItem('wubl.rightW'));
  assert.equal(await saved(), String(before + 240));
  const target = page.locator('.right > .pane');
  await target.getByRole('tab', { name: 'INSPECT' }).click();
  assert.equal((await layout(page)).right.view, 'inspect');
  await resize.dblclick();
  assert.equal(await saved(), null);
  assert.equal(await width(), before);
  await find(page, 'Sidebar: SURFACE');
  assert.equal((await layout(page)).right.view, 'surface');
  await target.locator('.pin').click();
  await togglePane(page, { pane: 'right', target, reopen: 'Toggle sidebar' });
}

export async function workspaceLayout(page) {
  await finderKeys(page);
  await presets(page);
  await togglePane(page, { pane: 'bottom', target: page.locator('.bottom > .pane'), reopen: 'Toggle editor' });
  await resizeEditor(page);
  await find(page, 'Maximise editor');
  assert.equal((await layout(page)).bottom.max, true);
  await page.getByRole('button', { name: 'Restore pane' }).waitFor();
  await shortcut(page, 'Escape');
  assert.equal((await layout(page)).bottom.max, false);
  await sidebar(page);
}
