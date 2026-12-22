import assert from 'node:assert/strict';
import { context, dismiss, find, ready, shortcut } from './workspace-commands.mjs';

const trackMenu = (page, index, label) => context(page, page.locator('[data-drop-track="' + index + '"]'), label);
const tracks = page => page.evaluate(() => window.__wubl.project.tracks);

async function stripControls(page) {
  for (const [label, field] of [['Mute', 'mute'], ['Solo', 'solo']]) {
    await trackMenu(page, 0, label);
    assert.equal((await tracks(page))[0][field], true);
    await trackMenu(page, 0, 'Un' + field);
    assert.equal((await tracks(page))[0][field], false);
  }
  await trackMenu(page, 0, 'Arm for recording');
  await page.locator('[data-armed="0"]').waitFor();
  await trackMenu(page, 0, 'Disarm recording');
  assert.equal(await page.evaluate(() => window.__wubl.armed), null);
  await trackMenu(page, 0, 'Bounce to audio…');
  await dismiss(page, page.getByRole('dialog', { name: 'Bounce to audio' }));
  await shortcut(page, 'Space');
  await page.waitForFunction(() => window.__wubl.songTick > 0);
  const override = async () => {
    await page.evaluate(() => window.__wubl.launch(0, 1));
    await page.waitForFunction(() => {
      const { slot, source } = window.__wubl.tracks[0];
      return slot === 1 && source === 'session';
    });
  };
  await override();
  await trackMenu(page, 0, 'Back to the timeline');
  await page.waitForFunction(() => window.__wubl.tracks[0].source !== 'session');
  await override();
  await trackMenu(page, 0, 'Stop its clip');
  await page.waitForFunction(() => window.__wubl.tracks[0].slot === null);
  await shortcut(page, 'Space');
  await page.waitForFunction(() => !window.__wubl.playing);
}

async function grouping(page) {
  const prior = await tracks(page);
  await trackMenu(page, 1, 'Put in new group');
  const grouped = await tracks(page);
  assert.ok(grouped[1].group);
  assert.equal(grouped[2].id, prior[1].id);
  assert.equal(grouped[2].output, grouped[1].id);
  await trackMenu(page, 1, 'Ungroup');
  const ungrouped = await tracks(page);
  assert.equal(ungrouped[1].id, prior[1].id);
  assert.ok(!ungrouped[1].output);
  await trackMenu(page, 1, 'Duplicate track');
  const copy = (await tracks(page))[2];
  assert.notEqual(copy.id, prior[1].id);
  assert.deepEqual(copy.slots[1].notes, prior[1].slots[1].notes);
  await trackMenu(page, 2, 'Delete track');
  const after = await tracks(page);
  assert.ok(!after.some(t => t.id === copy.id));
  assert.deepEqual(after.slice(0, 4), prior.slice(0, 4));
}

async function automation(page) {
  await page.evaluate(() => {
    const s = window.__wubl;
    const [kit, bass] = s.project.tracks.map(t => 'mix:' + t.id);
    s.setAutomation(kit, 'volume', [{ tick: 0, value: -7 }]);
    s.setAutomation(kit, 'pan', [{ tick: 0, value: 0.1 }]);
    s.setAutomation(bass, 'pan', [{ tick: 0, value: -0.1 }]);
  });
  const shown = () => page.evaluate(() => {
    const s = window.__wubl;
    return [s.layout.centre.view, s.lanesOf(0).length, s.lanesOf(1).length];
  });
  await trackMenu(page, 0, 'Show all 2 automated lanes');
  assert.deepEqual(await shown(), ['timeline', 2, 0]);
  await shortcut(page, '1');
  await trackMenu(page, 0, 'Show every automated lane');
  assert.deepEqual(await shown(), ['timeline', 2, 1]);
  await shortcut(page, '1');
  await trackMenu(page, 0, 'Hide all automation');
  assert.deepEqual(await shown(), ['groove', 0, 0]);
}

const effect = page => page.evaluate(() => window.__wubl.project.tracks[1].effects);
const card = (page, slot) => page.locator('[data-drop-chain="1:' + slot + '"] .dname');
const moduleMenu = (page, label, slot = 2) => context(page, card(page, slot), label);

async function surface(page, id) {
  await moduleMenu(page, 'Show its interface here');
  assert.ok(await page.evaluate(key => window.__wubl.cardSurface.includes(key), id));
  await moduleMenu(page, 'Show its encoders');
  assert.ok(!await page.evaluate(key => window.__wubl.cardSurface.includes(key), id));
  await find(page, 'Open fx-squash in a window');
  const floating = page.locator('[data-window="' + id + '"]');
  await floating.waitFor();
  await moduleMenu(page, 'Close its window');
  await floating.waitFor({ state: 'hidden' });
  const frame = await page.evaluateHandle(key => window.__wubl.studio.frameOf(key), id);
  assert.ok(await frame.evaluate(el => el?.isConnected));
  await moduleMenu(page, 'Reload');
  await page.waitForFunction(({ frame, id }) => {
    const s = window.__wubl;
    const mounted = s.studio.frameOf(id);
    return mounted?.isConnected && mounted !== frame && s.info(s.selectedDevice)?.status === 'streaming';
  }, { frame, id });
  await frame.dispose();
  assert.equal((await effect(page))[1].id, id);
}

async function swapInstruments(page) {
  await find(page, 'Mix');
  const before = await tracks(page);
  const instrument = index => page.locator('[data-strip="' + index + '"] [data-drop-chain="' + index + ':0"]');
  await instrument(0).dragTo(instrument(1));
  const after = await tracks(page);
  assert.deepEqual(after[0].instrument, before[1].instrument);
  assert.deepEqual(after[1].instrument, before[0].instrument);
  assert.deepEqual(after[1].effects, before[1].effects);
  await find(page, 'Undo');
  assert.deepEqual(await tracks(page), before);
}

async function moduleControls(page) {
  const id = await page.evaluate(() => {
    const s = window.__wubl;
    s.select({ track: 1, scene: 1 });
    s.addModuleAt('fx-squash', { track: 1, slot: 2 });
    const ref = s.selectedTrack.effects[1];
    s.setParam(ref.id, 'depth', 63);
    return ref.id;
  });
  await ready(page, 'first wubl');
  await find(page, 'Editor: CHAIN');
  await moduleMenu(page, 'Mix to 50%');
  assert.equal((await effect(page))[1].mix, 0.5);
  await moduleMenu(page, 'Mix to 100% wet (now 50%)');
  assert.equal((await effect(page))[1].mix, undefined);
  await moduleMenu(page, 'Copy settings');
  await page.evaluate(key => window.__wubl.setParam(key, 'depth', 31), id);
  assert.equal((await effect(page))[1].params.depth, 31);
  await moduleMenu(page, 'Paste settings');
  assert.equal((await effect(page))[1].params.depth, 63);
  const old = await effect(page);
  await moduleMenu(page, 'Move left');
  assert.deepEqual(await effect(page), [old[1], old[0]]);
  await moduleMenu(page, 'Move right', 1);
  assert.deepEqual(await effect(page), old);
  await surface(page, id);
  await find(page, 'Sidebar: PARAMS');
  const depth = page.locator('[data-midi-target="param:1:2:depth"]');
  assert.equal(await depth.getAttribute('aria-valuenow'), '63');
  await context(page, depth, /^Reset to /);
  assert.equal((await effect(page))[1].params.depth, 50);
}

export async function workspaceMenus(page) {
  await shortcut(page, 'Shift+Digit1');
  await stripControls(page);
  await grouping(page);
  await automation(page);
  await moduleControls(page);
  await swapInstruments(page);
}
