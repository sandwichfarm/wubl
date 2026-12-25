// Measure what the UI and hardware feedback timer read once per track.
// Observe the Wasm export in a separate run, before timing either engine.
import assert from 'node:assert/strict';
import { loadEngine } from '../../parity/load-engine.mjs';

const [before, after = '.'] = process.argv.slice(2);
assert(before, 'Usage: node tests/bench/sweep/track-status.mjs BEFORE_WORKTREE [AFTER_WORKTREE]');
const frames = Number(process.env.FRAMES ?? 16000);
const trials = Number(process.env.TRIALS ?? 9);
assert(Number.isSafeInteger(frames) && frames > 0 && Number.isSafeInteger(trials) && trials > 0);

function prepare(engine, count) {
  const song = engine.emptyProject();
  const clip = { ...engine.emptyClip(), notes: [{ tick: 0, pitch: 52, dur: 960, vel: 0.87 }] };
  const tracks = Array.from({ length: count }, (_, i) => ({
    ...engine.newTrack(i), id: 'track-' + i, slots: [{ ...clip, id: 'c' + i }, null],
    instrument: { id: 'd' + i, kind: 'poly', params: {} },
  }));
  const s = new engine.Scheduler({ ...song, tracks }, 48000, 512);
  s.launchScene(0);
  s.next();
  s.next();
  for (let i = 1; i < count; i += 3) s.launch(i, null);
  return s;
}

function read(scheduler, tracks, loops) {
  let checksum = 0;
  for (let frame = 0; frame < loops; frame++) {
    for (let i = 0; i < tracks; i++) {
      const t = scheduler.trackAt(i, frame % 1024);
      checksum += (t.slot ?? -2) + (t.queued === null ? 4 : 1) + t.startTick
        + (t.source === 'timeline' ? 1 : 0) + (t.back ? 2 : 0);
    }
  }
  return checksum;
}

const engines = await Promise.all([loadEngine(before), loadEngine(after)]);
const observed = await loadEngine(after, { observe: true });
for (const tracks of [16, 64, 128]) {
  const runs = engines.map(e => prepare(e, tracks));
  const checked = prepare(observed, tracks);
  observed.wasmCalls.clear();
  for (const frame of [0, 64, 512, 1024, 8192]) {
    for (let i = 0; i <= tracks; i++) {
      const expected = runs[0].trackAt(i, frame);
      assert.deepEqual(checked.trackAt(i, frame), expected);
      assert.deepEqual(runs[1].trackAt(i, frame), expected);
    }
  }
  const probes = observed.wasmCalls.get('planner_heard');
  assert.equal(probes, (tracks + 1) * 5, 'Expected one Wasm read per requested track');
  assert.equal(read(runs[0], tracks, 1000), read(runs[1], tracks, 1000));
  for (let trial = 1; trial <= trials; trial++) {
    const row = { tracks, frames, probes, trial };
    const checksums = [];
    for (const index of trial % 2 ? [0, 1] : [1, 0]) {
      global.gc?.();
      const start = performance.now();
      const checksum = read(runs[index], tracks, frames);
      const elapsed = performance.now() - start;
      row[index ? 'featureUs' : 'baselineUs'] = elapsed * 1000 / frames;
      checksums.push(checksum);
    }
    assert.equal(checksums[0], checksums[1]);
    console.log(JSON.stringify({ ...row, checksum: checksums[0] }));
  }
}
