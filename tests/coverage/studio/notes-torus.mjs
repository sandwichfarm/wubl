import assert from 'node:assert/strict';
import { addInstrument, enterNotes, keys, openEditor, selected } from './notes-controls.mjs';

const pattern = page => selected(page).then(clip => clip.torus);
const pad = (page, r, step) => page.locator('[data-torus-step="' + r + ':' + step + '"]');
const field = (page, name) => page.locator('[data-torus-editor]').getByLabel(name, { exact: true });

async function tune(page, hz) {
  const pitch = field(page, 'A4 Hz');
  await pitch.fill(String(hz));
  await pitch.press('Tab');
}

export async function torus(page) {
  await addInstrument(page, 4, 'torus');
  await openEditor(page, 'steps', 4);
  await keys(page, 'ArrowLeft', 'ArrowDown', 'Enter');
  const prism = pad(page, 1, 15);
  assert.equal(await prism.getAttribute('aria-pressed'), 'true');
  await field(page, 'Action').selectOption('remove');
  assert.equal((await pattern(page)).events[0].action, 'remove');
  await keys(page, 'Delete');
  assert.deepEqual((await pattern(page)).events, []);
  await keys(page, 'ArrowRight', 'ArrowUp');
  await enterNotes(page, 'z', 'x');
  assert.deepEqual((await pattern(page)).events.map(e => [e.body.slot, e.tick]), [[0, 0], [1, 240]]);
  await pad(page, 0, 0).click();
  for (let i = 0; i < 8; i++) await keys(page, 'Shift+Enter');
  // The tenth spawn reuses the first same-shape slot instead of exceeding nine targets.
  assert.deepEqual((await pattern(page)).events.map(e => e.body.slot), [0, 2, 3, 4, 5, 6, 7, 8, 0, 1]);
  await pad(page, 0, 0).click({ button: 'right' });
  assert.equal((await pattern(page)).events.length, 9);
  await motion(page);
  await sceneTracker(page);
}

async function motion(page) {
  await page.locator('.torus .initial').click();
  await tune(page, 440);
  await pad(page, 3, 4).click();
  assert.equal((await pattern(page)).events.at(-1).scene.a4, 440);
  await tune(page, 442);
  await pad(page, 3, 8).click();
  const { initial, events } = await pattern(page);
  assert.equal(initial.a4, 440);
  assert.deepEqual(events.filter(e => e.action === 'scene').map(e => [e.tick, e.scene.a4]),
    [[960, 442], [1920, 442]]);
  await page.locator('.torus').getByTitle('Delete selected event').click();
  assert.equal((await pattern(page)).events.at(-1).tick, 960);
}

async function sceneTracker(page) {
  await keys(page, '4');
  await enterNotes(page, 'z', '0');
  await keys(page, 'Tab');
  assert.equal(await page.evaluate(() => window.__wubl.track), 5);
  await page.locator('.tk .shape-link').click();
  const tracker = page.locator('[data-torus-editor="tracker"]');
  assert.equal(await page.evaluate(() => window.__wubl.track), 4);
  const scene = tracker.locator('[data-torus-row="4"]');
  assert.match(await scene.locator('.wide').textContent(), /442 HZ/);
  await scene.click();
  await tracker.locator('[data-torus-row="12"]').dblclick();
  const last = (await pattern(page)).events.at(-1);
  assert.deepEqual([last.tick, last.scene.a4], [2880, 442]);
  await tracker.getByRole('button', { name: 'NOTES' }).click();
  assert.equal(await tracker.locator('.tk [data-cell="0:0"] .n').textContent(), 'C-4');
  await tracker.getByRole('button', { name: 'SHAPES' }).click();
  const clip = await selected(page);
  assert.deepEqual(clip.notes, [{ pitch: 60, tick: 0, dur: 240, vel: 0.8 }]);
  assert.deepEqual(clip.torus.events.at(-1), last);
}
