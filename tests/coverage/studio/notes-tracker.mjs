import assert from 'node:assert/strict';
import { addInstrument, enterNotes, keys, openEditor, selected, stop } from './notes-controls.mjs';

const row = (page, r, col = 0) => page.locator('.tk [data-cell="' + col + ':' + r + '"]');

export async function tracker(page) {
  await addInstrument(page, 1, 'acid');
  await openEditor(page, 'tracker', 1);
  await enterNotes(page, 'Enter', 'x', '0');
  assert.deepEqual((await selected(page)).notes.map(n => [n.pitch, n.tick, n.dur]),
    [[60, 0, 240], [62, 240, 240]]);
  assert.equal(await row(page, 2).locator('.n.off').textContent(), 'OFF');
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setSelectedClip({ ...s.selectedClip, lengthTicks: 3360, meter: { beats: 7, unit: 8, groups: [2, 2, 3] } });
  });
  assert.deepEqual(await page.locator('.tk .rn.beat').allTextContents(), ['00', '04', '08', '0E']);
  const first = row(page, 0);
  await first.locator('.n').click();
  await keys(page, 'Home', 'ArrowLeft', 'Enter', 'Shift+ArrowUp', 'Alt+Shift+ArrowDown');
  assert.equal((await selected(page)).notes[0].pitch, 49);
  await keys(page, 'ArrowRight', 'Shift+ArrowDown');
  assert.equal((await selected(page)).notes[0].vel, 101 / 127);
  await keys(page, 'Backspace', 'ArrowRight');
  assert.equal((await selected(page)).notes[0].vel, 0.8);
  await picker(page);
  await keys(page, 'ArrowRight');
  assert.equal(await row(page, 0, 1).locator('.n.cur').count(), 1);
  await keys(page, 'ArrowLeft', 'ArrowUp');
  assert.equal(await row(page, 15).locator('.x.cur').count(), 1);
  await keys(page, 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'Delete', 'z');
  assert.deepEqual((await selected(page)).notes.map(n => n.pitch), [62]);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.launch(s.track, s.scene);
  });
  const head = page.locator('.tk .cell.now.first');
  await head.waitFor();
  const firstStep = await head.getAttribute('data-cell');
  await page.waitForFunction(step => {
    const current = document.querySelector('.tk .cell.now.first');
    return current && current.dataset.cell !== step;
  }, firstStep);
  await stop(page);
  await head.waitFor({ state: 'detached' });
  await missingInstrument(page);
}

async function picker(page) {
  const effects = page.getByRole('listbox', { name: 'Note FX' });
  const choice = effects.getByRole('option', { selected: true });
  const fx = () => selected(page).then(clip => clip.notes[0].fx);
  await keys(page, 'Enter', 'ArrowUp');
  assert.match(await choice.textContent(), /LEVEL/);
  await keys(page, 'ArrowDown', 'Home');
  assert.match(await choice.textContent(), /slide/);
  await keys(page, 'Escape');
  assert.equal(await fx(), undefined);
  await keys(page, 'Enter', 'ArrowDown', 'Enter', 'Shift+Alt+ArrowUp');
  assert.deepEqual(await fx(), [{ id: 'accent', value: 16 / 255 }]);
  assert.equal(await row(page, 0).locator('.x').textContent(), 'ACC 10');
  await keys(page, 'Enter');
  await effects.getByRole('option').filter({ hasText: 'CUTOFF' }).click();
  assert.deepEqual(await fx(), [{ id: 'p:cutoff', value: 420 }]);
  await keys(page, 'Shift+ArrowDown');
  const expected = 420 * (8000 / 40) ** (-1 / 255);
  assert.ok(Math.abs((await fx())[0].value - expected) < 1e-8);
  await keys(page, 'Delete');
  assert.equal(await fx(), undefined);
}

async function missingInstrument(page) {
  // A saved lock still belongs to the note when its module is no longer installed.
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setNotes(ns => ns.map(n => ({ ...n, fx: [{ id: 'p:cutoff', value: 420 }] })));
    s.removeDevice(s.track, 0);
  });
  const control = row(page, 1).locator('.x');
  assert.equal(await control.textContent(), 'CUT ??');
  await control.click();
  await keys(page, 'Shift+ArrowUp', 'Enter');
  const picker = page.getByRole('listbox', { name: 'Note FX' });
  assert.equal(await picker.getByRole('option').count(), 0);
  assert.match(await picker.textContent(), /declares nothing/);
  await keys(page, 'Escape');
  assert.deepEqual((await selected(page)).notes[0].fx, [{ id: 'p:cutoff', value: 420 }]);
}
