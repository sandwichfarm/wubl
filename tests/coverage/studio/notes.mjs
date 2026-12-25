import assert from 'node:assert/strict';
import { editor, enterNotes, groupedMeter, input, keys, menu, selected } from './notes-controls.mjs';
import { groove } from './notes-groove.mjs';
import { torus } from './notes-torus.mjs';
import { tracker } from './notes-tracker.mjs';

export async function exercise(page) {
  await editor(page, 'roll', 2);
  await rollDrags(page);
  await rollKeys(page);
  await rollMenu(page);
  await clipTools(page);
  await steps(page);
  await tracker(page);
  await torus(page);
  await groove(page);
}

async function rollDrags(page) {
  const cell = page.locator('.rc[aria-label="C4 step 1"]');
  await cell.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await cell.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width * 3.5, y + height / 2, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual((await selected(page)).notes, [{ pitch: 60, tick: 0, dur: 960, vel: 0.8 }]);

  const slider = page.locator('.vlane .vb');
  const lane = await page.locator('.vlane').boundingBox();
  await slider.hover();
  await page.mouse.down();
  await page.mouse.move((await slider.boundingBox()).x, lane.y + lane.height / 4, { steps: 3 });
  await page.mouse.up();
  assert.ok(Math.abs((await selected(page)).notes[0].vel - 0.75) < 0.03);
}

async function rollKeys(page) {
  const head = page.locator('.rc.head').first();
  await head.click();
  await keys(page, 'Escape');
  assert.equal(await page.locator('.rc.sel').count(), 0);
  const initial = (await selected(page)).notes[0];
  await keys(page, 'Shift+ArrowLeft', 'Alt+ArrowDown', 'Shift+ArrowUp');
  assert.deepEqual((await selected(page)).notes[0], {
    ...initial, pitch: 61, dur: 720, vel: Math.round(initial.vel * 100 - 5) / 100,
  });
  await keys(page, 'ArrowUp', 'Shift+ArrowRight', 'Alt+ArrowUp', 'Shift+ArrowDown', 'ArrowDown');
  assert.deepEqual((await selected(page)).notes, [initial]);
  await keys(page, 'PageUp');
  assert.equal(await page.locator('.pk.c').first().textContent(), 'C6');
  await keys(page, 'PageDown', 'ArrowLeft', 'Enter', 'Shift+ArrowRight');
  assert.deepEqual((await selected(page)).notes[1], { pitch: 60, tick: 3600, dur: 240, vel: 0.8 });
  await keys(page, 'Backspace', 'ArrowRight', 'Enter', 'z');
  assert.deepEqual((await selected(page)).notes, []);
  await enterNotes(page, 'z', 'x');
  assert.deepEqual((await selected(page)).notes.map(n => [n.pitch, n.tick]), [[60, 0], [62, 960]]);
}

async function rollMenu(page) {
  const blank = page.locator('.rc[aria-label="C4 step 13"]');
  const first = page.locator('.rc[aria-label="C4 step 1 note"]');
  await menu(page, first, 'Duplicate after');
  assert.equal((await selected(page)).notes[2].tick, 960);
  await menu(page, first, '25');
  assert.equal((await selected(page)).notes[0].vel, 0.25);
  await menu(page, blank, 'Select all');
  assert.equal(await page.locator('.rc.head.sel').count(), 3);
  await menu(page, first, 'Delete');
  assert.deepEqual((await selected(page)).notes, []);

  await menu(page, blank, 'Add a note here');
  assert.equal((await selected(page)).notes[0].tick, 2880);
  await page.evaluate(() => window.__wubl.setNotes(ns => [
    { ...ns[0], tick: 239 }, { ...ns[0], tick: 1450 },
  ]));
  await menu(page, page.locator('[aria-label="C4 step 2 note"]'), 'Quantise to 1/16');
  assert.deepEqual((await selected(page)).notes.map(n => n.tick), [240, 1450]);
  await menu(page, blank, 'Quantise clip');
  assert.deepEqual((await selected(page)).notes.map(n => n.tick), [240, 1440]);
  await menu(page, blank, 'Legato');
  assert.equal((await selected(page)).notes[0].dur, 1200);
}

async function clipTools(page) {
  await page.locator('.side .mod').nth(1).click();
  assert.equal(await page.evaluate(() => window.__wubl.deviceSlot), 1);
  assert.equal(await input(page, 'Clip bars', '0'), '1');
  assert.equal(await input(page, 'Clip meter', '3/3'), '4/4');
  await input(page, 'Clip bars', '17');
  const picker = page.getByLabel('Clip page', { exact: true });
  await page.getByLabel('Next clip page').click();
  assert.equal(await picker.inputValue(), '1');
  await picker.selectOption('2');
  assert.equal(await page.getByLabel('Next clip page').isDisabled(), true);
  await page.getByLabel('Previous clip page').click();
  assert.equal(await picker.inputValue(), '1');
  await groupedMeter(page, 2);
  assert.equal(await picker.count(), 0);
}

async function steps(page) {
  await editor(page, 'steps', 0);
  await groupedMeter(page, 2);
  assert.deepEqual(await page.locator('.steps .num.beat').allTextContents(), ['1', '5', '9']);
  const kick = page.locator('.steps .step').first();
  await kick.click();
  await kick.click({ modifiers: ['Shift'] });
  assert.equal((await selected(page)).notes[0].vel, 0.45);
  await keys(page, 'Shift+Enter', 'Shift+Enter', 'Alt+ArrowDown');
  assert.equal((await selected(page)).notes[0].vel, 0.7);
  await kick.dispatchEvent('wheel', { deltaY: -1 });
  assert.equal((await selected(page)).notes[0].vel, 0.75);
  await keys(page, 'ArrowLeft', 'ArrowDown', 'Enter');
  assert.deepEqual((await selected(page)).notes[1], { pitch: 37, tick: 6480, dur: 240, vel: 0.8 });
  await keys(page, 'Delete', 'ArrowUp', 'ArrowRight', 'Alt+ArrowUp', 'z');
  assert.deepEqual((await selected(page)).notes, [{ pitch: 36, tick: 0, dur: 240, vel: 0.8 }]);
  await enterNotes(page, 'z', 'x');
  assert.deepEqual((await selected(page)).notes.map(n => [n.pitch, n.tick]), [[36, 0], [38, 240]]);
}
