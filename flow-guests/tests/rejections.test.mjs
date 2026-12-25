import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Guest, configure, load } from './guest.mjs';

const synth = load('acid');
const effect = load('fx-saturate');
const work = { t0: 40, frames: 128, events: [], bpm: 120, playing: true };
const input = new Float32Array(work.frames * 2);
const invalid = /failed with code -2/;
const unsupported = /failed with code -1/;

function configured(module) {
  const guest = new Guest(module);
  guest.signal(configure());
  return guest;
}

function rejected(request, module = effect) {
  const guest = configured(module);
  assert.throws(() => guest.render({ ...work, ...request }), invalid);
  assert.throws(() => guest.render(work), invalid, 'A call after a fatal error cannot revive the instance');
}

test('a declared but truncated sidechain fails before DSP, invalid sidechain samples count as silence', () => {
  rejected({ input, sidechain: input.subarray(2) });
  rejected({ hasSidechain: true });
  rejected({ hasSidechain: false });
  const guest = configured(effect);
  const silence = guest.render({ ...work, input, sidechain: new Float32Array(input.length).fill(NaN) });
  assert.deepEqual(silence, input);
  guest.close();
});

test('wrong dimensions, unknown input layouts and non-finite input are rejected', () => {
  rejected({ input: input.subarray(1) });
  rejected({ input: new Float32Array(input.length + 2) });
  rejected({ hasInput: true });
  rejected({ hasInput: false });
  rejected({ input }, synth);
  for (const sample of [NaN, Infinity, -Infinity]) {
    const pcm = input.slice();
    pcm[pcm.length - 1] = sample;
    rejected({ input: pcm });
  }
});

test('bad sample clocks and out-of-order or out-of-range events end the session', () => {
  for (const bad of [{ bpm: 0 }, { playing: 1 }, { offline: false }, { recording: false }]) rejected(bad);
  const panic = (t) => ({ t, kind: 'panic' });
  rejected({ events: [panic(39)] });
  rejected({ events: [panic(168)] });
  rejected({ events: [panic(41), panic(40)] });
  rejected({ events: [{ kind: 'on', t: 40, note: 128, vel: 1 }] });
  rejected({ events: [{ kind: 'off', t: 40, note: -1 }] });
  rejected({ events: [{ kind: 'param', t: 40, id: '', value: 1 }] });
  rejected({ events: [{ kind: 'unrecognised', t: 40 }] });
});

test('offline grouping only covers complete, event-free, unrecorded effect blocks', () => {
  const span = { frames: 1024, offline: true, offlineBlockFrames: 512, input: new Float32Array(2048) };
  rejected({ ...span, recording: true });
  rejected({ ...span, sidechain: span.input });
  rejected({ ...span, events: [{ kind: 'panic', t: work.t0 }] });
  rejected({ frames: 1024, offline: true, offlineBlockFrames: 512 }, synth);
  rejected({ ...span, frames: 1023, input: span.input.subarray(2) });
});

test('work cannot precede configure and unsupported stereo or protocol choices fail', () => {
  const guest = new Guest(synth);
  assert.throws(() => guest.render(work), invalid);
  for (const bad of [{ channels: 1 }, { encoding: 'i16b64' }, { protocol: '1.0.0' }]) {
    assert.throws(() => new Guest(synth).signal({ ...configure(), ...bad }), unsupported);
  }
  for (const bad of [{ sampleRate: 7999 }, { sampleRate: 768001 }, { blockFrames: 8193 }]) {
    assert.throws(() => new Guest(effect).signal({ ...configure(), ...bad }), invalid);
  }
});

test('invalid known control in an incoming patch is a fatal error', () => {
  const guest = configured(synth);
  const state = { params: { reso: 1, cutoff: null } };
  assert.throws(() => guest.signal({ type: 'state.set', state }), invalid);
});

test('bad output dimensions and unexpected signal bytes fail at the ABI', () => {
  const guest = configured(synth);
  const bytes = new Uint8Array(24);
  const prefix = new DataView(bytes.buffer);
  prefix.setUint32(8, 2, true);
  prefix.setUint32(20, 8, true);
  assert.throws(() => guest.call(3, bytes), invalid);
  assert.throws(() => new Guest(effect).signal(configure(), new Uint8Array(4)), unsupported);
});
