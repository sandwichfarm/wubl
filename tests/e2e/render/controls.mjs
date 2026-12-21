import assert from 'node:assert/strict';

export const play = '[data-midi-target="transport:play"]';
const record = '[data-midi-target="transport:record"]';
const cell = '[data-drop-cell="0:1"]';
const scene = '[data-drop-scene="1"]';
const reason = 'The live modules are rendering. Try again when the render ends.';

export async function deck(page) {
  await page.evaluate(() => {
    const s = window.__wubl;
    s.select({ track: 0, scene: 1 });
    s.setLayout((l) => ({
      ...l, centre: { view: 'groove' }, right: { open: true, view: 'params' },
      bottom: { open: true, max: false, view: 'deck' },
    }));
  });
  await page.locator('.deck .pad.filled').first().waitFor();
}

export async function checkStatus(page, held, edited) {
  const status = page.locator('[data-render-status]'), edits = page.locator('[data-render-edits]');
  assert.equal(await status.count(), Number(held), 'one render status while modules are held');
  if (held) {
    assert.match(await status.innerText(), /RENDERING\s*·\s*\d+%/);
    assert.ok(await status.isVisible());
    assert.match(await status.getAttribute('title'), /render/i);
  }
  assert.equal(await edits.count(), Number(edited), 'sound edits get a single indicator');
  if (edited) {
    assert.equal(await edits.innerText(), 'HEARD WHEN THE RENDER ENDS');
    assert.ok(await edits.isVisible());
  }
}

// A native disabled button would lose focus. Check both keyboard access and the text the screen reader will use.
export async function control(button, held, dormant = false) {
  const state = await button.evaluate((b) => {
    b.focus({ preventScroll: true });
    const detail = b.getAttribute('aria-describedby');
    return {
      held: b.getAttribute('aria-disabled') === 'true',
      focusable: document.activeElement === b && !b.disabled,
      reason: document.getElementById(detail)?.textContent.trim(),
      title: b.title,
    };
  });
  assert.equal(state.held, held, String(button));
  if (held || !dormant) assert.ok(state.focusable, 'keyboard focus for ' + button);
  if (held) {
    assert.equal(state.reason, reason, String(button));
    assert.ok(state.title.includes(reason), 'hover reason for ' + button);
  } else {
    assert.notEqual(state.reason, reason, String(button));
    assert.ok(!state.title.includes(reason), 'restored title for ' + button);
  }
}

async function menus(page, held) {
  for (const [target, names] of [
    [cell, ['Launch', 'Bounce to audio', 'Arm for recording']],
    [scene, ['Launch']],
    ['.head[data-drop-track="0"]', ['Freeze', 'Arm for recording', 'Bounce to audio']],
  ]) {
    await page.locator(target).click({ button: 'right', force: true });
    const items = page.locator('[data-context-menu] [role=menuitem]');
    for (const name of names) await control(items.filter({ hasText: new RegExp('^' + name) }), held);
    await control(items.filter({ hasText: /^Rename/ }), false);
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^Export/ }).hover();
  const items = page.locator('[data-submenu=Export] [role=menuitem]');
  for (const name of [/^Song as WAV/, /^Scene sequence/, /^Selected scene/, /^Bounce to a clip/]) {
    await control(items.filter({ hasText: name }), held);
  }
  await control(items.filter({ hasText: /^Song file \(\.wubl\)/ }), false);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

async function finder(page, held) {
  await page.keyboard.press('/');
  const input = page.locator('input[aria-label=Find]');
  for (const query of [
    'bring the song', 'record on', 'launch scene intro', 'arm kit', 'bounce to a clip',
    'export song as wav', 'export selected scene', 'transport play',
  ]) {
    await input.fill(query);
    const command = page.getByRole('option', { selected: true });
    const text = (await command.innerText()).replace(/\s+/g, ' ').toLowerCase();
    assert.ok(text.includes(query), text);
    await control(command, held);
  }
  if (held) {
    await input.press('Enter');
    assert.ok(await input.evaluate((box) => box === document.activeElement), 'Find retains keyboard focus');
    assert.match(await page.getByRole('option', { selected: true }).innerText(), /play/i);
    assert.equal(await page.evaluate(() => window.__wubl.playing), false);
  }
  if (await input.isVisible()) await input.press('Escape');
}

async function editors(page, held) {
  await page.locator('[data-view-tab=timeline]').click();
  // Back also needs a GROOVE override during ordinary playback.
  await control(page.locator('.tl .corner .back'), held, true);
  await page.locator('[data-view-tab=record]').click();
  if (held) {
    await control(page.locator('[data-record-card=off] button'), true);
    assert.equal(await page.evaluate(() => window.__wubl.live), 'off');
  } else {
    const enable = page.locator('[data-record-card=off] button');
    if (await enable.isVisible()) await enable.click();
    await page.locator('[data-record-live=on]').waitFor();
  }
  await control(page.locator('[data-record-rec]'), held);
  await page.locator('[data-view-tab=groove]').click();
  await roll(page);
  await control(page.locator('.side .launch'), held);
  await control(page.locator('.seg button').filter({ hasText: /^GROOVE$/ }), held);
}

function roll(page) {
  return page.evaluate(() => window.__wubl.setLayout((l) => ({
    ...l, right: { open: true, view: 'inspect' }, bottom: { ...l.bottom, view: 'roll' },
  })));
}

export async function checkControls(page, held, source) {
  await deck(page);
  for (const selector of [
    play, record, '[data-midi-target="transport:stop"]', '.position-chip button',
    '.deck .play', '.deck [aria-label=Record]', '.deck .pad.filled', '.deck .pad.stop', cell, scene,
  ]) {
    const button = page.locator(selector).first();
    await control(button, held);
    // Playwright's click would reject aria-disabled before the app sees it.
    if (held) {
      const state = await button.evaluate((b) => {
        b.click();
        return [window.__wubl.playing, window.__wubl.rec];
      });
      assert.deepEqual(state, [false, false], selector);
    }
  }
  const launches = page.locator('.deck .pad.filled, .cell.filled, [data-drop-scene]');
  assert.ok(await launches.evaluateAll((buttons, blocked) => buttons.every((b) =>
    (b.getAttribute('aria-disabled') === 'true') === blocked), held), 'all launch controls');
  await control(page.locator('[data-export-open]'), held && source === 'agent');
  const face = page.locator('[data-render-face]');
  if (held) await control(face, true);
  else assert.equal(await face.count(), 0);
  assert.equal(await page.evaluate(() => {
    const s = window.__wubl;
    return s.studio.frameOf(s.selectedDevice.id).inert;
  }), held, 'module face');
  await menus(page, held);
  await finder(page, held);
  await editors(page, held);
  await deck(page);
}

export async function checkRestored(page) {
  await page.locator(record).click();
  assert.ok(await page.evaluate(() => window.__wubl.rec));
  await page.locator(record).click();
  await page.keyboard.press('Shift+r');
  assert.equal(await page.evaluate(() => window.__wubl.armed), 0);
  await page.keyboard.press('Shift+r');
  assert.equal(await page.evaluate(() => window.__wubl.armed), null);
  for (const target of [cell, scene]) {
    await page.locator(target).click();
    if (target === cell) {
      await page.waitForFunction(() => window.__wubl.grooveOnly);
      await page.locator('.position-chip button').click();
    }
    await page.waitForFunction(() => window.__wubl.playing && !window.__wubl.grooveOnly);
    await page.locator(play).click();
    await page.waitForFunction(() => !window.__wubl.playing);
  }
  await page.locator('[data-export-open]').click();
  if (await page.locator('[data-export-stage=failed]').isVisible()) await page.locator('[data-export-again]').click();
  await control(page.locator('[data-export-go]'), false);
  await page.keyboard.press('Escape');
}

export async function checkRefusals(page, source) {
  await page.locator('[data-view-tab=groove]').click();
  const keys = ['Space', 'Enter', 'Shift+Enter', 'Shift+r', 'ControlOrMeta+b'];
  if (source === 'agent') keys.push('ControlOrMeta+e');
  for (const key of keys) {
    await page.evaluate(() => { window.__wubl.status = ''; document.activeElement.blur(); });
    await page.keyboard.press(key);
    assert.equal(await page.evaluate(() => window.__wubl.status), reason, key);
  }
  for (const cc of [10, 11, 12]) {
    const status = await page.evaluate((n) => {
      const s = window.__wubl;
      s.status = '';
      s.midiIn([0xb0, n, 127]);
      return s.status;
    }, cc);
    assert.equal(status, reason, 'MIDI CC ' + cc);
  }
  for (const [tool, input] of [
    ['transport', { action: 'play' }], ['transport', { action: 'play_song' }],
    ['transport', { action: 'launch_clip', track: 1, slot: 1 }], ['transport', { action: 'launch_scene', scene: 1 }],
    ['clip', { action: 'launch', track: 1, slot: 1 }], ['scene', { action: 'launch', scene: 1 }],
    ['set_studio', { record: true }], ['record', { action: 'arm', track: 1 }], ['record', { action: 'start', track: 5 }],
    ['track', { action: 'freeze', track: 1 }], ['track', { action: 'bounce', what: 'clip', track: 1, slot: 1 }],
    ['export_stems', { download: false }], ['render_preview', { fresh: true }],
  ]) {
    const raw = await page.evaluate(([name, args]) => window.tools['wubl_' + name](args), [tool, input]);
    assert.equal(JSON.parse(raw).error, reason, tool + ' ' + JSON.stringify(input));
  }
  const batch = await page.evaluate(() => window.tools.wubl_batch_edit({
    operations: [{ tool: 'scene', input: { action: 'launch', scene: 1 } }],
  }));
  assert.ok(JSON.parse(batch).error?.includes(reason), 'batch launch refused for the same reason');
  const state = await page.evaluate(() => {
    const s = window.__wubl;
    return [s.playing, s.rec, s.armed, s.bounceDialog, s.take, s.studio.exporting];
  });
  assert.deepEqual(state, [false, false, null, null, null, true]);
  await checkStatus(page, true, false);
}

export async function checkEdits(page) {
  const search = page.locator('[aria-label="Search modules and presets"]');
  await search.fill('poly');
  assert.match(await page.getByRole('listbox', { name: 'Search results' }).innerText(), /poly/i);
  await search.clear();
  await page.locator(cell).click({ button: 'right', force: true });
  await page.getByRole('menuitem', { name: /^Rename/ }).click();
  const rename = page.getByRole('textbox', { name: 'Rename' });
  await rename.fill('KICK');
  await rename.press('Enter');
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.name), 'KICK');
  // Browsing and relabelling a clip shouldn't promise an audible change.
  await checkStatus(page, true, false);

  const volume = () => page.evaluate(() => window.__wubl.selectedTrack.volume);
  const old = await volume();
  await page.evaluate(() => window.__wubl.midiIn([0xb0, 13, 70]));
  assert.notEqual(await volume(), old, 'MIDI fader');
  await checkStatus(page, true, true);
  await page.locator('[aria-label="Mute KIT"]').click();
  const muted = () => page.evaluate(() => window.__wubl.selectedTrack.mute);
  assert.ok(await muted());
  await page.locator('[aria-label=Undo]').click();
  assert.equal(await muted(), false);
  await page.locator('[aria-label=Redo]').click();
  assert.ok(await muted());
  const knob = page.locator('[data-midi-target^="param:0:0:"]').first();
  const value = await knob.getAttribute('aria-valuenow');
  await knob.dispatchEvent('wheel', { deltaY: -10 });
  assert.notEqual(await knob.getAttribute('aria-valuenow'), value, 'module parameters');

  await roll(page);
  const pitch = () => page.evaluate(() => window.__wubl.selectedClip.notes[0].pitch);
  const before = await pitch();
  await page.locator('[title="Transpose up a semitone"]').click();
  assert.equal(await pitch(), before + 1, 'notes');
  const bars = page.locator('[aria-label="Clip bars"]');
  await bars.fill('2');
  await bars.press('Enter');
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.lengthTicks), 7680, 'clip length');
  await page.evaluate(() => window.__wubl.setCue(15360));
  await page.locator(cell).click({ button: 'right', force: true });
  await page.getByRole('menuitem', { name: /^Place on timeline/ }).click();
  const regions = await page.evaluate(() => {
    const s = window.__wubl;
    return [s.arrangement.lanes[0].length, s.studio.project.arrangement.lanes[0].length];
  });
  assert.deepEqual(regions, [2, 1], 'arrangement changes leave the running render alone');
  await checkEmptyCell(page);
  await checkStatus(page, true, true);
}

async function checkEmptyCell(page) {
  // Keyboard navigation moves the cursor while focus can stay on the original filled pad.
  await page.locator('[data-view-tab=groove]').click();
  await page.locator(cell).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  const empty = page.locator('[data-drop-cell="0:4"].cursor');
  assert.ok(await empty.isVisible());
  assert.ok(await empty.isEnabled());
  await page.keyboard.press('Enter');
  assert.ok(await page.evaluate(() => !!window.__wubl.selectedClip), 'Enter creates a clip in the empty slot');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip), null);
}
