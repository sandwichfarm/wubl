import assert from 'node:assert/strict';

// One bar at 120 BPM. Captured twice on the original fcdf6ae9 Studio build.
// The three SHA-256 digests cover every interleaved Float32 sample, including
// the post-effect output that feeds the vocoder. The WAV is a separate export.
const reference = {
  master: '6e9b81732b5f5b73220ce3eb7e81e626cb6ba3129e8cb6d5c33838e14cbafe21',
  source: '81a1847d209a93ca18ba05dec8daaf3adea693af36da0cce20fbaa4537feb477',
  vocoder: '683c0fd5ac9810d29ea021a698a2f85db3467b3b72e90eb26d9c0d3ff735c453',
  wav: '7600754e3973d3578c9c01fa3c230bb86db7012b3b4ef117a844f39e6df470c2',
};

/** Place the same typed notes and native-unit automation through ordinary Studio edits. */
export async function arrange(page) {
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New project/ }).click();
  await page.waitForFunction(() => window.__wubl.project.name === 'untitled' && !window.__wubl.devices.length);
  const result = await page.evaluate(() => {
    const s = window.__wubl;
    s.usePreset('MIX');
    s.setBpm(120);
    s.createClip(0, 0);
    s.addDevice('acid', 0);
    s.addDevice('fx-saturate', 0);
    const { instrument, effects: [effect] } = s.project.tracks[0];
    const patch = { wave: 0, tune: 0, slide: 20, cutoff: 960, reso: 0.4, envmod: 0.5, drive: 0.25, poles: 1 };
    for (const [param, value] of Object.entries(patch)) s.setParam(instrument.id, param, value);
    s.setParam(effect.id, 'drive', 8);
    s.setParam(effect.id, 'mix', 75);
    s.setClipNotes(0, 0, () => [48, 55, 60, 63].map((pitch, beat) => ({
      pitch, tick: 960 * beat, dur: 480, vel: 0.75,
    })));
    s.createClip(0, 1);
    s.setClipNotes(0, 1, () => [
      { pitch: 49, tick: 24, dur: 360, vel: 0.4, fx: [{ id: 'accent', value: 0.95 }] },
      { pitch: 56, tick: 384, dur: 240, vel: 0.75, fx: [{ id: 'slide', value: 1 }, { id: 'p:cutoff', value: 1800 }] },
    ]);
    s.addDevice('op1-vocoder', 1);
    s.setParam(s.project.tracks[1].instrument.id, 'mix', 99);
    s.createClip(1, 0);
    s.setClipNotes(1, 0, () => [{ pitch: 64, tick: 0, dur: 3600, vel: 0.8 }]);
    const connected = s.setSidechain(1, 0);
    const loop = s.setSidechain(0, 1);
    const placed = s.placeScene(0, 0);
    s.setAutomation(instrument.id, 'cutoff', [{ tick: 0, value: 960 }, { tick: 1920, value: 3840 }, { tick: 3600, value: 480 }]);
    s.setAutomation(effect.id, 'drive', [{ tick: 0, value: 8 }, { tick: 2400, value: 15 }, { tick: 3600, value: 2 }]);
    return { connected, loop, placed };
  });
  assert.deepEqual(result, { connected: true, loop: false, placed: true });
}

/** Read both the saved slot and the running instance. Null denotes an unpinned historical slot. */
export async function checkRack(page, choices) {
  await page.waitForFunction(expected => {
    const s = window.__wubl;
    const [a, b] = s.project.tracks;
    const refs = [a.instrument, a.effects[0], b.instrument];
    return s.devices.length === 3 && refs.every((ref, i) => {
      const current = ref && s.studio.deviceInfo(ref.id);
      return current?.status === 'streaming' && (ref.pin?.projection ?? null) === expected[i]
        && current.pin?.projection === (expected[i] ?? 'iframe') && current.pin?.protocol === (expected[i] ? 'flow' : 'napplet');
    });
  }, choices);
  const rack = await page.evaluate(async () => {
    const s = window.__wubl;
    const [a, b] = s.project.tracks;
    return Promise.all([a.instrument, a.effects[0], b.instrument].map(async ref => {
      const device = s.studio.deviceInfo(ref.id);
      const file = await s.moduleBytes(ref.kind, ref.pin ?? null);
      const bytes = file.wasm ?? new TextEncoder().encode(file.html);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const frame = document.querySelector('iframe[data-instance="' + ref.id + '"]');
      return {
        id: ref.id, kind: ref.kind, stored: ref.pin, running: device.pin,
        hash: Array.from(digest, b => b.toString(16).padStart(2, '0')).join(''),
        wasm: !!file.wasm && WebAssembly.validate(file.wasm), sandbox: frame?.sandbox.value,
      };
    }));
  });
  assert.deepEqual(rack.map(r => r.kind), ['acid', 'fx-saturate', 'op1-vocoder']);
  for (const [i, device] of rack.entries()) {
    const projection = choices[i] ?? 'iframe';
    const pin = { protocol: choices[i] ? 'flow' : 'napplet', projection, hash: device.hash };
    assert.deepEqual(device.running, pin);
    assert.deepEqual(device.stored, choices[i] ? pin : undefined);
    assert.equal(device.wasm, projection === 'wasm');
    assert.equal(device.sandbox, device.wasm ? undefined : 'allow-scripts');
  }
  return rack.map(d => d.id);
}

async function captureAudio(page, { exportFile = true, scene = false } = {}) {
  const result = await page.evaluate(async options => {
    const { studio } = window.__wubl;
    const region = options.scene ? [{ row: 1, bars: 1 }] : { startTick: 0, endTick: 3840 };
    const tap = i => ({ only: new Set([i]), tap: 'post-fx' });
    const result = await studio.renderBuffers(region, 0, [{ only: null }, tap(0), tap(1)]);
    const hash = async bytes => {
      const sum = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(sum), b => b.toString(16).padStart(2, '0')).join('');
    };
    const { frames, bodyFrames, sampleRate, pcm, skipped } = result;
    const [master, source, vocoder] = await Promise.all(pcm.map(hash));
    const file = options.exportFile && await studio.exportWav(region, 0);
    const first = pcm.map(signal => Math.floor(signal.findIndex(x => x !== 0) / 2));
    return {
      dimensions: [frames, bodyFrames, sampleRate, ...pcm.map(signal => signal.length)],
      skipped, first, silent: first.map(frame => frame === -1), master, source, vocoder,
      wav: file && await hash(await file.arrayBuffer()), bytes: file && file.size,
    };
  }, { exportFile, scene });
  assert.deepEqual(result.dimensions, [96000, 96000, 48000, 192000, 192000, 192000]);
  assert.deepEqual(result.skipped, []);
  return result;
}

// Scene 2 is separate from the arrangement. Tick 24 falls 88 frames into
// the second 512-frame block. Its slide, accent and cutoff lock are audible.
export async function verifyTiming(page) {
  const { first, master, source, wav } = await captureAudio(page, { scene: true });
  assert.deepEqual(first, [600, 600, -1]);
  assert.equal(master, 'f302a80710f56599482c350e2b1be0a4657ef94392c525e494bc103166376025');
  assert.equal(source, '51bff4c01200bf99664bca1196dad995e040b225a24e9624476693ce4166ad46');
  assert.equal(wav, '49a67d0d192b5235ccfeb03d5f651e7a7de788fd1bfaa06a2ef54a840932d27a');
  return { firstFrame: first[0], wav };
}

export async function verifyAudio(page) {
  const { silent, master, source, vocoder, wav, bytes } = await captureAudio(page);
  assert.deepEqual(silent, [false, false, false]);
  assert.equal(bytes, 384044);
  assert.deepEqual({ master, source, vocoder, wav }, reference);
  return { master, source, vocoder, wav };
}

/** A fully wet vocoder goes silent without its modulator. Bypassing the insert changes its input. */
export async function verifyRouting(page) {
  assert.ok(await page.evaluate(() => window.__wubl.setSidechain(1, null)));
  const disconnected = await captureAudio(page, { exportFile: false });
  assert.deepEqual(disconnected.silent, [false, false, true]);
  assert.equal(disconnected.source, reference.source);
  assert.notEqual(disconnected.master, reference.master);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.undo();
    s.toggleBypass(s.project.tracks[0].effects[0].id);
  });
  const dry = await captureAudio(page, { exportFile: false });
  assert.notEqual(dry.source, reference.source);
  assert.notEqual(dry.vocoder, reference.vocoder);
  await page.evaluate(() => window.__wubl.undo());
}

/** Real scheduling against the browser worklet, with a zero-gain sink installed before boot. */
export async function verifyPlayback(page) {
  const before = await page.evaluate(() => {
    const s = window.__wubl;
    const blocks = s.studio.health().map(d => [d.id, d.blocks]);
    s.backToTimeline();
    s.seek(0);
    s.togglePlay();
    return { blocks, clock: window.__staticProof.clock, frame: s.studio.audibleFrame };
  });
  assert.equal(before.blocks.length, 3);
  await page.waitForFunction(({ clock, frame, blocks }) => {
    const s = window.__wubl;
    const proof = window.__staticProof;
    return s.playing && proof.clock > clock && s.studio.audibleFrame > frame + 4096
      && Math.max(...s.meters.master) > 0.01 && proof.peak > 0.01
      && blocks.every(([id, count]) => s.studio.healthOf(id).blocks > count);
  }, before);
  const state = await page.evaluate(() => {
    const s = window.__wubl;
    const { muted, errors } = window.__staticProof;
    s.togglePlay();
    return { driver: s.studio.audio.driver, muted, errors, fault: s.audioError };
  });
  assert.deepEqual(state, { driver: 'AudioWorklet', muted: true, errors: 0, fault: '' });
  await page.waitForFunction(() => !window.__wubl.playing);
}

/** Freezing the receiving instrument must render both sides of the route. */
export async function freezeReceiver(page) {
  const frozen = await page.evaluate(async () => {
    const s = window.__wubl;
    const result = await s.freeze(1, 0);
    return { result, sample: s.project.tracks[1].frozen?.sample };
  });
  assert.deepEqual(frozen.result, { ok: true, frames: 96000, rendered_tracks: [1, 2], attempts: 1 });
  assert.equal(frozen.sample, 'sha256:' + reference.vocoder);
  await page.waitForFunction(() => window.__wubl.devices.length === 2);
  await verifyAudio(page);
  assert.ok(await page.evaluate(() => window.__wubl.unfreeze(1)));
}

/** Freezing the source leaves its wet receiver active on the same sidechain. */
export async function freezeSender(page) {
  const before = await verifyAudio(page);
  const frozen = await page.evaluate(async () => {
    const s = window.__wubl;
    const result = await s.freeze(0, 0);
    return { result, sidechain: s.sidechainOf(1), sample: s.project.tracks[0].frozen?.sample };
  });
  assert.equal(frozen.result.ok, true);
  assert.deepEqual(frozen.sidechain, { kind: 'track', track: 0 });
  await page.waitForFunction(() => window.__wubl.devices.length === 1);
  const during = await captureAudio(page);
  assert.ok(await page.evaluate(() => window.__wubl.unfreeze(0)));
  await page.waitForFunction(() => window.__wubl.devices.length === 3);
  const after = await verifyAudio(page);
  return { before, frozen, during, after };
}

export function verifySender({ during, frozen }) {
  assert.equal(during.silent[1], false, 'Frozen source must still produce audio');
  assert.equal(during.silent[2], false, 'Wet vocoder must receive the frozen source');
  // Freeze removes Saturate's 21 frames of latency. The post-freeze reference
  // therefore has its own digests. Both unfrozen renders must still match #196.
  assert.equal(frozen.result.frames, 95979);
  assert.equal(during.source, '1e0de2df83256daf245c182a48f4449209790af64f892ebb2adce9538fe2be4b');
  assert.equal(during.vocoder, '7e529454f66e993941a033ef9709c885e89ad9548cfb99352da5e8544836bb58');
  assert.equal(during.master, 'afb19713572db3895aca1696ccc40e67439b877c7e6d5ee3ba6d7f3303d3ce16');
  assert.equal(during.wav, 'b90ae36040e24171b0e6da3c384991deae69474f61e2493ec950b9d53ab865ff');
}

/** Record a note into the playing clip while reading the real mixer. No microphone is opened. */
export async function recordNote(page) {
  await page.evaluate(() => {
    const s = window.__wubl;
    s.select({ track: 0, scene: 0 });
    s.setRecording(true);
    s.launchScene(0);
  });
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s.playing && s.tracks[0].slot === 0 && Math.max(...s.meters.master) > 0.01;
  });
  const take = await page.evaluate(async () => {
    const s = window.__wubl;
    s.noteOn(74, 0.85);
    const { pcm, missingFrames } = await s.studio.listen(0.25, null);
    s.noteOff(74);
    s.setRecording(false);
    s.togglePlay();
    const notes = s.project.tracks[0].slots[0].notes;
    return {
      samples: pcm.length, missingFrames, peak: pcm.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0),
      count: notes.length, written: notes.find(n => n.pitch === 74),
    };
  });
  assert.equal(take.samples, 24000);
  assert.equal(take.missingFrames, 0);
  assert.ok(take.peak > 0.01 && Number.isFinite(take.peak));
  assert.equal(take.count, 5);
  assert.equal(take.written.vel, 0.85);
  assert.ok(take.written.tick >= 0 && take.written.tick < 3840 && take.written.dur > 0);
  return take.samples / 2;
}
