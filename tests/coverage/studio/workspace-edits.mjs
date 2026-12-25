import assert from 'node:assert/strict';
import { dismiss, find, ready, shortcut } from './workspace-commands.mjs';

const readClip = page => page.evaluate(() => window.__wubl.selectedClip);

async function clipCommands(page) {
  await page.evaluate(() => window.__wubl.select({ track: 0, scene: 0 }));
  const original = await readClip(page);
  await find(page, 'Copy clip');
  assert.deepEqual(await page.evaluate(() => window.__wubl.clipboard), original);
  await page.evaluate(() => window.__wubl.select({ scene: 4 }));
  assert.equal(await readClip(page), null);
  await find(page, 'Paste clip');
  const pasted = await readClip(page);
  assert.notEqual(pasted.id, original.id);
  assert.deepEqual(pasted, { ...original, id: pasted.id });
  await find(page, 'Duplicate clip');
  const duplicate = await readClip(page);
  assert.equal(await page.evaluate(() => window.__wubl.scene), 6);
  assert.notEqual(duplicate.id, pasted.id);
  assert.deepEqual(duplicate, { ...pasted, id: duplicate.id });

  // One independent off-grid phrase. The two source slots must stay unedited.
  await page.evaluate(() => window.__wubl.setNotes(notes => [
    { ...notes[0], tick: 20, dur: 100 }, { ...notes[1], tick: 505, dur: 150 },
  ]));
  await find(page, 'Quantise clip');
  assert.deepEqual((await readClip(page)).notes.map(n => n.tick), [0, 480]);
  await find(page, 'Legato clip');
  const edited = await readClip(page);
  assert.deepEqual(edited.notes.map(n => n.dur), [480, edited.lengthTicks - 480]);
  const slots = await page.evaluate(() => window.__wubl.selectedTrack.slots);
  assert.deepEqual([slots[0], slots[4]], [original, pasted]);

  await find(page, 'Duplicate scene');
  const copy = await readClip(page);
  assert.equal(await page.evaluate(() => window.__wubl.scene), 7);
  assert.notEqual(copy.id, edited.id);
  assert.deepEqual(copy.notes, edited.notes);
  await page.evaluate(() => window.__wubl.select({ scene: 6 }));
  await find(page, 'Insert empty scene below');
  assert.equal(await page.evaluate(() => window.__wubl.scene), 7);
  assert.ok(await page.evaluate(() => window.__wubl.project.tracks.every(t => !t.slots[7])));
  assert.deepEqual(await page.evaluate(() => window.__wubl.selectedTrack.slots[8]), copy);
}

async function duplicateCommands(page) {
  await page.evaluate(() => window.__wubl.select({ track: 1, scene: 1, module: 1 }));
  const read = () => page.evaluate(() => window.__wubl.project.tracks);
  const old = await read();
  await find(page, 'Duplicate selected module');
  const effects = (await read())[1].effects;
  assert.equal(effects.length, 2);
  assert.notEqual(effects[1].id, effects[0].id);
  assert.deepEqual(effects[1], { ...effects[0], id: effects[1].id });
  await find(page, 'Undo');
  assert.deepEqual(await read(), old);
  await find(page, 'Duplicate track');
  const tracks = await read();
  assert.equal(tracks[1].id, old[1].id);
  assert.equal(tracks[3].id, old[2].id);
  assert.notEqual(tracks[2].id, old[1].id);
  assert.notEqual(tracks[2].instrument.id, old[1].instrument.id);
  assert.deepEqual(tracks[2].slots[1].notes, old[1].slots[1].notes);
  await find(page, 'Undo');
  assert.deepEqual(await read(), old);
  await ready(page, 'first wubl');
}

async function regionCommands(page) {
  await page.evaluate(() => window.__wubl.select({ track: 0, scene: 0 }));
  const lane = () => page.evaluate(() => window.__wubl.arrangement.lanes[0]);
  assert.deepEqual(await lane(), []);
  await find(page, 'Place selected clip at the position');
  const [region] = await lane();
  assert.deepEqual([region.slot, region.startTick, region.lengthTicks], [0, 0, 3840]);
  await find(page, 'Duplicate region');
  const [first, second] = await lane();
  assert.deepEqual(first, region);
  assert.notEqual(second.id, first.id);
  assert.equal(second.startTick, 3840);
  await find(page, 'Delete region');
  assert.deepEqual(await lane(), [first]);
  await find(page, 'Undo');
  assert.deepEqual(await lane(), [first, second]);
  await find(page, 'Redo');
  assert.deepEqual(await lane(), [first]);
  await find(page, 'History');
  const history = page.getByRole('dialog', { name: 'History' });
  assert.equal(await history.locator('.now').getAttribute('data-row'), String(await page.evaluate(() => window.__wubl.undoCount)));
  await dismiss(page, history);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.selectRegion(0, s.arrangement.lanes[0][0].id);
    s.setCue(1920);
  });
  await find(page, 'Split region at the playhead');
  assert.deepEqual((await lane()).map(r => [r.startTick, r.lengthTicks]), [[0, 1920], [1920, 1920]]);
  await find(page, 'Go to song start');
  assert.equal(await page.evaluate(() => window.__wubl.cue), 0);
  await find(page, 'Place selected scene at the position');
  const { lanes, markers } = await page.evaluate(() => window.__wubl.arrangement);
  assert.deepEqual(markers, [{ tick: 0, name: 'INTRO' }]);
  assert.deepEqual(lanes.slice(0, 4).map(l => l.map(r => r.slot)), [[0], [], [0], [0]]);
}

async function transportCommands(page) {
  for (const [control, field] of [['Record', 'rec'], ['Metronome', 'metronome'], ['Loop', 'loop']]) {
    for (const on of [true, false]) {
      await find(page, control + (on ? ' on' : ' off'));
      assert.equal(await page.evaluate(key => {
        const s = window.__wubl;
        return key === 'loop' ? s.arrangement.loop.on : s[key];
      }, field), on);
    }
  }
  await find(page, 'Tap tempo');
  assert.equal(await page.evaluate(() => window.__wubl.taps.length), 1);
  await find(page, 'Play');
  await page.waitForFunction(() => window.__wubl.playing && window.__wubl.songTick > 0);
  await find(page, 'Stop');
  await page.waitForFunction(() => !window.__wubl.playing);
  // One-step launch makes the transition observable without depending on wall time.
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setLaunchQuantum(240);
    s.launch(0, 0);
  });
  await page.waitForFunction(() => window.__wubl.grooveOnly && window.__wubl.tracks[0].slot === 0);
  await find(page, 'Bring the song in under GROOVE (groove only)');
  await page.waitForFunction(() => !window.__wubl.grooveOnly && window.__wubl.songTick > 0);
  assert.equal(await page.evaluate(() => window.__wubl.tracks[0].source), 'session');
  await find(page, 'Back to timeline (every track)');
  await page.waitForFunction(() => window.__wubl.tracks.every(t => t.source !== 'session'));
  await find(page, 'Stop all clips');
  await page.waitForFunction(() => window.__wubl.tracks.every(t => t.slot === null));
  await find(page, 'Stop');
  await page.waitForFunction(() => !window.__wubl.playing);
}

export async function workspaceEdits(page) {
  await shortcut(page, 'Shift+Digit1');
  await duplicateCommands(page);
  await regionCommands(page);
  await transportCommands(page);
  await clipCommands(page);
}
