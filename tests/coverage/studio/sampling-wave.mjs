import assert from 'node:assert/strict';

export async function dragRegion(page, canvas, from, to) {
  const { x, y, width, height } = await canvas.boundingBox();
  const move = (at, steps) => page.mouse.move(x + at * width, y + height / 2, { steps });
  await move(from, 1);
  await page.mouse.down();
  await move(to, 4);
  await page.mouse.up();
}

async function editControl(chip, value) {
  await chip.getByRole('button').click();
  const field = chip.getByRole('textbox');
  await field.fill(value);
  await field.press('Enter');
}

async function levelsAndTempo(page) {
  const gain = page.locator('[data-wave-gain]');
  await gain.getByRole('button').press('Shift+ArrowUp');
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.gain), 0.1);
  await editControl(gain, '-4.86');
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.gain), -4.9);
  await gain.getByRole('button').dblclick();
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.gain), 0);

  const bpm = page.locator('[data-wave-bpm]');
  await editControl(bpm, '104.14');
  await bpm.getByRole('button').press('ArrowDown');
  await bpm.getByRole('button').press('Shift+ArrowUp');
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.bpm), 103.2);
}

async function trimSource(page) {
  const canvas = page.locator('[data-wave] canvas');
  const snap = page.locator('[data-wave-snap]');
  await snap.click();
  const audio = () => page.evaluate(() => window.__wubl.selectedClip.audio);
  await dragRegion(page, canvas, 0, 0.113);
  await dragRegion(page, canvas, 0.999, 0.819);
  const cut = await audio();
  // Glass.wav alternates sign every 120 frames.
  assert.equal(cut.start % 120, 0);
  assert.equal((cut.start + cut.frames) % 120, 0);
  assert.ok(Math.abs(cut.frames / 96000 - 0.706) < 0.01);
  await snap.click();
  await dragRegion(page, canvas, 0.4, 0.45);
  const shifted = await audio();
  assert.equal(shifted.frames, cut.frames);
  assert.ok(Math.abs(shifted.start - cut.start - 4800) < 160);
  const start = page.getByRole('slider', { name: 'Region start' });
  assert.equal(Number(await start.getAttribute('aria-valuenow')), shifted.start);
}

async function previewSlices(page) {
  const commit = page.locator('[data-wave-slice-steps]');
  await page.evaluate(() => window.__wubl.setClipBars(5));
  await page.locator('[data-slice-mode="1/16"]').click();
  await page.waitForFunction(() => /64 slices/.test(window.__wubl.status));
  assert.ok(await commit.isDisabled());

  await page.evaluate(() => window.__wubl.setClipBars(1));
  await page.locator('[data-slice-mode="1/8"]').click();
  await page.locator('[data-wave-slices="8"]').waitFor();
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.slices), undefined);
  await commit.click();
  await page.waitForFunction(() => window.__wubl.bottomView === 'steps');
  const clip = await page.evaluate(() => window.__wubl.selectedClip);
  assert.equal(clip.audio.slices.length, 8);
  assert.deepEqual(clip.notes.map(n => n.pitch), [36, 37, 38, 39, 40, 41, 42, 43]);
  // Opening an already sliced clip in STEPS must not cut it a second time.
  await page.getByRole('tab', { name: 'WAVE' }).click();
  await commit.click();
  await page.waitForFunction(() => window.__wubl.bottomView === 'steps');
  assert.deepEqual(await page.evaluate(() => window.__wubl.selectedClip), clip);
  await page.getByRole('tab', { name: 'WAVE' }).click();
  await page.locator('[data-slice-mode=off]').click();
  await page.waitForFunction(() => !window.__wubl.selectedClip.audio.slices);
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.notes.length), 1);
}

async function absentSource(page) {
  await page.evaluate(() => {
    const s = window.__wubl;
    const c = s.selectedClip;
    s.setClip(s.track, 2, { ...c, id: 'clip-offline', audio: { ...c.audio, sample: 'sha256:' + '0'.repeat(64) } });
    s.select({ scene: 2 });
  });
  const wave = page.locator('[data-wave]');
  await wave.locator('.miss').waitFor();
  await wave.locator('[data-wave-snap]').click();
  await page.waitForFunction(() => /sample is not on this machine/.test(window.__wubl.status));
  assert.equal(await wave.locator('[data-wave-snap]').getAttribute('aria-pressed'), 'false');
  await wave.locator('[data-slice-mode=transients]').click();
  await wave.locator('[data-slice-mode=off].on').waitFor();
  assert.ok(await wave.locator('[data-wave-slice-steps]').isDisabled());
  await page.evaluate(() => window.__wubl.deleteClip());
  await wave.locator('.empty').waitFor();
  assert.equal(await wave.getByRole('slider').count(), 0);
}

export async function editWave(page) {
  await page.locator('[data-slice-mode=off]').click();
  await page.locator('[data-slice-mode=transients]').click();
  await page.locator('[data-wave-slices].pv').waitFor();
  await page.locator('[data-slice-mode=off]').click();
  await page.evaluate(() => window.__wubl.select({ scene: 0 }));
  await levelsAndTempo(page);
  await trimSource(page);
  await previewSlices(page);
  await absentSource(page);
}
