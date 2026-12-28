// One unprivileged WASM receiver, a real imported WAV and an iframe sidechain sender.
// Run after pnpm build. WUBL_ENGINES selects browsers, in order.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { launchBrowser } from './fixtures/static-probe.mjs';
import { visitStudio, wake } from './fixtures/flow-studio-browser.mjs';
import { buildSampleProof } from './fixtures/sample-proof/build.mjs';
import { assertSampleRejections } from './fixtures/sample-proof/rejections.mjs';

const studio = createRequire(new URL('../../apps/studio/package.json', import.meta.url));
const { unzipSync, strFromU8 } = studio('fflate');
const sha = data => createHash('sha256').update(data).digest('hex');
const bytes = buildSampleProof();
assertSampleRejections(bytes);
const pin = { protocol: 'flow', projection: 'wasm', hash: sha(bytes) };
const kind = 'wasm:' + pin.hash;

// The note reads the last sixteen frames of one chunk and most of the final short chunk.
const boundary = 4 * 1024 * 1024 / 8;
const pcm = new Float32Array((boundary + 256) * 2);
for (let i = (boundary - 16) * 2; i < pcm.length; i++) pcm[i] = (i % 31 - 15) / 64;
const wav = stereoWave(pcm);
const zone = { sample: 'sha256:' + sha(pcm), start: boundary - 16, frames: 256, lo: 60, hi: 60, root: 60 };

// Keep the test source independent of the Studio encoder used to write the archive.
function stereoWave(samples) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20); // IEEE float
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(48000, 24);
  header.writeUInt32LE(48000 * 8, 28);
  header.writeUInt16LE(8, 32);
  header.writeUInt16LE(32, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.byteLength, 40);
  return Buffer.concat([header, new Uint8Array(samples.buffer)]);
}

async function importProject(page) {
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New project/ }).click();
  await page.waitForFunction(() => window.__wubl.devices.length === 0);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setBpm(120);
    s.select({ track: 1, scene: 0 });
  });
  await page.locator('input[data-import-sample]').setInputFiles({
    name: 'boundary.wav', mimeType: 'audio/wav', buffer: wav,
  });
  await page.waitForFunction(() => window.__wubl.project.tracks[1].slots[0]?.audio);
  const loaded = await page.evaluate(async base64 => {
    const s = window.__wubl;
    const sample = s.project.tracks[1].slots[0].audio.sample;
    s.createClip(1, 0);
    s.createClip(0, 0);
    s.addDevice('acid', 0);
    const artifact = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const result = await s.loadBytes(artifact, { track: 1, protocol: 'flow' });
    return { sample, result };
  }, Buffer.from(bytes).toString('base64'));
  assert.equal(loaded.sample, zone.sample);
  assert.ok(loaded.result.ok, loaded.result.reason);
  assert.equal(loaded.result.kind, kind);
  assert.equal(loaded.result.role, 'instrument');
}

async function streaming(page, source = 'iframe') {
  await page.waitForFunction(({ kind, source }) => {
    const s = window.__wubl;
    if (s.project.tracks[1]?.instrument?.kind !== kind) return false;
    const stopped = s.devices.find(d => d.status === 'stopped');
    if (stopped) throw new Error(stopped.kind + ' stopped ' + stopped.error);
    const sender = s.studio.deviceInfo(s.project.tracks[0].instrument.id);
    return sender?.pin?.projection === source && s.devices.length === 2 &&
      s.devices.every(d => d.status === 'streaming');
  }, { kind, source });
}

async function arrange(page) {
  const result = await page.evaluate(zone => {
    const s = window.__wubl;
    const map = s.setKeymap(1, { zones: [zone] });
    s.setClipNotes(0, 0, () => [{ tick: 0, dur: 80, pitch: 48, vel: 0.75 }]);
    // At 120 BPM each tick is 25 frames. The zone starts at frame 125.
    s.setClipNotes(1, 0, () => [{ tick: 5, dur: 40, pitch: 60, vel: 1 }]);
    return { map, placed: s.placeScene(0, 0) };
  }, zone);
  assert.ok(result.map.ok, result.map.reason);
  assert.equal(result.map.sampler, 'keep');
  assert.equal(result.placed, true);
}

async function render(page, gain, connected) {
  const result = await page.evaluate(async () => {
    const s = window.__wubl;
    const tap = track => ({ only: new Set([track]), tap: 'post-fx' });
    const region = { startTick: 0, endTick: 96 };
    const out = await s.studio.renderBuffers(region, 0, [tap(0), tap(1)]);
    const file = await s.studio.exportWav(region, 0);
    return {
      skipped: out.skipped, frames: out.frames, rate: out.sampleRate,
      sender: Array.from(out.pcm[0]), receiver: Array.from(out.pcm[1]),
      file: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))),
      muted: window.__staticProof.muted,
    };
  });
  assert.equal(result.muted, true);
  assert.deepEqual(result.skipped, []);
  assert.equal(result.rate, 48000);
  assert.equal(result.frames, 2400);
  assert.equal(result.sender.length, 4800);
  assert.equal(result.receiver.length, 4800);
  assert.ok(result.sender.slice(250, 762).some(x => Math.abs(x) > 0.01));
  for (const [i, actual] of result.receiver.entries()) {
    const cursor = i - 250;
    const sample = pcm[2 * zone.start + cursor];
    const expected = cursor >= 0 && cursor < 2 * zone.frames
      ? Math.fround((sample + (connected ? result.sender[i] : 0)) * gain) : 0;
    assert.equal(actual, expected, 'interleaved receiver sample ' + i);
  }
  return {
    sender: sha(Float32Array.from(result.sender)), receiver: sha(Float32Array.from(result.receiver)),
    wav: Buffer.from(result.file).toString('hex'),
  };
}

async function binding(page, source = 'iframe') {
  const rack = await page.evaluate(async () => {
    const s = window.__wubl;
    const [source, target] = s.project.tracks;
    const ref = target.instrument;
    const device = s.studio.deviceInfo(ref.id);
    const file = await s.moduleBytes(ref.kind, ref.pin);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', file.wasm));
    return {
      source: s.studio.deviceInfo(source.instrument.id).pin, ref, running: device.pin,
      digest: Array.from(digest), sidechain: s.sidechainOf(1), grants: [device.hello.samples, device.hello.sidechain],
    };
  });
  assert.equal(rack.source.protocol, 'flow');
  assert.equal(rack.source.projection, source);
  assert.deepEqual(rack.ref.pin, pin);
  assert.deepEqual(rack.running, pin);
  assert.equal(Buffer.from(rack.digest).toString('hex'), pin.hash);
  assert.deepEqual(rack.grants, [true, true]);
  assert.deepEqual(rack.sidechain, { kind: 'track', track: 0 });
  assert.equal(rack.ref.params.gain, 0.5);
  assert.equal(rack.ref.keymap.zones[0].sample, zone.sample);
  return rack.ref;
}

async function save(page, ref) {
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  await page.evaluate(() => document.activeElement?.blur());
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('ControlOrMeta+Shift+s')]);
  const name = file.suggestedFilename();
  assert.match(name, /\.wubl\.zip$/);
  const buffer = await readFile(await file.path());
  const files = unzipSync(new Uint8Array(buffer));
  assert.equal(sha(files['modules/' + pin.hash + '.wasm']), pin.hash);
  const sample = files['samples/' + zone.sample.slice(7) + '.wav'];
  assert.equal(sha(sample.subarray(44, 44 + pcm.byteLength)), zone.sample.slice(7));
  const project = JSON.parse(strFromU8(files['project.json']));
  assert.deepEqual(project.tracks[1].instrument, ref);
  return { name, buffer, mimeType: 'application/zip' };
}

async function create(page) {
  await importProject(page);
  await streaming(page);
  await arrange(page);
  const dry = await render(page, 1, false);
  assert.ok(await page.evaluate(() => window.__wubl.setSidechain(1, 0)));
  const wet = await render(page, 1, true);
  assert.equal(dry.sender, wet.sender);
  assert.notEqual(dry.receiver, wet.receiver);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setParam(s.project.tracks[1].instrument.id, 'gain', 0.5);
  });
  const ref = await binding(page);
  const audio = await render(page, 0.5, true);
  assert.equal(wet.sender, audio.sender);
  assert.notEqual(wet.receiver, audio.receiver);
  return { ref, audio, file: await save(page, ref) };
}

async function checkRestored(page, original, source) {
  await streaming(page, source);
  assert.deepEqual(await binding(page, source), original.ref);
  assert.deepEqual(await render(page, 0.5, true), original.audio);
}

async function reopen(page, original) {
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles(original.file);
  await checkRestored(page, original);
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  await page.reload();
  await wake(page);
  await checkRestored(page, original);
  // Only the modulator changes projection. The receiver and the mix remain identical.
  assert.ok(await page.evaluate(() => {
    const s = window.__wubl;
    return s.setProjection(s.project.tracks[0].instrument.id, 'wasm');
  }));
  await checkRestored(page, original, 'wasm');
}

const engines = process.env.WUBL_ENGINES || 'chromium,firefox,webkit';
let reference;
for (const name of engines.split(',').map(s => s.trim())) {
  const browser = await launchBrowser(name);
  try {
    const original = await visitStudio(browser, '/', create);
    await visitStudio(browser, '/app/', page => reopen(page, original));
    reference ??= original.audio;
    assert.deepEqual(original.audio, reference, 'browser PCM or WAV changed');
    console.log(JSON.stringify({ engine: name, version: browser.version(), pin, zone, ...original.audio }));
  } finally { await browser.close(); }
}
