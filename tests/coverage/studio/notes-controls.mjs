import assert from 'node:assert/strict';

export async function openEditor(page, view, track) {
  await page.evaluate(({ view, track }) => {
    const s = window.__wubl;
    s.usePreset('COMPOSE');
    s.select({ track, scene: 9 });
    s.setLayout(l => ({ ...l, centre: { view: 'groove' }, bottom: { open: true, view, max: true } }));
    s.focus = 'bottom';
  }, { view, track });
  assert.equal(await selected(page), null);
}

export async function editor(page, view, track) {
  await openEditor(page, view, track);
  await keys(page, 'Enter');
  assert.deepEqual((await selected(page)).notes, []);
}

export const selected = page => page.evaluate(() => window.__wubl.selectedClip);

export async function keys(page, ...keys) {
  for (const key of keys) await page.keyboard.press(key);
}

export async function enterNotes(page, ...pitches) {
  await page.evaluate(() => { window.__wubl.rec = true; });
  await keys(page, ...pitches);
  await page.evaluate(() => { window.__wubl.rec = false; });
}

export async function menu(page, target, label) {
  await target.click({ button: 'right' });
  await page.locator('[data-context-menu]').getByText(label, { exact: true }).click();
}

export async function input(page, label, value) {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.press('Enter');
  return field.inputValue();
}

export async function groupedMeter(page, bars) {
  await input(page, 'Clip meter', '2+2+3/8');
  await input(page, 'Clip bars', String(bars));
  const clip = await selected(page);
  assert.deepEqual(clip.meter, { beats: 7, unit: 8, groups: [2, 2, 3] });
  assert.equal(clip.lengthTicks, 3360 * bars);
}

export async function addInstrument(page, track, kind) {
  await page.evaluate(({ track, kind }) => window.__wubl.addDevice(kind, track), { track, kind });
  await page.waitForFunction(kind =>
    window.__wubl.devices.some(d => d.kind === kind && d.status === 'streaming'), kind);
}

export async function stop(page) {
  await page.waitForFunction(() => window.__wubl.playing);
  await keys(page, 'Space');
  await page.waitForFunction(() => !window.__wubl.playing);
}
