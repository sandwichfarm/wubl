import assert from 'node:assert/strict';

/** Drive the selected MIDI port. The audio clock, device parameters, arrangement
 * and undo stack all belong to the running studio. No controller imports. */
export async function performanceEdits({ page, click, wait, phase, shot }) {
  const down = cc => [176, cc, 127], up = cc => [176, cc, 0];
  const snapshot = () => page.evaluate(() => JSON.stringify([window.__wubl.undoCount, window.__wubl.project]));
  for (const port of ['p1', 'p2', 'p3']) {
    const member = pad => port === 'p3' && pad >= 36 ? 1 : 0;
    const on = pad => [144 + member(pad), pad, 90], off = pad => [128 + member(pad), pad, 0];
    await click('[data-push-scan]');
    await phase('ready');
    await page.locator('[data-push-input]').selectOption(port);
    await page.locator('[data-push-output]').selectOption(port);
    await click('[data-push-connect]');
    await phase('active');
    const play = (...events) => page.evaluate(({ port, events }) => {
      for (const e of events) {
        if (Array.isArray(e)) window.rig.input(port, ...e);
        else window.rig.press(port, e);
      }
    }, { port, events });
    const before = await snapshot();
    const undo = async () => {
      await play(119);
      assert.equal(await snapshot(), before, port + ' must restore the complete project in one undo');
    };

    // Launch KIT. Select Snare without playing it and record the softest fixed
    // velocity. Change from 1/4T to 1/32T between attack and release.
    await play(on(92), off(92));
    await wait(() => window.__wubl.playing && window.__wubl.tracks[0].slot === 0);
    await play(down(49), 50, up(49), down(48), on(37), off(37), up(48), 37, 86);
    await wait(() => window.__wubl.pushView.frame.lines[0].includes('16 VEL'));
    if (port === 'p2') await shot('push2-velocities');
    await play(on(40), 43, off(40), 86, 85);
    await wait(() => !window.__wubl.playing && !window.__wubl.rec);
    const note = await page.evaluate(() => window.__wubl.selectedClip.notes.find(n => n.pitch === 37 && n.vel === 8 / 127));
    assert.equal(note?.dur, 640, 'record at the grid selected on attack');
    assert.equal(note.tick % 640, 0);
    await undo();

    // At bar two, revealing the first device lane is read-only. Adding Shift
    // writes its value at the cue, and redo must restore that exact edit.
    await play(113, [176, 78, 1], 110, down(89), on(0), off(0), up(89));
    assert.equal(await snapshot(), before);
    assert.equal(await page.evaluate(() => window.__wubl.lanesOf(0).some(l => l.param === 'kick_tune')), true);
    await play(down(89), down(49), on(0), off(0), up(49), up(89));
    const point = await page.evaluate(() => {
      const s = window.__wubl, d = s.selectedTrack.instrument;
      const spec = s.hello(d).params.find(p => p.id === 'kick_tune');
      const lane = s.project.arrangement.automation.find(l => l.device === d.id && l.param === spec.id);
      return { actual: lane?.points, value: s.paramValue(d, spec) };
    });
    assert.deepEqual(point.actual, [{ tick: 3840, value: point.value }]);
    const written = await snapshot();
    await undo();
    await play(down(49), 119, up(49));
    assert.equal(await snapshot(), written);
    await undo();

    // Placing a region is guarded because it can overwrite existing material.
    await play(113, 108);
    assert.equal(await snapshot(), before);
    await play(down(49), 108, up(49));
    const regions = await page.evaluate(() => window.__wubl.project.arrangement.lanes[0].map(r => [r.slot, r.startTick]));
    assert.deepEqual(regions, [[0, 3840]]);
    await undo();
    await play([176, 78, 127]); // restore the cue for the next model

    // Independent timeline clips do not represent the remembered Groove slot.
    await page.evaluate(() => {
      const s = window.__wubl;
      s.placeTimelineClip(0, 7680, { ...s.selectedClip, id: 'independent', name: 'Independent' });
    });
    const selected = await snapshot();
    await play(113, down(49), 108, 109, up(49), 88);
    assert.equal(await snapshot(), selected, 'independent selection never places or duplicates a stale slot');
    await undo();
    await click('[data-push-disconnect]');
    await phase('idle');
  }
}

export async function recordingAcrossLaunch({ page, click, wait }) {
  await click('[data-push-virtual="push2"]');
  const launch = async () => page.evaluate(() => {
    const s = window.__wubl;
    s.setLaunchQuantum(960);
    s.push.handle([0x90, 92, 127]); s.push.handle([0x80, 92, 0]);
  });
  await launch();
  await wait(() => window.__wubl.tracks[0].slot === 0);
  const before = await page.evaluate(() => JSON.stringify(window.__wubl.project.tracks[0].slots[1]));
  await click('[data-cc="50"]');
  await click('[data-cc="86"]');
  await page.locator('[data-pad="37"]').hover();
  await page.mouse.down();
  // Launch the next clip from elsewhere in the studio while the Snare pad is down.
  await page.evaluate(() => window.__wubl.launch(0, 1));
  await wait(() => window.__wubl.tracks[0].slot === 1);
  await page.mouse.up();
  const result = await page.evaluate(() => {
    const [a, b] = window.__wubl.project.tracks[0].slots;
    return { recorded: a.notes.some(n => n.pitch === 37 && n.vel === 102 / 127), unchanged: JSON.stringify(b) };
  });
  assert.equal(result.recorded, true, 'record into the clip that was playing at note-on');
  assert.equal(result.unchanged, before, 'the next clip stays unchanged');

  await click('[data-cc="86"]');
  await click('[data-cc="85"]');
  await wait(() => !window.__wubl.playing);
  await click('[data-cc="51"]');
  assert.deepEqual(await page.evaluate(() => {
    const s = window.__wubl;
    const press = cc => { s.push.handle([176, cc, 127]); s.push.handle([176, cc, 0]); };
    // All three controls may arrive in the same frame over USB.
    press(86); press(43);
    const scheduler = s.studio.scheduler;
    const state = [scheduler.recording, scheduler.playing, scheduler.grooveOnly];
    press(86);
    return [...state, scheduler.recording];
  }), [true, true, false, false]);
}
