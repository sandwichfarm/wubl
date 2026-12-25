import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { acidPcmSha256, config, events } from '../../tests/bench/acid-flow/fixture.mjs';
import { Comparison } from './comparison.mjs';
import { Guest, configure, load } from './guest.mjs';
import { acid, saturate, GROUP_DELAY, LATENCY } from './reference.mjs';

// Raw interleaved Float32 LE from #196's createDeviceCore, default patches.
// The shared #177 preflight is 375 blocks of 512 frames at 48 kHz.
const golden = {
  acid: acidPcmSha256,
  saturate: 'dc3449c01490cbc68c91475599a0abc637eaa1c43b9ba5f52a7a86615995d991',
};

test('the 384,000-sample Acid preflight and its Saturate insert match both pinned PCM hashes', () => {
  const source = new Comparison(load('acid'), acid, config.sampleRate);
  const insert = new Comparison(load('fx-saturate'), saturate, config.sampleRate);
  const dry = createHash('sha256');
  const wet = createHash('sha256');
  for (const [i, notes] of events.entries()) {
    const interval = { t0: i * config.block, frames: config.block };
    const input = source.block({ ...interval, events: notes });
    dry.update(input);
    wet.update(insert.block({ ...interval, input, events: [] }));
  }
  for (const pair of [source, insert]) {
    const result = pair.close();
    assert.equal(result.samples, 384000);
    assert.equal(result.different, 0);
  }
  assert.equal(dry.digest('hex'), golden.acid);
  assert.equal(wet.digest('hex'), golden.saturate);
});

test('Saturate MIX 0 delays each channel by exactly its advertised latency', () => {
  const guest = new Guest(load('fx-saturate'));
  assert.equal(LATENCY, Math.round(GROUP_DELAY));
  assert.equal(guest.hello.latency, LATENCY);
  guest.signal({ type: 'state.set', state: { params: { type: 2, drive: 12, tone: 100, out: 12, mix: 0 } } });
  guest.signal(configure());
  const frames = 41;
  const input = Float32Array.from({ length: 4 * frames }, (_, i) => (i % 37 - 18) / 7);
  const actual = new Float32Array(input.length);
  for (const t0 of [0, frames]) {
    const pcm = guest.render({
      t0, frames, events: [], bpm: 120, playing: true, input: input.subarray(2 * t0, 2 * (t0 + frames)),
    });
    actual.set(pcm, t0 * 2);
  }
  assert.deepEqual(actual.subarray(0, 2 * LATENCY), new Float32Array(2 * LATENCY));
  assert.deepEqual(actual.subarray(2 * LATENCY), input.subarray(0, -2 * LATENCY));
  guest.close();
});

test('one bar of legato notes and the capacity patch survive reconfiguration and replay', () => {
  const source = new Comparison(load('acid'), acid, 48000);
  const insert = new Comparison(load('fx-saturate'), saturate, 48000);
  const patch = { wave: 0, tune: 0, slide: 20, cutoff: 960, reso: 0.4, envmod: 0.5, drive: 0.25, poles: 1 };
  source.signal({ type: 'state.set', state: { params: patch } });
  insert.signal({ type: 'state.set', state: { params: { drive: 8, mix: 75 } } });
  // 960 ticks per quarter note at 120 BPM. One tick is 25 sample frames.
  const notes = [48, 55, 60, 63].flatMap((note, i) => [
    { t: i * 3000, kind: 'on', note, vel: 0.75 },
    { t: i * 3000 + 75000, kind: 'off', note },
  ]).sort((a, b) => a.t - b.t);
  function replay(size, origin) {
    for (const pair of [source, insert]) pair.signal(configure(48000, size));
    const hash = createHash('sha256');
    for (let at = 0; at < 96000; at += size) {
      const interval = { t0: at + origin, frames: Math.min(size, 96000 - at) };
      const events = notes.filter(e => e.t >= at && e.t < at + size).map(e => ({ ...e, t: e.t + origin }));
      const input = source.block({ ...interval, events });
      hash.update(insert.block({ ...interval, events: [], input }));
    }
    return hash.digest('hex');
  }
  const first = replay(512, 0);
  const snapshot = source.signal({ type: 'state.get', id: 'patch' });
  source.signal({ type: 'state.set', state: { params: { cutoff: 80, wave: 1 } } });
  source.signal({ type: 'state.set', state: snapshot.state });
  assert.equal(replay(997, 2 ** 32), first);
  assert.equal(source.close().different, 0);
  assert.equal(insert.close().different, 0);
});
