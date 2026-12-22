import assert from 'node:assert/strict';

const pane = 'Open, close, maximise panes; focus';
const views = 'Centre / bottom / right view';
const presets = 'Use, save, delete a layout';
const zoom = 'Zoom, scroll, overview, follow the playhead';

async function resize(trace) {
  const page = trace.page;
  const resized = await trace.human('Resize the bottom pane', async () => {
    const handle = page.getByRole('separator', { name: 'Resize editor' });
    const { x, y, width, height } = await handle.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + height / 2 - 20);
    await page.mouse.up();
  });
  assert.equal(resized.bottomHeight, '320');
  const reset = await trace.human('Reset pane sizes, forget saved layouts', () =>
    trace.setting('layout.pane_sizes', row => row.locator('button.go').click()), 'Reset pane sizes');
  assert.equal(reset.bottomHeight, null);
}

async function region(trace) {
  const page = trace.page;
  const state = await trace.human('Select a region', () => page.locator('[data-lane="1"] button.rg').first().click());
  const first = state.project.arrangement.lanes[1][0];
  const selected = state.selected.region;
  assert.equal(selected.id, first.id);
  const copied = await trace.shortcut('Copy a region', 'ControlOrMeta+c');
  assert.deepEqual(copied.regionClipboard, first);
  const click = control => () => page.locator('[data-' + control + ']').click();
  const larger = await trace.human(zoom, click('zoom-in-x'), 'Zoom in across the timeline');
  assert.ok(larger.zoom.across);
  const fit = await trace.human(zoom, click('zoom-fit'), 'Fit the timeline');
  assert.equal(fit.zoom.across, false);
  for (const follow of [false, true]) {
    const changed = await trace.human(zoom, click('follow'), 'Follow playhead ' + (follow ? 'on' : 'off'));
    assert.equal(changed.zoom.follow, follow);
  }
  assert.deepEqual((await trace.capture()).project, state.project);
}

export async function controls(trace) {
  const tapped = await trace.human('Tap tempo', () => trace.page.locator('[title="Tap tempo"] button').evaluate(async button => {
    let time = performance.now();
    Object.defineProperty(performance, 'now', { value: () => time, configurable: true });
    try {
      button.click();
      await new Promise(done => setTimeout(done, 0));
      time += 600;
      button.click();
      await new Promise(done => setTimeout(done, 0));
    } finally {
      delete performance.now;
    }
  }), 'Two TAP clicks with a controlled 600 ms interval');
  assert.equal(tapped.project.bpm, 100);
  const saved = await trace.run('layout', { save: 'Rehearsal' }, presets);
  assert.ok(saved.saved.includes('REHEARSAL'));
  const timeline = await trace.run('layout', { centre: 'timeline', focus: 'centre', bottom_open: true }, [views, pane]);
  assert.equal(timeline.layout.centre.view, 'timeline');
  assert.equal(timeline.focus, 'centre');
  await region(trace);
  await resize(trace);
  const restored = await trace.run('layout', { use: 'Rehearsal' }, presets);
  assert.deepEqual(restored.layout, saved.layout);
  const removed = await trace.run('layout', { delete: 'Rehearsal' }, presets);
  assert.ok(!removed.saved.includes('REHEARSAL'));
}

export async function transport(trace) {
  const { page } = trace;
  const slot = async (track, wanted) => page.waitForFunction(([index, expected]) =>
    window.__wubl.tracks[index]?.slot === expected, [track - 1, wanted === null ? null : wanted - 1]);
  const audible = () => page.waitForFunction(() => window.__wubl.playing && Math.max(...window.__wubl.meters.master) > 0.01);
  const clip = { track: 1, slot: 2 };
  assert.equal((await trace.run('transport.launch_clip', clip)).playing, true);
  await slot(1, 2);
  await audible();
  assert.ok(await page.evaluate(() => window.__wubl.grooveOnly && window.__wubl.songTick === null));
  await trace.run('transport.play_song');
  await page.waitForFunction(() => window.__wubl.songTick !== null);
  await trace.run('track.back_to_timeline', { track: 1 });
  await page.waitForFunction(() => window.__wubl.tracks[0].source === 'timeline');
  await trace.run('scene.launch', { scene: 3 });
  await slot(1, 3);
  await trace.run('track.stop', { track: 1 });
  await slot(1, null);
  await trace.run('clip.launch', clip);
  await slot(1, 2);
  await trace.run('clip.stop', clip);
  await slot(1, null);
  await trace.run('transport.launch_scene', { scene: 2 });
  await slot(1, 2);
  await trace.run('transport.stop_clips');
  await page.waitForFunction(() => window.__wubl.tracks.every(t => t.slot === null));
  await trace.run('timeline.back_to_timeline');
  await page.waitForFunction(() => window.__wubl.tracks.every(t => t.source === 'timeline'));
  assert.equal((await trace.shortcut('Stop', 'Space')).playing, false);
  assert.equal((await trace.run('transport.play')).playing, true);
  await audible();
  await trace.run('timeline.seek', { bar: 3 });
  await page.waitForFunction(() => window.__wubl.songTick >= window.__wubl.cue);
  assert.equal((await trace.run('transport.stop')).playing, false);
}
