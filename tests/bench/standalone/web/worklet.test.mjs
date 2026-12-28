import assert from 'node:assert/strict';
import { test } from 'node:test';
import { armWeb, markWeb, readWeb } from './web-reader.mjs';
import { stagePair, workspace } from './fixture.mjs';

function replay(pair) {
  const admit = [], quantum = [], gains = [];
  const keep = events => record => events.push(structuredClone(record));
  return {
    admit, quantum, gains,
    sink: { admit: keep(admit), quantum: keep(quantum), gains: keep(gains) },
    render() {
      const expected = pair.original.render();
      const actual = pair.observed.render();
      assert.deepEqual(actual, expected);
      return actual;
    },
  };
}

function setup(pair) {
  const mask = new Array(73).fill(0);
  for (const lane of [0, 31, 32, 64, 72]) mask[lane] = 1;
  const direct = new Uint8Array(73).fill(1);
  direct[32] = 0;
  pair.send({ t: 'expectTracks', mask });
  pair.send({ t: 'gains', gains: new Float32Array(146).fill(1), master: 1, direct });
  pair.send({ t: 'quiet', until: 128 });
  pair.send({ t: 'pcmOpen', track: 0, token: 7 });
}

function writes(pair) {
  const block = { t: 'blk', track: 0, token: 7, t0: 0, data: new Float32Array(1024).fill(1) };
  pair.send(block, true);
  pair.send({ ...block, data: new Float32Array(1024) });
  pair.send(block, true);
  pair.send({ ...block, token: 8 }, true);
  pair.send({ ...block, t0: 65536 }, true);
  pair.send({ ...block, data: new Float32Array(4) }, true);
  pair.send({ ...block, track: 32, data: new Float32Array(1024).fill(0.75) });
  const data = new Float32Array(1024);
  data[2 * 31] = 2;
  data[2 * 32 + 1] = -3;
  data[2 * 127 + 1] = 1;
  pair.send({ ...block, track: 72, data });
}

async function checkPair(pair) {
  const log = replay(pair);
  await armWeb(pair.page, { seconds: 2, captureFrames: 256 });
  setup(pair);
  const play = await markWeb(pair.page, 'play');
  assert.equal(play.frame, 0);
  writes(pair);
  log.render();
  pair.send({ t: 'blk', track: 31, t0: 0, data: new Float32Array(1024).fill(0.25) });
  const split = await markWeb(pair.page, 'steady-start');
  assert.equal(split.frame, 128);
  const gains = new Float32Array(146);
  gains[0] = 0.75;
  pair.send({ t: 'gains', gains, at: 512, master: 0.5 });
  for (let i = 0; i < 7; i++) log.render();
  pair.send({ t: 'blk', track: 1, t0: 1024, data: new Float32Array(130).fill(0.125) });
  log.render();
  pair.send({ t: 'blk', track: 0, t0: 0, data: new Float32Array(1024) });
  pair.send({ t: 'flush' });
  log.render();
  const meta = await readWeb(pair.page, log.sink);
  assert.deepEqual(pair.observed.control.sent, pair.original.control.sent);
  assert.deepEqual(meta.marks, [play, split]);
  assert.equal(meta.quanta, 10);
  assert.equal(meta.clips, 2);
  assert.equal(meta.generation, 2);
  assert.equal(meta.captured, 256);
  assert.equal(log.gains.length, 3);
  assert.equal(log.gains[1].consumedFrame, 512);
  assert.equal(log.gains[1].values[0], 0.75);
  assert.deepEqual(log.admit.map(e => e.status), [
    'accepted', 'replaced', 'duplicate', 'stale', 'overflow', 'invalid', 'accepted', 'accepted', 'accepted', 'accepted', 'expired',
  ]);
  assert.equal(log.admit[8].consumerCursor, 128);
  assert.equal(log.quantum[8].coverage[1], 65);
  assert.equal(log.quantum[9].generation, 2);
  assert.equal(log.quantum[2].master, null);
  const q = log.quantum[0];
  assert.deepEqual([...q.expected], [0x80000001, 1, 257]);
  assert.deepEqual([...q.present], [1, 1, 256]);
  assert.deepEqual([...q.signal], [0, 1, 256]);
  assert.equal(q.direct[1] & 1, 0);
  assert.equal(q.quiet, true);
  assert.deepEqual(q.signalIntervals, [[72, 0x80000000, 1, 0, 0x80000000]]);
  assert.deepEqual(q.clipMasks.map(m => [...m]), [[0x80000000, 0, 0, 0], [0, 1, 0, 0]]);
  assert.deepEqual([q.first, q.last, q.silent, q.peak, q.energy], [31, 127, 125, 3, 3]);
  assert.deepEqual([q.master[62], q.master[65], q.master[255]], [1, -1, 1]);
}

const controls = JSON.parse(process.env.WUBL_WEB_CONTROLS ?? '{}');
for (const [arm, source] of Object.entries({ ...controls, I: workspace })) {
  test('staged ' + arm + ' preserves PCM, meter and clock events and observes the exact ring decisions', async t => {
    const pair = await stagePair(t, source, arm === 'A');
    assert.equal(pair.changed.length, arm === 'A' ? 6 : 8);
    await checkPair(pair);
    await checkDense(pair);
  });
}

// Exercise all three mask words and every bit position in all four sample
// words with one direct lane and 72 independent, metered-only lanes.
async function checkDense(pair) {
  const log = replay(pair);
  await armWeb(pair.page, { seconds: 1 });
  pair.send({ t: 'tracks', n: 73 });
  const direct = new Uint8Array(73);
  direct[0] = 1;
  const gains = new Float32Array(146).fill(1);
  const expected = [];
  for (let lane = 0; lane < 73; lane++) {
    const data = new Float32Array(1024);
    if (!lane) data.fill(2);
    else {
      gains[lane * 2] = lane % 4 === 0 ? 0 : 0.125;
      const bits = new Uint32Array(4);
      for (let i = 0; i < 128; i++) {
        const left = data[2 * i] = (i + lane) % 3 === 0 ? 0.25 : 0;
        const right = data[2 * i + 1] = (i + lane) % 5 === 0 ? -0.5 : 0;
        if (left * gains[lane * 2] || right * gains[lane * 2 + 1]) bits[i >>> 5] |= 1 << (i % 32);
      }
      expected.push([lane, ...bits]);
    }
    pair.send({ t: 'blk', track: lane, t0: 1536, data });
  }
  pair.send({ t: 'gains', gains, direct, master: 1 });
  for (let i = 0; i < 3; i++) log.render();
  const meta = await readWeb(pair.page, log.sink);
  const q = log.quantum.at(-1);
  assert.equal(meta.generation, 2);
  assert.equal(meta.writes, 73);
  assert.equal(meta.clips, 256);
  assert.equal(q.master.length, 256);
  assert.deepEqual([...q.direct], [1, 0, 0]);
  assert.deepEqual([...q.signal], [0xffffffff, 0xffffffff, 511]);
  assert.deepEqual(q.signalIntervals, expected);
  assert.ok(q.clipMasks.every(mask => mask.every(word => word === 0xffffffff)));
}
