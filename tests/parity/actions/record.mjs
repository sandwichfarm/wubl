import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Keep the real live-input FIFO and recorder. Replace only the physical input
// boundary on both platforms. No browser permission prompt or device is used.
function syntheticInput() {
  const { audio } = window.__wubl.studio;
  if (window.__wubl.studio.live !== 'off') throw new Error('Input must be off at fixture start');
  const originals = Object.getOwnPropertyDescriptors(audio);
  const fixture = window.recordingFixture = {
    requests: 0,
    restore() {
      for (const name of ['arm', 'disarm', 'monitor']) {
        if (originals[name]) Object.defineProperty(audio, name, originals[name]);
        else delete audio[name];
      }
      delete window.recordingFixture;
    },
  };
  audio.arm = async receive => {
    fixture.requests++;
    fixture.receive = receive;
  };
  audio.disarm = () => { delete fixture.receive; };
  audio.monitor = on => { if (on) throw new Error('Monitoring must be disabled'); };
}

// Feed identical stereo frames at the recording start. As in a device callback,
// the backend reports the position at the end of the first arriving buffer.
function feedCapture({ chunk, frames }) {
  const { take, studio } = window.__wubl;
  if (take.stopFrame - take.startFrame !== frames) throw new Error('Wrong take duration');
  const audio = studio.audio;
  const previous = Object.getOwnPropertyDescriptor(audio, 'position');
  let offset = 0;
  try {
    audio.position = () => take.startFrame + offset;
    while (offset < frames) {
      offset += chunk.length / 2;
      window.recordingFixture.receive(Float32Array.from(chunk), 0.5);
    }
  } finally {
    if (previous) Object.defineProperty(audio, 'position', previous);
    else delete audio.position;
  }
}

function tone() {
  const frames = 96000;
  const pcm = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    pcm[2 * i] = 0.5 * Math.sin((i % 80) * 2 * Math.PI / 80);
    pcm[2 * i + 1] = 0.5 * pcm[2 * i];
  }
  const id = 'sha256:' + createHash('sha256').update(pcm).digest('hex');
  return { id, chunk: Array.from(pcm.subarray(0, 960)), frames };
}

async function take(trace) {
  const position = { track: 8, slot: 1 };
  const expected = tone();
  const armed = await trace.run('record.arm', { track: position.track });
  assert.equal(armed.armed, position.track);
  assert.equal(armed.live, 'on');
  await trace.run('transport.tempo', { bpm: 120 }, 'Set tempo');
  const start = await trace.run('record.start', { ...position, start: 'now', bars: 1 });
  assert.equal(start.phase, 'waiting');
  await trace.page.evaluate(feedCapture, expected);
  await trace.page.waitForFunction(() => window.__wubl.takes.length === 1);
  const saved = (await trace.capture()).project.tracks[7].slots[0];
  assert.equal(saved.name, 'TAKE 1');
  assert.equal(saved.audio.sample, expected.id);
  assert.equal(saved.audio.frames, expected.frames);
  const info = () => trace.run('sample.info', { sample: expected.id });
  assert.deepEqual((await info()).used_by, [position]);
  await trace.run('clip.delete', position, 'Discard a take');
  assert.equal((await trace.capture()).project.tracks[7].slots[0], null);
  const retained = await info();
  assert.equal(retained.sample, expected.id);
  assert.deepEqual(retained.used_by, []);
  await trace.run('history.undo');
  assert.deepEqual((await trace.capture()).project.tracks[7].slots[0], saved);
}

export async function recordTake(trace) {
  const { page } = trace;
  await page.evaluate(syntheticInput);
  try {
    assert.equal((await trace.run('module.arm_live')).live, 'on');
    await trace.run('module.disarm_live');
    assert.equal(await page.evaluate(() => window.__wubl.studio.live), 'off');
    await take(trace);
    const released = await trace.call('record', { action: 'disarm' });
    assert.equal(released.armed, null);
    await trace.run('module.disarm_live');
    assert.equal(await page.evaluate(() => window.recordingFixture.requests), 2);
    assert.ok(await page.evaluate(() => window.__wubl.studio.live === 'off' && !window.recordingFixture.receive));
  } finally {
    await page.evaluate(() => window.recordingFixture.restore());
  }
}
