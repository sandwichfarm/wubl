import assert from 'node:assert/strict';

function row(page, id) {
  return page.locator('[data-sample-row="' + id + '"]');
}

async function menu(sample, name) {
  await sample.locator('[data-menu]').click({ button: 'right' });
  await sample.page().getByRole('menuitem', { name }).click();
}

async function placeFromLibrary(page, track, id) {
  const keys = page.locator('[data-keymap]');
  await keys.getByRole('button', { name: 'SINGLE' }).click();
  await page.waitForFunction(() => /tick samples/i.test(window.__wubl.status));

  const source = row(page, id).locator('[data-menu]');
  await source.dragTo(page.getByRole('searchbox', { name: 'Search samples' }));
  assert.ok(await page.evaluate(() => {
    const s = window.__wubl;
    return !s.dragView && !s.selectedClip && !s.selectedTrack.instrument.keymap;
  }));
  await source.dragTo(page.locator('[data-drop-key="60"]'));
  const zone = await page.evaluate(() => window.__wubl.selectedTrack.instrument.keymap.zones[0]);
  assert.deepEqual([zone.sample, zone.lo, zone.hi], [id, 60, 60]);
  await source.dragTo(page.locator('[data-drop-cell="' + track + ':3"]'));
  await page.waitForFunction(id => window.__wubl.scene === 3 && window.__wubl.selectedClip?.audio?.sample === id, id);
  await menu(row(page, id), /play across/i);
  await page.waitForFunction(() => window.__wubl.selectedTrack.instrument.keymap.zones[0].hi === 127);
  assert.equal(await keys.locator('[data-drop-key] i').count(), 85);
}

async function importAndPreview(page, original, file) {
  const picker = page.waitForEvent('filechooser');
  await menu(original, /import sample/i);
  await (await picker).setFiles(file);
  const added = page.locator('[data-sample-row]').filter({ has: page.getByRole('button', { name: 'Preview ' + file.name }) });
  await added.locator('[data-menu]').click();
  await page.locator('[data-sample-detail] .grid').waitFor();
  const id = await added.getAttribute('data-sample-row');
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.sample), id);

  // Observe the actual one-shot source while keeping the runner's mute in place.
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__audition = [this.buffer.length, this.buffer.numberOfChannels];
      AudioBufferSourceNode.prototype.start = start;
      return start.apply(this, args);
    };
  });
  await menu(added, /^Preview$/i);
  await page.waitForFunction(() => window.__audition);
  assert.deepEqual(await page.evaluate(() => window.__audition), [96000, 2]);
  await menu(original, /^put in/i);
  await page.waitForFunction(id => window.__wubl.selectedClip.audio.sample === id, await original.getAttribute('data-sample-row'));
}

async function describeAndFind(page, original) {
  await original.locator('[data-menu]').click();
  const detail = page.locator('[data-sample-detail]');
  await detail.getByLabel('TAGS').fill(' glassy, , resonant ');
  await detail.getByLabel('LICENCE').selectOption('own');
  await detail.getByLabel('CATEGORY').selectOption('keys');
  await detail.getByPlaceholder('attribution').fill(' Test player ');
  await detail.getByPlaceholder('source / url').fill(' Studio ');
  await detail.getByRole('button', { name: 'SAVE' }).click();
  const saved = await page.waitForFunction(() => window.__wubl.samples.find(s => s.name === 'Glass.wav').about);
  assert.deepEqual(await saved.jsonValue(), {
    tags: ['glassy', 'resonant'], license: 'own', category: 'keys', attribution: 'Test player', source: 'Studio',
  });
  const results = page.locator('[data-sample-row]');
  const search = page.getByRole('searchbox', { name: 'Search samples' });
  await search.fill('resonant');
  assert.equal(await results.count(), 1);
  await search.press('Escape');
  const filter = page.getByRole('button', { name: 'commercial-use' });
  await filter.click();
  assert.equal(await results.count(), 1);
  assert.ok(await original.isVisible());
  await filter.click();
  await menu(original, /find similar/i);
  await original.waitFor({ state: 'detached' });
  assert.ok(await results.count() >= 1);
  await page.getByRole('button', { name: /like Glass/i }).click();
  await original.waitFor();
}

async function editedCopy(page, source) {
  const detail = page.locator('[data-sample-detail]');
  await detail.getByLabel('REVERSE').check();
  await detail.getByLabel(/NORMALISE/).check();
  await detail.getByLabel(/FADE IN/).fill('10');
  await detail.getByLabel(/FADE OUT/).fill('50');
  await detail.getByLabel(/PITCH/).fill('3');
  await detail.getByRole('button', { name: 'MAKE COPY' }).click();
  const edit = await page.waitForFunction(source => {
    const copy = window.__wubl.samples.find(s => s.editOf?.from === source);
    if (copy?.traits) return copy;
  }, source);
  const copy = await edit.jsonValue();
  const original = await page.evaluate(id => window.__wubl.samples.find(s => s.id === id), source);
  assert.notEqual(copy.id, source);
  assert.deepEqual(copy.about, original.about);
  assert.equal(copy.traits.root, original.traits.root + 3);
  assert.ok(Math.abs(copy.traits.peak_dbfs + 1) < 0.1);
  assert.equal(original.frames, 96000);
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.sample), source);
  return copy.id;
}

async function buildKit(page, source, copy) {
  const keys = page.locator('[data-keymap]');
  for (const id of [source, copy]) await row(page, id).getByRole('checkbox').check();
  await keys.getByRole('button', { name: 'KIT' }).click();
  await keys.getByRole('button', { name: 'Remove zone' }).nth(1).waitFor();
  const zones = await page.evaluate(() => window.__wubl.selectedTrack.instrument.keymap.zones);
  assert.deepEqual(zones.map(z => [z.sample, z.lo, z.hi]), [[source, 36, 36], [copy, 37, 37]]);
  await keys.getByRole('button', { name: 'RR CYCLE' }).click();
  assert.equal(await page.evaluate(() => window.__wubl.selectedTrack.instrument.keymap.rr), 'random');
  await keys.getByRole('button', { name: 'RR RANDOM' }).click();
  await keys.getByRole('button', { name: 'Remove zone' }).first().click();
  const kit = await page.evaluate(() => window.__wubl.selectedTrack.instrument.keymap);
  assert.equal(kit.rr, undefined);
  assert.deepEqual(kit.zones.map(z => z.sample), [copy]);

  await menu(row(page, copy), /^Delete$/i);
  await page.waitForFunction(() => /keymap.*uses this sample/i.test(window.__wubl.status));
  await keys.getByRole('button', { name: 'CLEAR' }).click();
  await menu(row(page, copy), /^Delete$/i);
  await row(page, copy).waitFor({ state: 'detached' });
  assert.ok(await row(page, source).isVisible());
}

export async function sampleLibrary(page, track, file) {
  await page.locator('[data-view-tab=groove]').click();
  await page.waitForFunction(() => window.__wubl.live === 'off');
  const source = await page.evaluate(() => {
    const s = window.__wubl;
    s.setLayout(l => ({ ...l, right: { open: true, view: 'samples' } }));
    return s.samples.find(x => x.name === 'Glass.wav').id;
  });
  const original = row(page, source);
  await placeFromLibrary(page, track, source);
  await importAndPreview(page, original, file);
  await describeAndFind(page, original);
  const copy = await editedCopy(page, source);
  await buildKit(page, source, copy);
}
