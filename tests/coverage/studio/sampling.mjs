import assert from 'node:assert/strict';
import { dragRegion, editWave } from './sampling-wave.mjs';
import { sampleLibrary } from './sampling-library.mjs';
import { compareSounds } from './sampling-sound.mjs';
import { encodeWav } from '../../../packages/engine/src/wav.ts';

// A busy input, followed by a loop of short tonal attacks. The MediaStream
// still passes through the production capture worklet and sample store.
export async function configure(page) {
  await page.addInitScript(() => {
    if (self !== top) return;
    let attempts = 0, source;
    const input = { kind: 'audioinput', deviceId: 'pulse', label: 'Pulse' };
    navigator.mediaDevices.enumerateDevices = async () => [input];
    navigator.mediaDevices.getUserMedia = async ({ audio }) => {
      if (!attempts++) throw new DOMException('Pulse is in use', 'NotReadableError');
      const ctx = window.__wubl.studio.ctx;
      const out = ctx.createMediaStreamDestination();
      const clip = ctx.createBuffer(1, 9600, 48000);
      const samples = clip.getChannelData(0);
      const volume = audio.deviceId?.exact === input.deviceId ? 0.7 : 0.1;
      for (let i = 0; i < 2400; i++) samples[i] = volume * Math.sin(i / 12) * (1 - i / 2400);
      source?.stop();
      source = ctx.createBufferSource();
      source.buffer = clip;
      source.loop = true;
      source.connect(out);
      source.start();
      return out.stream;
    };
  });
}

// A two-second, 200 Hz stereo source. Sign changes every 120 frames give
// the zero-crossing trim controls an independent, exact reference.
function sourceFile(name = 'Glass.wav', halfPeriod = 120) {
  const pcm = Float32Array.from({ length: 192000 }, (_, i) =>
    0.5 * Math.sin((Math.floor(i / 2) + 0.5) * Math.PI / halfPeriod));
  return { name, mimeType: 'audio/wav', buffer: Buffer.from(encodeWav(pcm, 48000, 'f32')) };
}

async function openInput(page) {
  await page.keyboard.press('5');
  const view = page.locator('[data-record-view]');
  await view.locator('[data-record-card=busy]').waitFor();
  assert.match(await view.locator('[data-record-error]').innerText(), /Pulse is in use/);
  assert.equal(await view.locator('[data-record-target]').getAttribute('data-record-target'), '');
  assert.ok(await view.locator('[data-record-rec]').isDisabled());

  // A full starter song has nowhere for a sample. Add an empty track and
  // use the file picker offered when the microphone cannot open.
  const track = await page.evaluate(() => window.__wubl.addTrack({ name: 'Capture' }));
  assert.ok(Number.isInteger(track));
  const picker = page.waitForEvent('filechooser');
  await view.getByRole('button', { name: /import a file/i }).click();
  await (await picker).setFiles(sourceFile());
  await page.waitForFunction(() => window.__wubl.selectedClip?.audio?.frames === 96000);
  await view.locator('[data-record-retry]').click();
  await view.locator('[data-record-live=on]').waitFor();
  await page.evaluate(() => window.__wubl.disarmLive());
  await view.locator('[data-record-card=off] button').click();
  await view.locator('[data-record-live=on]').waitFor();
  await view.locator('[data-record-device]').selectOption('pulse');
  await page.waitForFunction(() => window.__wubl.live === 'on' && window.__wubl.liveLevel > 0.4);
  await view.locator('[data-record-monitor]').click();
  await page.waitForFunction(() => window.__wubl.studio.monitoring);
  await view.locator('.chs').filter({ has: page.locator('[data-record-monitor]') }).getByRole('button', { name: 'OFF' }).click();
  await page.waitForFunction(() => !window.__wubl.studio.monitoring);
  return track;
}

async function keepTake(page, track) {
  const view = page.locator('[data-record-view]');
  await view.locator('[data-record-into]').selectOption(String(track));
  await view.locator('[data-record-slot]').selectOption('1');
  assert.equal(await view.locator('[data-record-target]').getAttribute('data-record-target'), track + ':1');
  await view.locator('[data-record-countin-bars="4"]').click();
  await view.locator('canvas').click();
  await page.keyboard.press('Shift+Enter');
  assert.equal(await page.evaluate(() => window.__wubl.take), null);
  await page.keyboard.press('Enter');
  await view.locator('[data-record-count]').waitFor();
  await page.keyboard.press('Escape');
  await view.locator('[data-record-clock]').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.__wubl.takes.length), 0);
  if (await page.evaluate(() => window.__wubl.playing)) await page.keyboard.press('Space');

  await view.getByRole('button', { name: 'NOW' }).click();
  assert.ok(await view.locator('[data-record-countin]').isDisabled());
  await view.locator('[data-record-bars="1"]').click();
  await view.locator('canvas').click();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__wubl.take?.phase === 'recording');
  await view.locator('[data-record-review]').waitFor();
  const take = await page.evaluate(() => {
    const s = window.__wubl;
    return { track: s.track, slot: s.scene, id: s.selectedClip.id, sample: s.selectedClip.audio.sample, frames: s.selectedClip.audio.frames };
  });
  assert.equal(take.track, track);
  assert.equal(take.slot, 1);
  assert.equal(take.id, await view.locator('[data-record-review]').getAttribute('data-record-review'));
  assert.ok(take.frames > 48000);
  return take;
}

async function reviewPlayback(page) {
  const play = page.locator('[data-record-play]');
  // An offscreen canvas can fail to get a backing surface. Deny the first
  // allocation during playback so the old playhead must be erased by redraw.
  await page.evaluate(() => {
    const scope = document.querySelector('[data-record-view] canvas');
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (kind === '2d' && !this.isConnected && this.height === scope.height) {
        HTMLCanvasElement.prototype.getContext = getContext;
        // The first head may cover the orange trim handle or the background.
        // Keep the actual pixels that the redraw has to restore.
        window.__reviewBefore = scope.getContext('2d').getImageData(0, 0, scope.width, 1).data;
        return null;
      }
      return getContext.call(this, kind, ...args);
    };
  });
  await play.click();
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s.playing && s.studio.scheduler.trackAt(s.track, s.frame).slot === s.scene;
  });
  // Track the playhead at the top of the canvas where there is no waveform.
  const first = await page.waitForFunction(() => {
    const canvas = document.querySelector('[data-record-view] canvas');
    const row = canvas.getContext('2d').getImageData(0, 0, canvas.width, 1).data;
    const x = row.findIndex((v, i) => i % 4 === 1 && v > 180 && row[i - 1] < 60);
    return x > 0 && x;
  });
  assert.equal(await page.evaluate(() => window.__reviewBefore instanceof Uint8ClampedArray), true);
  await page.waitForFunction(x => {
    const canvas = document.querySelector('[data-record-view] canvas');
    const row = canvas.getContext('2d').getImageData(0, 0, canvas.width, 1).data;
    const restored = row.subarray(x - 1, x + 3).every((v, i) => v === window.__reviewBefore[x - 1 + i]);
    return restored && row.some((v, i) => i > x && i % 4 === 1 && v > 180 && row[i - 1] < 60);
  }, await first.jsonValue());
  await play.click();
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s.studio.scheduler.trackAt(s.track, s.frame).slot !== s.scene;
  });
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !window.__wubl.playing);
}

async function trimTake(page, frames) {
  const scope = page.locator('[data-record-view] canvas');
  await dragRegion(page, scope, 0.003, 0.12);
  await dragRegion(page, scope, 0.997, 0.88);
  const audio = await page.evaluate(() => window.__wubl.selectedClip.audio);
  assert.ok(Math.abs(audio.start / frames - 0.12) < 0.01);
  assert.ok(Math.abs((audio.start + audio.frames) / frames - 0.88) < 0.01);
  await page.locator('[data-record-view]').getByRole('button', { name: /slice.*steps/i }).click();
  await page.waitForFunction(() => window.__wubl.bottomView === 'steps');
  const notes = await page.evaluate(() => window.__wubl.selectedClip.notes.map(n => n.pitch));
  assert.ok(notes.length > 1);
  assert.deepEqual(notes, notes.map((_, i) => 36 + i));
  await page.locator('[data-record-wave]').click();
  await page.locator('[data-wave-slices]').waitFor();
}

export async function exercise(page) {
  const track = await openInput(page);
  const take = await keepTake(page, track);
  await reviewPlayback(page);
  await trimTake(page, take.frames);
  await editWave(page);
  await sampleLibrary(page, track, sourceFile('Bell.wav', 60));
  await compareSounds(page);
}
