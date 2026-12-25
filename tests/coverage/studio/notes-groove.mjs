import assert from 'node:assert/strict';
import { keys, menu, selected, stop } from './notes-controls.mjs';

const cell = (page, track, slot) => page.locator('[data-drop-cell="' + track + ':' + slot + '"]');
const scene = (page, slot) => page.locator('[data-drop-scene="' + slot + '"]');

export async function groove(page) {
  await keys(page, '1');
  await clipMenu(page);
  await sceneMenu(page);
  await launch(page);
  await mix(page);
  await inputTargets(page);
}

async function clipMenu(page) {
  const source = cell(page, 2, 9);
  const target = cell(page, 2, 10);
  const other = cell(page, 0, 10);
  await menu(page, source, 'Copy');
  const original = await selected(page);
  await menu(page, target, 'Paste');
  const pasted = await selected(page);
  assert.notEqual(pasted.id, original.id);
  assert.deepEqual(pasted, { ...original, id: pasted.id });
  await menu(page, target, 'Cut');
  assert.equal(await selected(page), null);
  await menu(page, other, 'New clip');
  assert.deepEqual((await selected(page)).notes, []);
  await menu(page, other, 'Paste over it');
  const replaced = await selected(page);
  assert.notEqual(replaced.id, pasted.id);
  assert.deepEqual(replaced, { ...original, id: replaced.id });
  await menu(page, other, 'Edit');
  assert.equal(await page.evaluate(() => window.__wubl.focus), 'bottom');
  await menu(page, other, 'Delete');
  assert.equal(await selected(page), null);
  await target.dblclick();
  assert.equal(await page.evaluate(() => window.__wubl.focus), 'bottom');
  assert.equal((await selected(page)).lengthTicks, 3840);
  await menu(page, source, 'Place on timeline at the cue');
  const { cue, region } = await page.evaluate(() => ({
    cue: window.__wubl.cue, region: window.__wubl.selectedRegion,
  }));
  assert.deepEqual([region.slot, region.startTick, region.lengthTicks], [9, cue, original.lengthTicks]);
}

async function rename(page, value) {
  const field = page.locator('.gv').getByLabel('Rename');
  await field.fill(value);
  await field.press('Enter');
}

async function sceneMenu(page) {
  const row = scene(page, 9);
  const slot = index => page.evaluate(i => window.__wubl.project.tracks[2].slots[i]?.id, index);
  const nextId = await slot(10);
  await menu(page, row, 'Insert empty scene below');
  assert.equal(await slot(10), undefined);
  assert.equal(await slot(11), nextId);
  await menu(page, scene(page, 10), 'Delete scene');
  assert.equal(await slot(10), nextId);
  await menu(page, row, 'Rename');
  await rename(page, 'seven');
  assert.equal(await row.locator('.sn').textContent(), 'SEVEN');
  await menu(page, row, 'Place on timeline at the cue');
  const { cue, markers, lengths } = await page.evaluate(() => {
    const { cue, arrangement } = window.__wubl;
    const lengths = arrangement.lanes.flatMap(l =>
      l.filter(r => r.startTick === cue && r.slot === 9).map(r => r.lengthTicks));
    return { cue, markers: arrangement.markers, lengths };
  });
  assert.deepEqual(markers.find(m => m.tick === cue), { tick: cue, name: 'SEVEN' });
  assert.deepEqual(lengths, [6720, 6720, 6720, 6720]);
}

async function launch(page) {
  const target = cell(page, 2, 11);
  await target.click();
  await keys(page, 'Enter');
  assert.equal((await selected(page)).lengthTicks, 3840);
  await keys(page, 'Enter');
  await page.locator('[data-drop-cell="2:11"].playing').waitFor();
  await stop(page);
  await keys(page, 'ArrowUp', 'ArrowUp', 'Shift+Enter');
  await waitForRow(page);
  await stop(page);
  await menu(page, cell(page, 2, 10), 'Launch');
  await page.locator('[data-drop-cell="2:10"].playing').waitFor();
  await stop(page);
  await menu(page, scene(page, 9), 'Launch');
  await waitForRow(page);
  await stop(page);
}

async function waitForRow(page) {
  await page.waitForFunction(() => [0, 2, 4].every(i => {
    const s = window.__wubl;
    return s.playing && s.tracks[i].slot === 9;
  }));
}

async function mix(page) {
  await page.locator('.gv [data-drop-track="2"]').click();
  await keys(page, 'F2');
  await rename(page, 'chords');
  const levels = () => page.evaluate(() => {
    const { volume, pan, name } = window.__wubl.project.tracks[2];
    return { volume, pan, name };
  });
  const { volume, pan } = await levels();
  const strip = page.locator('.gv .mixrow .strip').nth(2);
  await strip.locator('.vol').dispatchEvent('wheel', { deltaY: -1, shiftKey: true });
  await strip.locator('.pan').dispatchEvent('wheel', { deltaY: 1 });
  assert.deepEqual(await levels(), { name: 'CHORDS', volume: volume + 0.1, pan: pan - 0.04 });
}

async function inputTargets(page) {
  const empty = cell(page, 2, 12);
  const filled = cell(page, 2, 9);
  for (const [target, what, slot, label] of [
    [empty, 'scene', 12, 'Bounce scene row to audio…'],
    [filled, 'clip', 9, 'Bounce to audio…'],
  ]) {
    await menu(page, target, label);
    await page.getByRole('dialog', { name: 'Bounce to audio' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__wubl.bounceDialog), { what, track: 2, slot });
    await keys(page, 'Escape');
  }
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), menu(page, empty, 'Import sample here…'),
  ]);
  await chooser.setFiles([]);
  assert.equal(await selected(page), null);
  await menu(page, empty, 'Arm for recording');
  assert.equal(await page.evaluate(() => window.__wubl.armed), 2);
  await menu(page, filled, 'Disarm recording');
  assert.equal(await page.evaluate(() => window.__wubl.armed), null);
  await menu(page, empty, 'Record a take here…');
  assert.deepEqual(await page.evaluate(() => {
    const { layout, recordSetup } = window.__wubl;
    return [layout.centre.view, recordSetup.track, recordSetup.slot];
  }), ['record', 2, 12]);
  await keys(page, '1');
}
