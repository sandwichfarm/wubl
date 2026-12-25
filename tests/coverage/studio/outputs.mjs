import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Use the same small, bundled session as the render-control tests.
export async function configure(page) {
  await page.addInitScript(() => {
    if (self === top) history.replaceState(history.state, '', '?starter');
  });
}

async function oneBar(page) {
  await page.waitForFunction(() => window.__wubl.devices.length && window.__wubl.devices.every(d => d.status !== 'loading'));
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setBpm(120);
    const [kit, bass] = s.project.tracks;
    // Double the bass line on keys to give the masking meter an overlapping pair.
    [kit.slots[0], bass.slots[1], bass.slots[1]].forEach((clip, i) => {
      s.setClip(i, 7, { ...clip, id: `review-${i}` });
    });
    s.select({ track: 0, scene: 7 });
    s.editContext(c => ({ ...c, brief: { genre: ['house'], text: 'Warm, wide bass. Avoid bright highs.' } }), 'brief');
    s.setLayout(l => ({ ...l, right: { open: true, view: 'ears' } }));
  });
}

async function readings(page) {
  const panel = page.locator('[data-ears]');
  await panel.locator('[data-ears-render]').click();
  await panel.locator('[data-ears-against], .err').first().waitFor();
  assert.equal(await panel.locator('.err').count(), 0);
  const summary = await page.evaluate(() => {
    const { id, label, seconds, loudness } = window.__wubl.ears;
    return { id, label, seconds, lufs: loudness.integrated_lufs };
  });
  assert.equal(summary.label, 'scene 8');
  assert.equal(summary.seconds, 2);
  assert.ok(Number.isFinite(summary.lufs));
  assert.equal(await panel.locator('.bars span').count(), 1);
  assert.equal(await panel.locator('[data-ears-stereo] .band').count(), 7);
  const masking = panel.locator('[data-ears-masking] li');
  assert.ok(await masking.filter({ hasText: /SUB.*KEYS/s }).count() > 0);
  assert.match(await panel.locator('[data-ears-caveats]').innerText(), /LUFS/);
  assert.match(await panel.locator('.intent').innerText(), /warm.*avoid bright/i);
  assert.ok(await panel.locator('[data-ears-readings] li').count() > 0);

  const profile = panel.locator('[data-ears-against] select');
  const against = panel.locator('[data-ears-against] b');
  assert.match(await against.innerText(), /house/i);
  await profile.selectOption('bass');
  assert.match(await against.innerText(), /bass music/i);
  assert.equal(await page.evaluate(() => window.__wubl.project.context.brief.targets.profile), 'bass');
  await profile.selectOption('');
  assert.match(await against.innerText(), /house/i);
  await page.evaluate(() => {
    const targets = { low: { max: 0 }, mid: { min: -20, max: -4 }, high: { min: -30, max: -6 }, tilt: { min: -10, max: -3 } };
    window.__wubl.editContext(c => ({ ...c, brief: { ...c.brief, targets } }), 'custom targets');
  });
  assert.match(await against.innerText(), /your targets/i);
  assert.equal(await panel.locator('[data-ears-readings]').count(), 0);
  assert.equal(await page.evaluate(() => window.__wubl.ears.id), summary.id);
  return summary.id;
}

async function stopAnalysis(page, previous) {
  // A slow worker must be cancellable after rendering has finished. Withhold
  // its next reply while still transferring the real PCM and running analysis.
  const analysis = await page.evaluateHandle(() => {
    const s = window.__wubl;
    s.placeClip(0, 7, 3840);
    s.setLoop(() => ({ startTick: 3840, endTick: 7680, on: true }));
    const state = { held: false };
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.kind === 'analyse') {
        Worker.prototype.postMessage = send;
        this.onmessage = () => { state.held = true; };
      }
      return send.call(this, message, ...args);
    };
    return state;
  });
  const render = page.locator('[data-ears-render]');
  await render.click();
  await page.waitForFunction(state => state.held, analysis);
  await analysis.dispose();
  await page.locator('[data-ears-cancel]').click();
  await render.waitFor();
  assert.equal(await page.evaluate(() => window.__wubl.ears.id), previous);
  assert.equal(await page.locator('[data-ears] .err').count(), 0);

  await page.evaluate(() => window.__wubl.setLoop(l => ({ ...l, endTick: 3840 * 300 })));
  await render.click();
  assert.match(await page.locator('[data-ears] .err').innerText(), /at most 180 s/);
  assert.equal(await page.evaluate(() => window.__wubl.ears.id), previous);
  await page.evaluate(() => window.__wubl.setLoop(l => ({ ...l, endTick: 7680 })));
  await render.click();
  await page.waitForFunction(() => window.__wubl.ears?.label === 'loop');
  assert.equal(await page.locator('[data-ears] .err').count(), 0);
  assert.equal(await page.evaluate(() => window.__wubl.ears.perBar[0].bar), 2);
}

async function returnStem(page) {
  await page.evaluate(() => window.__wubl.setSend(0, 0, { db: -6 }));
  await page.locator('[data-export-open]').click();
  const options = page.locator('[data-export-stage="options"]');
  for (const name of ['LOOP', 'STEMS', '0s']) {
    await options.getByRole('button', { name, exact: true }).click();
  }
  const bus = options.locator('[data-stem="RETURN A"]');
  assert.equal(await bus.getAttribute('aria-checked'), 'true');
  assert.equal(await options.locator('[data-stem="RETURN B"]').count(), 0);
  for (const track of await options.locator('[data-stem]:enabled:not([data-stem^="RETURN"])').all()) {
    await track.click();
  }
  const go = options.locator('[data-export-go]');
  await bus.click();
  assert.ok(await go.isDisabled());
  await bus.click();
  assert.ok(await go.isEnabled());
  const [file] = await Promise.all([page.waitForEvent('download'), go.click()]);
  await page.locator('[data-export-stage="done"]').waitFor();
  assert.match(file.suggestedFilename(), /-loop-return-A\.wav$/);
  assert.equal(await page.locator('[data-export-file]').count(), 1);
  const wav = await readFile(await file.path());
  assert.equal(wav.readUInt32LE(24), 48000);
  assert.equal(wav.length, 44 + 2 * 48000 * 4);
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt16LE(34), 16);
  const pcm = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2);
  assert.ok(pcm.some(x => Math.abs(x) > 1024), 'return carries the drum send');
  await page.locator('[data-export-close]').click();
}

// Pause the guest at the module boundary. Real renders finish too quickly
// to reliably exercise the controls between the first and last audio blocks.
async function pauseBounce(page) {
  const gate = await page.evaluateHandle(() => {
    const { studio } = window.__wubl;
    const { handle } = [...studio.devices.values()].find(d => d.info.track === 0 && d.info.slot === 0);
    const original = handle.send;
    const pending = [];
    handle.send = function (message, ...args) {
      if (studio.renderScheduler && message.type === 'render') {
        pending.push(() => original.call(handle, message, ...args));
      } else original.call(handle, message, ...args);
    };
    return {
      pending,
      release(resume) {
        handle.send = original;
        if (resume) for (const send of pending) send();
      },
    };
  });
  await page.locator('[data-bounce-go]').click();
  await page.waitForFunction(g => g.pending.length > 0, gate);
  return async resume => {
    await gate.evaluate((g, go) => g.release(go), resume);
    await gate.dispose();
  };
}

async function checkAudioClip(page, expected) {
  const saved = await page.evaluate(() => {
    const s = window.__wubl;
    const clip = s.selectedTrack.slots[s.scene];
    return {
      track: s.track, slot: s.scene, instrument: s.selectedTrack.instrument?.kind,
      name: clip.name, ticks: clip.lengthTicks, frames: clip.audio?.frames, id: clip.audio?.sample,
    };
  });
  const { id, ...clip } = saved;
  assert.deepEqual(clip, { instrument: 'sampler', ticks: 3840, ...expected });
  await page.waitForFunction(sample => window.__wubl.samples.some(s => s.id === sample), id);
  return id;
}

async function backgroundBounce(page) {
  await page.keyboard.press('ControlOrMeta+b');
  const dialog = page.locator('[data-bounce-dialog]');
  const target = dialog.locator('[data-bounce-into]');
  assert.equal(await target.inputValue(), '4:7');
  assert.equal(await target.locator('[value="0:7"]').count(), 0, 'the source clip cannot be overwritten');
  await dialog.locator('[data-bounce-what] [data-v=scene]').click();
  const track = dialog.locator('[data-bounce-track]');
  await track.selectOption('-1');
  const tap = dialog.locator('[data-bounce-tap] .on');
  assert.equal(await tap.getAttribute('data-v'), 'post-fader');
  await dialog.locator('[data-bounce-what] [data-v=loop]').click();
  assert.equal(await track.inputValue(), '-1');

  const cancel = await pauseBounce(page);
  await dialog.locator('[data-bounce-hide]').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bounce-show]').click();
  await dialog.locator('[data-bounce-cancel]').click();
  await dialog.locator('[data-bounce-go]').waitFor();
  await cancel(false);
  assert.match(await dialog.locator('[data-bounce-result]').innerText(), /cancel/i);
  assert.equal(await page.evaluate(() => window.__wubl.project.tracks[4].slots[7]), null);

  await dialog.locator('[data-bounce-what] [data-v=scene]').click();
  await track.selectOption('1');
  assert.equal(await tap.getAttribute('data-v'), 'post-fx');
  const finish = await pauseBounce(page);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await finish(true);
  await page.waitForFunction(() => window.__wubl.bounceDialog === null);
  return checkAudioClip(page, { name: 'SCENE 8', track: 4, slot: 7, frames: 96000 });
}

async function clipWithTail(page) {
  await page.evaluate(() => window.__wubl.select({ track: 0, scene: 7 }));
  await page.keyboard.press('ControlOrMeta+b');
  const dialog = page.locator('[data-bounce-dialog]');
  await dialog.locator('[data-bounce-what] [data-v=scene]').click();
  await dialog.locator('[data-bounce-track]').selectOption('-1');
  await dialog.locator('[data-bounce-what] [data-v=clip]').click();
  assert.equal(await dialog.locator('[data-bounce-tap] .on').getAttribute('data-v'), 'post-fx');
  await dialog.locator('[data-bounce-tap] [data-v=post-fader]').click();
  await dialog.locator('[data-bounce-tail] [data-v="1"]').click();
  await dialog.locator('[data-bounce-into]').selectOption('5:2');
  await dialog.press('Enter');
  await dialog.getByRole('button', { name: 'DONE' }).waitFor();
  assert.match(await dialog.locator('[data-bounce-result]').innerText(), /slot 3.*4\.0 s/);
  const sample = await checkAudioClip(page, { name: 'INTRO', track: 5, slot: 2, frames: 192000 });
  await dialog.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  return sample;
}

async function emptyScene(page) {
  // A project with clips on every track has no implicit destination.
  await page.evaluate(() => {
    const s = window.__wubl;
    for (const track of [6, 7]) {
      s.setClip(track, 0, { id: `draft-${track}`, name: 'DRAFT', lengthTicks: 3840, notes: [] });
    }
    s.select({ track: 7, scene: 15 });
  });
  await page.keyboard.press('ControlOrMeta+b');
  const dialog = page.locator('[data-bounce-dialog]');
  const target = dialog.locator('[data-bounce-into]');
  await dialog.waitFor();
  assert.ok(await dialog.locator('[data-bounce-what] [data-v=clip]').isDisabled());
  assert.equal(await target.inputValue(), '');
  const go = dialog.locator('[data-bounce-go]');
  assert.ok(await go.isDisabled());
  await target.selectOption('4:15');
  await go.click();
  assert.match(await dialog.locator('[data-bounce-result]').innerText(), /scene 16 is empty/i);
  assert.equal(await page.evaluate(() => window.__wubl.project.tracks[4].slots[15]), null);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
}

async function missingInstrument(page) {
  // Two voices share a frequency band in the same bar but play at different
  // times. They should show as a bar-level clash, never simultaneous masking.
  await page.evaluate(() => {
    const s = window.__wubl;
    for (const track of [1, 2]) {
      const note = { pitch: 72, tick: (track - 1) * 1920, dur: 720, vel: 1 };
      s.editTrack(track, t => ({ ...t, volume: -4, pan: 0 }));
      s.placeTimelineClip(track, 3840, { id: `part-${track}`, name: 'PART', lengthTicks: 3840, notes: [note] });
    }
    const { studio } = s;
    const kit = [...studio.devices.values()].find(d => d.info.track === 0 && d.info.slot === 0);
    studio.recover = async () => [];
    studio.autoRecover = () => false;
    studio.stopDevice(kit, 'instrument unavailable');
  });
  await page.locator('[data-ears-render]').click();
  assert.match(await page.locator('[data-ears] .warn').innerText(), /1 KIT/);
  assert.equal(await page.evaluate(() => window.__wubl.ears.stems[0].lufs), null);
  assert.equal(await page.locator('[data-ears-masking]').count(), 0);
  assert.match(await page.locator('[data-ears] .obs').innerText(), /SUB.*KEYS/s);
}

export async function exercise(page) {
  await oneBar(page);
  const previous = await readings(page);
  await stopAnalysis(page, previous);
  await returnStem(page);
  const scene = await backgroundBounce(page);
  const clip = await clipWithTail(page);
  assert.notEqual(scene, clip);
  await emptyScene(page);
  await missingInstrument(page);
}
