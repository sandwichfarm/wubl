import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { sourceTone } from '../../parity/actions/samples.mjs';

const BAR = 3840;
const px = 48;
const atBar = bar => ({ x: (bar - 0.5) * px, y: 10 });
const lane = (page, track = 0) => page.locator(`[data-lane="${track}"]`);
const selected = page => page.evaluate(() => window.__wubl.selectedRegion);
const loop = page => page.evaluate(() => window.__wubl.arrangement.loop);

async function choose(target, name, position) {
  await target.click({ button: 'right', position });
  const menu = target.page().locator('[data-context-menu]');
  await menu.getByRole('menuitem', { name }).click();
}

async function setup(page) {
  // Keep the starter instruments and scenes, with free space to arrange them.
  await page.evaluate(px => {
    const s = window.__wubl;
    s.usePreset('ARRANGE');
    s.setLayout(l => ({ ...l, bottom: { ...l.bottom, open: false } }));
    s.editArrangement(a => ({ lanes: a.lanes.map(() => []), markers: [], loop: { ...a.loop, on: false } }));
    s.timelineZoom.barPx = px;
    s.timelineZoom.trackH = 38;
    s.select({ track: 0, scene: 0 });
    s.seek(0);
  }, px);
  await page.locator(`.tl [data-bar-px="${px}"]`).waitFor();
}

// A tab switch can land between a scroll event and the next paint. If the
// hidden view reads its collapsed geometry it loses the musician's position.
async function pendingScroll(page) {
  const view = page.locator('.tl');
  const groove = page.getByRole('tab', { name: 'GROOVE', exact: true });
  await groove.evaluate((button, left) => {
    const timeline = document.querySelector('.tl');
    timeline.scrollLeft = left;
    timeline.dispatchEvent(new Event('scroll'));
    button.click();
  }, px * 5);
  await view.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: 'TIMELINE', exact: true }).click();
  await view.waitFor();
  assert.equal(await view.evaluate(el => el.scrollLeft), px * 5);
  assert.equal(await page.evaluate(() => window.__wubl.openTakes[0].startTick), 0);
}

async function ruler(page) {
  const scale = page.getByRole('slider', { name: /^Song position/ });
  await scale.click({ position: atBar(2) });
  assert.equal(await scale.getAttribute('aria-valuenow'), String(BAR));
  const box = await scale.boundingBox();
  const drag = async (start, end) => {
    await page.mouse.move(box.x + atBar(start).x, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + atBar(end).x, box.y + 10);
  };
  await drag(6, 2);
  await page.mouse.up();
  const range = { startTick: BAR, endTick: 6 * BAR, on: true };
  assert.deepEqual(await loop(page), range);
  await scale.getByRole('button', { name: 'Loop on' }).click();
  assert.deepEqual(await loop(page), { ...range, on: false });

  // Hiding the timeline must abandon a captured gesture even if released back on the ruler.
  await drag(3, 5);
  await page.locator('.tl .loopzone').waitFor();
  await page.keyboard.press('1');
  await scale.waitFor({ state: 'hidden' });
  await page.keyboard.press('2');
  await scale.waitFor();
  await page.mouse.move(box.x + atBar(8).x, box.y + 10);
  await page.mouse.up();
  assert.equal(await page.locator('.tl .loopzone').count(), 0);
  assert.deepEqual(await loop(page), { ...range, on: false });
}

async function meter(page) {
  const open = page.getByTitle('Edit the time signature at the cue');
  const form = page.getByRole('form', { name: 'Time signature' });
  const set = form.getByRole('button', { name: 'SET' });
  const remove = form.getByRole('button', { name: 'REMOVE CHANGE' });
  await open.click();
  assert.ok(await remove.isDisabled());
  await form.getByLabel('From bar').fill('2');
  await form.getByLabel('Beats').fill('7');
  await form.getByLabel('Note value').selectOption({ label: '1/8' });
  await form.getByLabel('Grouping').fill('2+3');
  await set.click();
  assert.ok(await form.isVisible());
  assert.match(await page.evaluate(() => window.__wubl.status), /groups that add up/);
  await form.getByLabel('Grouping').fill('2+2+3');
  await set.click();
  const signature = { beats: 7, unit: 8, groups: [2, 2, 3] };
  assert.deepEqual(await page.evaluate(() => window.__wubl.arrangement.meter), [{ bar: 2, ...signature }]);

  await choose(lane(page, 1), /^New timeline clip/i, atBar(2));
  const region = await selected(page);
  assert.equal(region.startTick, BAR);
  assert.equal(region.lengthTicks, BAR * 7 / 8);
  assert.deepEqual(region.clip.meter, signature);
  assert.equal(await page.evaluate(() => window.__wubl.focus), 'bottom');
  await page.getByRole('button', { name: 'Edit 7/8 at bar 2' }).click();
  assert.equal(await form.getByLabel('Grouping').inputValue(), '2+2+3');
  await remove.click();
  assert.equal(await page.locator('.tl .meter-grid').count(), 0);
  assert.deepEqual((await selected(page)).clip.meter, signature);
  await open.click();
  await form.getByRole('button', { name: 'Close meter editor' }).click();
  assert.equal(await open.getAttribute('aria-expanded'), 'false');
}

async function tempo(page) {
  const points = () => page.evaluate(() => window.__wubl.arrangement.tempo ?? []);
  const point = page.locator(`[data-tempo-point="${5 * BAR}"]`);
  await choose(page.locator('[data-tempo-row]'), /^Add tempo point/i, atBar(6));
  await choose(point, /^Type BPM/i);
  const field = page.getByLabel('Tempo BPM');
  await field.click();
  await field.fill('134.5');
  await field.press('Enter');
  const expected = { tick: 5 * BAR, bpm: 134.5 };
  assert.deepEqual(await points(), [expected]);
  await point.click({ button: 'right' });
  await page.getByRole('menuitemradio', { name: 'ramp over 2 bars' }).click();
  assert.deepEqual(await points(), [{ ...expected, ramp: 2 * BAR }]);
  await choose(point, /^Jump/i);
  assert.deepEqual(await points(), [expected]);
  await choose(point, /^Remove/i);
  assert.deepEqual(await points(), []);
}

async function keyboard(page) {
  const press = key => page.keyboard.press(key);
  const cue = () => page.evaluate(() => window.__wubl.cue);
  await lane(page).click({ position: atBar(1) });
  assert.equal(await selected(page), null);
  const last = await page.evaluate(() => {
    const s = window.__wubl;
    s.scene = s.project.scenes.length - 1;
    return s.scene;
  });
  await press('Enter');
  assert.match(await page.evaluate(() => window.__wubl.status), new RegExp(`slot ${last + 1} is empty`));
  await press('Shift+Enter');
  assert.match(await page.evaluate(() => window.__wubl.status), /scene .* is empty/);
  assert.equal(await cue(), BAR);
  await page.evaluate(() => { window.__wubl.scene = 0; });
  await press('ArrowRight');
  await press('Shift+ArrowLeft');
  assert.equal(await cue(), BAR * 1.75);
  await press('Home');
  await press('Enter');
  const first = await selected(page);
  assert.equal(first.startTick, 0);
  assert.equal(await cue(), first.lengthTicks);
  await press('ArrowDown');
  assert.equal(await selected(page), null);
  await press('Home');
  await press('ArrowUp');
  assert.equal((await selected(page)).id, first.id);

  await press('Alt+ArrowRight');
  assert.equal((await selected(page)).startTick, BAR);
  await press('Alt+Shift+ArrowLeft');
  assert.equal((await selected(page)).startTick, 3 * BAR / 4);
  await press('Control+x');
  assert.equal(await lane(page).locator('.rg').count(), 0);
  await press('ArrowRight');
  await press('ArrowRight');
  await press('Control+v');
  const pasted = await selected(page);
  assert.notEqual(pasted.id, first.id);
  assert.equal(pasted.startTick, 2 * BAR);
  assert.equal(pasted.slot, first.slot);
}

async function trim(page) {
  const region = lane(page).locator('.rg');
  const drag = async (side, bars) => {
    const box = await region.boundingBox();
    const x = box.x + (side === 'left' ? 2 : box.width - 2);
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + bars * px, y);
    await page.mouse.up();
  };
  const initial = await selected(page);
  await drag('right', 2);
  assert.deepEqual(await selected(page), { ...initial, lengthTicks: 4 * BAR });
  await drag('left', 1);
  assert.deepEqual(await selected(page), { ...initial, startTick: 3 * BAR, lengthTicks: 3 * BAR, offsetTicks: BAR });
  assert.equal(await region.locator('.notes .lp').count(), 1);
}

async function regionMenu(page) {
  const regions = lane(page).locator('.rg');
  const current = lane(page).locator('.rg.selected');
  await choose(current, /^Duplicate/i);
  const duplicate = await selected(page);
  assert.equal(duplicate.startTick, 6 * BAR);
  assert.equal(duplicate.offsetTicks, BAR);
  await choose(current, /^Loop it/i);
  assert.deepEqual(await loop(page), { startTick: 6 * BAR, endTick: 9 * BAR, on: true });
  await choose(current, /^Make unique/i);
  const local = (await selected(page)).clip;
  assert.notEqual(local.id, await page.evaluate(() => window.__wubl.selectedTrack.slots[0].id));
  await choose(current, /^Edit clip/i);
  assert.equal(await page.evaluate(() => window.__wubl.focus), 'bottom');
  await choose(current, /^Copy/i);
  assert.equal(await page.evaluate(() => window.__wubl.regionClipboard.clip.id), local.id);
  await choose(current, /^Cut/i);
  assert.equal(await regions.count(), 1);
  await choose(lane(page), /^Paste here/i, atBar(8));
  assert.equal((await selected(page)).startTick, 7 * BAR);
  assert.deepEqual((await selected(page)).clip, local);
  await choose(current, /^Delete/i);
  assert.equal(await regions.count(), 1);
  await regions.dblclick();
  assert.equal(await page.evaluate(() => window.__wubl.focus), 'bottom');
}

async function laneMenu(page) {
  const row = lane(page);
  await choose(row, /^Place (?!scene ).* here/i, atBar(7));
  assert.equal((await selected(page)).startTick, 6 * BAR);
  await choose(row, /^Place scene /i, atBar(9));
  const starts = () => page.evaluate(() => window.__wubl.arrangement.markers.map(m => m.tick));
  assert.deepEqual(await starts(), [8 * BAR]);
  await choose(row, /^Set loop/i, atBar(2));
  assert.deepEqual(await loop(page), { startTick: BAR, endTick: 5 * BAR, on: true });
  await choose(row, /^Add marker/i, atBar(3));
  assert.deepEqual(await starts(), [2 * BAR, 8 * BAR]);

  await lane(page, 1).dblclick({ position: atBar(4) });
  const fallback = await selected(page);
  assert.equal(fallback.startTick, 3 * BAR);
  assert.equal(fallback.slot, 1);
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+Enter');
  assert.deepEqual(await starts(), [0, 2 * BAR, 8 * BAR]);
  const { cue, longest, clips, placed } = await page.evaluate(() => {
    const s = window.__wubl;
    const clips = s.project.tracks.map(t => t.slots[s.scene]).filter(Boolean);
    const placed = s.arrangement.lanes.filter(l => l[0]?.startTick === 0 && l[0].slot === s.scene);
    return { cue: s.cue, longest: Math.max(...clips.map(c => c.lengthTicks)), clips: clips.length, placed: placed.length };
  });
  assert.equal(cue, longest);
  assert.equal(placed, clips);
}

async function automation(page) {
  // Seed the strip lanes independently of module load order.
  const parameters = await page.evaluate(bar => {
    const s = window.__wubl;
    const strip = s.automatable(0, true).filter(p => p.device.startsWith('mix:')).slice(0, 3);
    for (const { device, param, min, max } of strip) {
      s.setAutomation(device, param, [{ tick: bar, value: (min + max) / 2 }, { tick: 2 * bar, value: max }]);
    }
    return strip.map(p => p.param);
  }, BAR);
  await page.locator('[data-auto-toggle="0"]').click();
  const lanes = page.locator('[data-auto-lane="0"]');
  const shown = () => lanes.evaluateAll(rows => rows.map(row => row.dataset.autoParam));
  const volume = lanes.first();
  assert.deepEqual(await shown(), ['volume']);
  await choose(volume, /^Also show .*PAN/i, atBar(6));
  assert.deepEqual(await shown(), ['volume', 'pan']);
  await choose(lanes.last(), /^Hide this lane/i, atBar(6));
  assert.deepEqual(await shown(), ['volume']);
  await choose(volume, /^Show all .*'s automated lanes/i, atBar(6));
  assert.deepEqual(await shown(), parameters);
  await choose(volume.locator(`[data-auto-point="${BAR}"]`), /^Delete point/i);
  const remaining = () => page.evaluate(() => (window.__wubl.arrangement.automation ?? []).map(l => [l.param, l.points.map(p => p.tick)]));
  const untouched = parameters.slice(1).map(p => [p, [BAR, 2 * BAR]]);
  assert.deepEqual(await remaining(), [['volume', [2 * BAR]], ...untouched]);
  await choose(volume, /^Clear this lane/i, atBar(6));
  assert.deepEqual(await remaining(), untouched);
  assert.equal(await volume.locator('[data-auto-point]').count(), 0);
  await page.locator('[data-auto-none]').click();
}

async function recordAndFollow(page) {
  const record = page.locator('[data-midi-target="transport:record"]');
  const follow = page.locator('[data-follow]');
  const offscreen = page.locator('[data-playhead-off]');
  const overview = page.locator('[data-overview]');
  const take = lane(page).locator('.take');
  await page.locator('.tl .brace').click();
  await page.keyboard.press('Home');
  await record.click();
  await page.evaluate(() => window.__wubl.launch(0, 0));
  await take.waitFor();
  assert.equal(await page.evaluate(() => window.__wubl.openTakes[0].startTick), 0);
  const box = await overview.boundingBox();
  const lookAhead = async () => {
    await overview.click({ position: { x: box.width * 0.94, y: box.height / 2 } });
    await offscreen.waitFor();
    assert.equal(await follow.getAttribute('aria-pressed'), 'false');
  };
  await lookAhead();
  await pendingScroll(page);
  await follow.click();
  await offscreen.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('.tl .playhead').evaluate(head => {
    const x = head.getBoundingClientRect().x;
    const viewport = head.closest('.tl').getBoundingClientRect();
    return x >= viewport.left && x < viewport.right;
  }));
  await lookAhead();
  await offscreen.click();
  await offscreen.waitFor({ state: 'hidden' });
  assert.equal(await follow.getAttribute('aria-pressed'), 'true');
  await record.click();
  await page.locator('[data-midi-target="transport:play"]').click();
  await take.waitFor({ state: 'detached' });
  await page.waitForFunction(() => !window.__wubl.playing && window.__wubl.arrangement.lanes[0][0]?.slot === 0);
  const captured = await page.evaluate(() => window.__wubl.arrangement.lanes[0][0]);
  assert.equal(captured.startTick, 0);
  assert.ok(captured.lengthTicks > 0);
}

async function fileDrop(page) {
  // A group cannot be a drop target. A new empty track can take a sample.
  await page.locator('.tl').getByRole('button', { name: '+ GROUP' }).click();
  const group = await page.evaluate(() => window.__wubl.track);
  assert.match(await lane(page, group).getAttribute('aria-label'), /group has no regions/);
  await page.locator('.tl').getByRole('button', { name: '+ TRACK' }).click();
  const { track, scene } = await page.evaluate(() => {
    const { track, scene } = window.__wubl;
    return { track, scene };
  });
  const row = lane(page, track);
  await row.dblclick({ position: atBar(5) });
  assert.match(await page.evaluate(() => window.__wubl.status), /no clip to place/);
  const tone = await sourceTone(fileURLToPath(new URL('../../../', import.meta.url)));
  const dataTransfer = await page.evaluateHandle(data => {
    const files = new DataTransfer();
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    files.items.add(new File([bytes], 'lead.wav', { type: 'audio/wav' }));
    return files;
  }, tone.data);
  const box = await row.boundingBox();
  const payload = { dataTransfer, clientX: box.x + atBar(5).x, clientY: box.y + 10 };
  await row.dispatchEvent('dragover', payload);
  assert.ok(await row.evaluate(el => el.classList.contains('filedrop')));
  await row.dispatchEvent('dragleave', payload);
  assert.ok(!await row.evaluate(el => el.classList.contains('filedrop')));
  await row.dispatchEvent('dragover', payload);
  await row.dispatchEvent('drop', payload);
  await row.locator('.rg.selected').waitFor();
  assert.ok(!await row.evaluate(el => el.classList.contains('filedrop')));
  const region = await selected(page);
  assert.equal(region.startTick, 4 * BAR);
  assert.equal(region.slot, scene);
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.sample), tone.id);

  // The same drop must preserve a track whose scene slots are all occupied.
  const before = await page.evaluate(() => {
    const s = window.__wubl;
    const { track, scene, selectedTrack } = s;
    for (const clip of selectedTrack.slots) if (!clip) s.duplicateClip(track, scene);
    return s.selectedTrack.slots.map(c => c.id);
  });
  await row.dispatchEvent('drop', payload);
  await dataTransfer.dispose();
  await page.waitForFunction(() => window.__wubl.status.includes('no empty clip slot'));
  assert.deepEqual(await page.evaluate(() => window.__wubl.selectedTrack.slots.map(c => c.id)), before);
  assert.deepEqual(await selected(page), region);
}

async function torusPreview(page) {
  const track = await page.evaluate(() => {
    const s = window.__wubl;
    const track = s.addTrack();
    s.addDevice('torus', track);
    s.setLayout(l => ({ ...l, bottom: { open: true, view: 'steps', max: false } }));
    return track;
  });
  await page.locator('[data-torus-step="0:0"]').click();
  await page.locator('[data-torus-step="3:4"]').click();
  await page.evaluate(() => {
    const s = window.__wubl;
    s.placeClip(s.track, s.scene, 0, s.selectedClip.lengthTicks * 2);
  });
  const marks = lane(page, track).locator('.rg .notes path:not(.lp)');
  const xs = () => marks.evaluate(el => Array.from(el.getAttribute('d').matchAll(/M(\d+) /g), m => Number(m[1])));
  assert.deepEqual(await xs(), [0, BAR / 4, BAR, BAR * 1.25]);
  await page.evaluate(() => {
    const s = window.__wubl;
    const c = s.selectedClip;
    s.setSelectedClip({ ...c, torus: { ...c.torus, mode: 'free', once: true } });
  });
  assert.deepEqual(await xs(), [0, BAR / 4]);
  await page.evaluate(() => {
    const s = window.__wubl;
    const c = s.selectedClip;
    const events = Array.from({ length: 601 }, (_, tick) => ({ ...c.torus.events[0], tick, id: 'hit' + tick }));
    s.setSelectedClip({ ...c, torus: { ...c.torus, events } });
  });
  const displayed = await xs();
  assert.equal(displayed.length, 600);
  assert.equal(displayed.at(-1), 599);
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.torus.events.length), 601);
}

export async function exercise(page) {
  await setup(page);
  await ruler(page);
  await meter(page);
  await tempo(page);
  await keyboard(page);
  await trim(page);
  await regionMenu(page);
  await laneMenu(page);
  await automation(page);
  await recordAndFollow(page);
  await fileDrop(page);
  await torusPreview(page);
}
