import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readArchivedBuiltin } from '@wubl/host/archive';
import { assertBundledProcessor } from '@wubl/host/build';
import { acidPcmSha256, config, events } from '../../tests/bench/acid-flow/fixture.mjs';
import { Comparison } from './comparison.mjs';
import { Guest, configure, load, checkDescriptor } from '../device/tests/guest.mjs';
import { acid, saturate, GROUP_DELAY, LATENCY } from '../device/tests/reference.mjs';

// Raw interleaved Float32 LE from #196's createDeviceCore, default patches.
// The shared #177 preflight is 375 blocks of 512 frames at 48 kHz.
const golden = {
  acid: acidPcmSha256,
  saturate: 'dc3449c01490cbc68c91475599a0abc637eaa1c43b9ba5f52a7a86615995d991',
};

function checkGolden(synth, effect) {
  const source = new Comparison(synth, acid, config.sampleRate);
  const insert = new Comparison(effect, saturate, config.sampleRate);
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
}

test('the 384,000-sample Acid preflight and its Saturate insert match both pinned PCM hashes', () => {
  checkGolden(load('acid'), load('fx-saturate'));
});

// Pin the exact bytes independently of the archive index. Reopening an old
// project must preserve its binding even when a new release is available.
async function historical(definition, hash) {
  const { name, role } = definition;
  const artifact = await readArchivedBuiltin(name, { protocol: 'flow', projection: 'wasm', hash });
  assert.equal(artifact.hash, hash);
  assert.equal(createHash('sha256').update(artifact.wasm).digest('hex'), hash);
  await assertBundledProcessor(artifact.wasm, name, role);
  const module = new WebAssembly.Module(artifact.wasm);
  checkDescriptor(module, definition);
  const guest = new Guest(module);
  guest.signal(configure());
  assert.throws(() => guest.live({}), /failed with code -2/, 'original ABI requires map metadata');
  return module;
}

test('all four archived bindings retain their PCM with each other and the new compiled processors', async () => {
  const sources = [
    await historical(acid, '8a2b231c58701b1ef81cb995e887b541878365754e0dbaf99e7121401d4e5bbe'),
    await historical(acid, 'd8120d56a19080278d98d90523d175aefa792caeec541d6dde77e0f228aa1d3f'),
  ];
  const effects = [
    await historical(saturate, 'ce78b7e10f29993aab5b24c556a953a4bfaab6f968ab8699e2094cd588e0e2f9'),
    await historical(saturate, 'f1771111c3ca29e1bd1b9c4d542723b5aeee2cbd884488b20b674589647c5e1e'),
  ];
  for (const source of sources) {
    for (const effect of effects) checkGolden(source, effect);
    checkGolden(source, load('fx-saturate'));
  }
  for (const effect of effects) checkGolden(load('acid'), effect);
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
