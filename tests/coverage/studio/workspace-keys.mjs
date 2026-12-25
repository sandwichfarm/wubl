import assert from 'node:assert/strict';
import { context, dismiss, download, find, layoutButton, shortcut } from './workspace-commands.mjs';

async function copySong(page) {
  const project = await page.evaluate(() => JSON.stringify(window.__wubl.project));
  const copy = () => find(page, 'Copy song to clipboard');
  await copy();
  await page.getByText(/^song copied: paste it/).waitFor();
  assert.equal(await page.evaluate(() => window.scratch.text), project);
  await page.evaluate(() => {
    window.scratch.write = navigator.clipboard.writeText;
    navigator.clipboard.writeText = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  });
  const { name, bytes } = await download(page, copy);
  assert.match(name, /\.wubl\.json$/);
  assert.equal(JSON.parse(bytes).name, JSON.parse(project).name);
  await page.getByText('the clipboard is blocked: downloaded the file instead', { exact: true }).waitFor();
  await page.evaluate(() => { navigator.clipboard.writeText = window.scratch.write; });
}

async function selection(page) {
  await find(page, 'Agent: conversations');
  await page.locator('[data-conv-page]').waitFor();
  await find(page, 'Agent: connections');
  await page.locator('[data-conn-page]').waitFor();
  await find(page, 'Agent: new conversation');
  const log = page.getByRole('log');
  const chosen = await log.locator('p').first().evaluate(p => {
    getSelection().selectAllChildren(p);
    return p.textContent;
  });
  assert.ok(chosen);
  // A contextmenu event preserves the selected passage even in a headless browser.
  await layoutButton(page).dispatchEvent('contextmenu', { clientX: 80, clientY: 40 });
  const popup = page.locator('[data-context-menu]');
  await popup.getByText('Copy', { exact: true }).click();
  assert.equal(await page.evaluate(() => window.scratch.text), chosen);

  await context(page, layoutButton(page), 'Find a command');
  const box = page.getByRole('dialog', { name: 'Find' });
  const field = box.getByLabel('Find');
  await field.fill('preset');
  await context(page, field, 'Select all');
  assert.deepEqual(await field.evaluate(e => [e.selectionStart, e.selectionEnd]), [0, 6]);
  await field.dispatchEvent('contextmenu', { clientX: 100, clientY: 100 });
  await popup.getByText('Paste', { exact: true }).click();
  assert.equal(await field.inputValue(), chosen);
  await page.evaluate(() => {
    window.wublEdit = { run: async action => {
      window.scratch.denied = action;
      throw new Error('Editing unavailable');
    } };
  });
  await context(page, field, 'Paste');
  assert.equal(await page.evaluate(() => window.scratch.denied), 'paste');
  assert.match(await page.evaluate(() => window.__wubl.status), /could not paste: use/);
  assert.equal(await field.inputValue(), chosen);
  await page.evaluate(() => { delete window.wublEdit; });
  await dismiss(page, box);
}

async function globalMenu(page) {
  await context(page, layoutButton(page), 'Keyboard help');
  await dismiss(page, page.getByRole('dialog', { name: 'Keyboard' }));
  const popup = page.locator('[data-context-menu]');
  await layoutButton(page).click({ button: 'right' });
  await popup.waitFor();
  await page.keyboard.press('ArrowUp');
  assert.match(await popup.locator(':focus').innerText(), /^Settings/);
  await page.keyboard.press('Enter');
  await dismiss(page, page.getByRole('dialog', { name: 'Settings' }));
  await layoutButton(page).click({ button: 'right' });
  await popup.waitFor();
  await page.keyboard.press('2');
  await popup.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.__wubl.layout.centre.view), 'timeline');
}

async function header(page) {
  const values = () => page.evaluate(() => {
    const { project: { bpm, swing }, velocity } = window.__wubl;
    return { BPM: bpm, SWING: swing, VEL: velocity };
  });
  for (const [label, typed, value, fine, reset] of [
    ['BPM', '123.5', 123.5, 123.6, 120],
    ['SWING', '21%', 0.21, 0.22, 0],
    ['VEL', '65', 0.65, 0.66, 0.8],
  ]) {
    const button = page.getByRole('button', { name: new RegExp('^' + label + ' ') });
    await button.click();
    const input = page.getByRole('textbox', { name: label, exact: true });
    await input.fill(typed);
    await input.press('Enter');
    assert.equal((await values())[label], value);
    await button.press('Shift+ArrowUp');
    assert.equal((await values())[label], fine);
    await button.dblclick();
    assert.equal((await values())[label], reset);
  }
  const quantum = () => page.evaluate(() => window.__wubl.project.launchQuantum);
  const launch = page.getByRole('button', { name: /^LAUNCH / });
  await launch.click();
  await page.waitForFunction(() => window.__wubl.project.launchQuantum === 7680);
  await launch.press('ArrowUp');
  assert.equal(await quantum(), 15360);
  await launch.dblclick();
  assert.equal(await quantum(), 3840);
  await context(page, layoutButton(page), 'Undo');
  assert.equal(await quantum(), 15360);
  await context(page, layoutButton(page), 'Redo');
  assert.equal(await quantum(), 3840);
}

async function turn(page, key, arrow) {
  await page.keyboard.down(key);
  await page.keyboard.press(arrow);
  await page.keyboard.up(key);
}

async function encoders(page) {
  await page.evaluate(() => window.__wubl.select({ track: 1, module: 0, page: 0 }));
  await find(page, 'Editor: DECK');
  await turn(page, 'q', 'ArrowUp');
  await turn(page, 'w', 'Shift+ArrowDown');
  const mix = await page.evaluate(() => {
    const { volume, pan } = window.__wubl.selectedTrack;
    return { volume, pan };
  });
  assert.deepEqual(mix, { volume: -7, pan: -0.01 });
  const read = () => page.evaluate(() => window.__wubl.selectedDevice.params);
  const before = await read();
  await turn(page, 'e', 'ArrowUp');
  const instrument = await read();
  assert.notDeepEqual(instrument, before);
  await find(page, 'Editor: AUTO');
  assert.equal(await page.evaluate(() => window.__wubl.layout.bottom.view), null);
  await turn(page, 'q', 'ArrowDown');
  assert.notDeepEqual(await read(), instrument);
  await find(page, 'Sidebar: BRIEF');
  await shortcut(page, 'Tab');
  assert.equal(await page.evaluate(() => window.__wubl.page), 1);
  await shortcut(page, 'Shift+Tab');
  assert.equal(await page.evaluate(() => window.__wubl.page), 0);
  assert.equal(await page.evaluate(() => window.__wubl.meters.peaks[1]), 0);
  await page.keyboard.down('z');
  try {
    await page.waitForFunction(() => window.__wubl.meters.peaks[1] > 0);
  } finally {
    await page.keyboard.up('z');
  }
}

export async function workspaceKeys(page) {
  await shortcut(page, 'Shift+Slash');
  await dismiss(page, page.getByRole('dialog', { name: 'Keyboard', exact: true }));
  await copySong(page);
  await selection(page);
  await globalMenu(page);
  await header(page);
  await shortcut(page, 'Shift+Digit1');
  await shortcut(page, 'Backquote');
  assert.equal(await page.evaluate(() => window.__wubl.focus), 'bottom');
  const keyboard = () => page.evaluate(() => [window.__wubl.octave, window.__wubl.velocity]);
  const [octave, velocity] = await keyboard();
  await shortcut(page, '[');
  await shortcut(page, '-');
  assert.deepEqual(await keyboard(), [octave - 1, velocity - 0.05]);
  await shortcut(page, ']');
  await shortcut(page, '=');
  assert.deepEqual(await keyboard(), [octave, velocity]);
  await encoders(page);
}
