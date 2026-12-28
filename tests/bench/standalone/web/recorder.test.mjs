import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, readFile, mkdir, writeFile, symlink } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { Recorder } from './bench-record.mjs';
import { WorkletProbe } from './bench-port.mjs';
import { ENTRY, LANES, RATE, RECORD_LIMIT } from './bench-format.mjs';
import { decodeWeb } from './web-decode.mjs';
import { armWeb, markWeb, readWeb } from './web-reader.mjs';
import { pageWith, scratch, workspace } from './fixture.mjs';
import { applyWebOverlay } from './overlay.mjs';
import { insert } from './mixer-edits.mjs';

const stereo = () => new Float32Array(128);
const settings = () => ({
  gains: new Float32Array(146).fill(1), n: LANES, master: 0.75,
  direct: new Uint8Array(LANES).fill(1), expecting: new Uint8Array(LANES), quietUntil: 128,
});

function instrument(core) {
  const meter = new WorkletProbe(core);
  const control = {
    now: 0,
    postMessage(data, transfer) { meter.command(structuredClone(data, { transfer }), control.now); },
  };
  const page = pageWith(control);
  const admit = [], gains = [], quantum = [];
  const copy = items => value => items.push(structuredClone(value));
  const sink = { admit: copy(admit), gains: copy(gains), quantum: copy(quantum) };
  return { meter, control, page, sink, admit, gains, quantum };
}

test('activity and clipping cover 32-bit boundaries with unchanged faders, missing and silent lanes', async () => {
  const { meter, control, page, sink, admit, gains, quantum } = instrument();
  const mixer = settings();
  mixer.expecting[0] = mixer.expecting[31] = 1;
  mixer.gains[62] = 0;
  await armWeb(page);
  await markWeb(page, 'play');
  meter.log.admit(31, 0, 512, 0, 0);
  meter.log.admit(72, 0, 5, 0, 0);
  meter.invalid({ t: 'blk', track: 9, t0: 0, data: new Float32Array(2) }, 0);
  meter.invalid({ t: 'boot' }, 0);
  const input = new Float32Array(256).fill(1);
  input[1] = 0;
  const left = stereo(), right = stereo();
  left[0] = 1;
  right[127] = -1;
  meter.begin(mixer.gains);
  meter.track(31, 128, 1, input, 0);
  meter.track(72, 5, 0, input, 0);
  meter.sample(2, 0, 0);
  meter.sample(0, 3.125, 127);
  meter.legacy(mixer, 0, left, right);
  control.now = 128;
  await markWeb(page, 'steady-start');
  meter.begin(mixer.gains);
  meter.legacy(mixer, 128, stereo(), stereo());
  meter.legacy(mixer, 256, stereo(), stereo());
  control.now = 384;
  const meta = await readWeb(page, sink);
  assert.equal(meta.clips, 2);
  assert.equal(meta.quanta, 3);
  assert.equal(meta.end.frame, 384);
  assert.deepEqual(admit.map(r => [r.lane, r.frames, r.status]), [[31, 512, 'accepted'], [72, 5, 'accepted'], [9, 1, 'invalid']]);
  assert.equal(gains.length, 1);
  assert.deepEqual(quantum[0].signalIntervals, [[31, 0xfffffffe, 0xffffffff, 0xffffffff, 0xffffffff]]);
  assert.equal(quantum[0].coverage[72], 5);
  assert.deepEqual(quantum[0].clipMasks.map(a => [...a]), [[1, 0, 0, 0], [0, 0, 0, 0x80000000]]);
  assert.deepEqual([...quantum[0].expected], [0x80000001, 0, 0]);
  assert.equal(quantum[0].quiet, true);
  assert.equal(quantum[1].quiet, false);
  assert.equal(quantum[1].first, -1);
  assert.equal(quantum[1].last, -1);
  assert.equal(quantum[1].silent, 128);
});

test('the compiled probe reads effective controls and views, crosses transfer chunks and preserves a reset', async () => {
  const core = { memory: new WebAssembly.Memory({ initial: 1 }), area: id => id * 1024 };
  assert.throws(() => new WorkletProbe({ area: () => 0 }), /Rebuild/);
  const { meter, control, page, sink, quantum, admit } = instrument(core);
  const state = meter.state;
  state.tracks[0] = 73;
  state.gains.fill(1);
  state.signal[64] = state.covered[64] = 1;
  state.pointers[64] = 4;
  state.samples[1] = 0.25;
  state.level[0] = 1;
  state.meters[0] = 0.25;
  await armWeb(page, { seconds: 24, lanes: 73, captureFrames: 26 * RATE });
  const left = stereo(), right = stereo();
  left[0] = 0.25;
  meter.log.admit(64, 500000, 512, 0, 6);
  meter.log.admit(64, 0, 512, 128, 4);
  for (let k = 0; k < 800; k++) {
    if (k === 5) meter.log.reset(control.now, 1);
    meter.rust(control.now, left, right);
    control.now += 128;
  }
  const meta = await readWeb(page, sink);
  assert.equal(admit[0].status, 'overflow');
  assert.equal(admit[1].consumerCursor, 128);
  assert.equal(meta.generation, 2);
  assert.equal(meta.overflow, false);
  assert.equal(quantum[4].generation, 1);
  assert.deepEqual(quantum[5].signalIntervals, [[64, 1, 0, 0, 0]]);
  assert.equal(quantum.at(-1).master[0], left[0]);
});

test('observation failure preserves a replayable partial buffer for triage', async t => {
  const tmp = await scratch(t);
  const previous = process.env.TEST_RUN_DIR;
  process.env.TEST_RUN_DIR = tmp;
  t.after(() => {
    if (previous === undefined) delete process.env.TEST_RUN_DIR;
    else process.env.TEST_RUN_DIR = previous;
  });
  const { meter, control, page, sink } = instrument();
  await armWeb(page, { seconds: 1 });
  meter.unavailable();
  meter.begin(settings().gains);
  meter.legacy(settings(), 128, stereo(), stereo());
  control.now = 256;
  await assert.rejects(readWeb(page, sink), /Inconsistent/);
  const meta = JSON.parse(await readFile(join(tmp, 'web-failed.json'), 'utf8'));
  const buffer = gunzipSync(await readFile(join(tmp, 'web-failed.bin.gz')));
  assert.equal(meta.discontinuities, 1);
  assert.equal(meta.unavailable, 1);
  assert.equal(meta.offset * 4, buffer.length);
});

test('overflows never yield a partial record that could be mistaken for accepted work', () => {
  const rec = new Recorder({ buffer: new ArrayBuffer(4), captureFrames: 128 }, 0);
  rec.admit(0, 0, 512, 0, 0);
  rec.admit(0, 512, 512, 0, 0);
  rec.admit(0, 20, 2, 0, 0);
  rec.quantum(0, stereo(), stereo(), {});
  rec.quantum(0, undefined, undefined, {});
  rec.reset(0, 0);
  const info = rec.finish();
  assert.equal(info.offset, 1);
  assert.equal(info.writes, 1);
  assert.equal(info.attempted, 3);
  assert.equal(info.unavailable, 1);
  assert.equal(info.overflow, true);
});

test('invalid headers, truncated captures, missed checkpoints and out-of-order transitions fail closed', () => {
  const meta = { clockOrigin: 0, wall: 1, marks: [], offset: 1, start: 0 };
  const attempt = header => decodeWeb(new Uint32Array([header]).buffer, meta, {});
  assert.throws(() => attempt(15), /Unknown/);
  assert.throws(() => attempt(ENTRY.output), /Inconsistent/);
  assert.throws(() => attempt(7 << 4), /Inconsistent/);
  assert.throws(() => attempt(ENTRY.gains), /Inconsistent/);
  assert.throws(() => attempt(ENTRY.range), RangeError);
  meta.marks.push({ offset: 3 });
  assert.throws(() => attempt(ENTRY.output), /Inconsistent/);
  const small = new Recorder({ buffer: new ArrayBuffer(RECORD_LIMIT * 8), captureFrames: 0 }, 0);
  const state = { ...settings(), gains: new Float32Array(2), count: 0, clips: 0, peak: 0 };
  small.quantum(0, stereo(), stereo(), state);
  assert.equal(small.captured, 0);
  assert.equal(small.gainHistory[145], 0);
});

test('reader checks mixer availability, replies, outstanding requests, short transfers and limits', async () => {
  const { meter, page } = instrument();
  await assert.rejects(armWeb(page, { seconds: -1 }), /limits/);
  await assert.rejects(markWeb(page, 'start'), /not armed/);
  page.ctx.state = 'suspended';
  await assert.rejects(armWeb(page), /running/);
  await assert.rejects(armWeb({ evaluate: () => ({ serial: 123 }) }), /Unexpected/);
  page.ctx.state = 'running';
  await armWeb(page, { seconds: 1, captureFrames: 1 });
  await assert.rejects(armWeb(page), /already armed/);
  meter.log.admit(1, 0, 512, 0, 0);
  const normal = page.evaluate;
  page.evaluate = (fn, arg) => arg.size ? '' : normal(fn, arg);
  await assert.rejects(readWeb(page, {}), /Short/);
});

test('stage installation rejects live checkouts, missing or linked markers and changed anchors', async t => {
  const dir = await scratch(t);
  await assert.rejects(applyWebOverlay(dir), /ENOENT/);
  const file = join(dir, '.flow-stage.json');
  await writeFile(join(dir, 'marker'), '{}');
  await symlink(join(dir, 'marker'), file);
  await assert.rejects(applyWebOverlay(dir), /regular staged/);
  await mkdir(join(dir, '.git'));
  await assert.rejects(applyWebOverlay(dir), /checkout/);
  assert.throws(() => insert('one', 'missing', ''), /Ambiguous/);
  assert.throws(() => insert('two two', 'two', ''), /Ambiguous/);
});

test('a stopped consumer cannot silently satisfy a phase request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = pageWith({ postMessage(message) { message.reply.close(); } });
  const pending = assert.rejects(armWeb(page, { seconds: 1 }), /timed out/);
  t.mock.timers.tick(5000);
  await pending;
});

test('a pre-existing overlay file prevents every staged replacement', async t => {
  const dir = await scratch(t);
  const paths = ['apps/studio/src/audio/backend.ts', 'packages/worklet/src/mixer.ts',
    'rust/worklet/src/lib.rs', 'rust/worklet/src/pcm.rs', 'rust/worklet/src/render.rs'];
  for (const file of paths) await cp(join(workspace, file), join(dir, file));
  await writeFile(join(dir, '.flow-stage.json'), '{}');
  await writeFile(join(dir, 'packages/worklet/src/bench-format.mjs'), 'reserved');
  await assert.rejects(applyWebOverlay(dir), /already present/);
  for (const file of paths) {
    assert.deepEqual(await readFile(join(workspace, file)), await readFile(join(dir, file)));
  }
});

test('a long wall interval is preserved independently of uninterrupted sample positions', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Math.round(performance.timeOrigin) });
  const { meter, control, page, sink } = instrument();
  await armWeb(page, { seconds: 1 });
  const state = settings();
  meter.begin(state.gains);
  for (const delay of [0, 3, 25, 0]) {
    t.mock.timers.tick(delay);
    meter.legacy(state, control.now, stereo(), stereo());
    control.now += 128;
  }
  const meta = await readWeb(page, sink);
  assert.equal(meta.lastMs - meta.firstMs, 28);
  assert.equal(meta.minPositiveClockDeltaMs, 3);
  assert.equal(meta.maxGapMs, 25);
  assert.equal(meta.gapsOverBlock, 1);
  assert.equal(meta.discontinuities, 0);
});
