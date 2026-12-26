import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Guest, configure, load } from '../device/tests/guest.mjs';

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

test('bad output dimensions, missing Work metadata and unexpected signal bytes fail at the ABI', () => {
  for (const module of [synth, effect]) {
    for (const size of [8, 16]) assert.throws(() => configured(module).headerOnly(size), invalid);
    assert.throws(() => configured(module).headerOnly(8, 8193), invalid);
  }
  assert.throws(() => new Guest(effect).signal(configure(), new Uint8Array(4)), unsupported);
});

test('Open and configure share a single sample clock, including subsequent reconfiguration', () => {
  for (const module of [synth, effect]) {
    for (const rate of [7999, 768001]) assert.throws(() => new Guest(module, rate), invalid);
    for (const rate of [8000, 44100, 768000]) {
      const guest = new Guest(module, rate);
      assert.deepEqual(guest.signal(configure(rate)), { type: 'ready' });
      assert.throws(() => guest.signal(configure(48000)), invalid);
      assert.throws(() => guest.signal(configure(rate)), invalid, 'A refused rate ends the binding');
    }
    const first = new Guest(module, 48000);
    assert.throws(() => first.signal(configure(44100)), invalid);
  }
});

test('a live tempo carries exactly one 512-frame interval with the declared main role', () => {
  for (const bpm of [0, -0.5, '120', false]) {
    assert.throws(() => configured(synth).live({ bpm }), invalid);
  }
  for (const frames of [128, 511, 513, 8192]) {
    assert.throws(() => configured(effect).live({ frames }), invalid);
  }
  for (const samples of [1023, 1025, 2048]) {
    assert.throws(() => configured(effect).live({ input: new Float32Array(samples) }), invalid);
  }
  const main = new Float32Array(1024);
  assert.throws(() => configured(synth).live({ input: main }), invalid);
  for (const sample of [NaN, Infinity, -Infinity]) {
    main[1023] = sample;
    const slot = configured(effect);
    assert.throws(() => slot.live({ input: main }), invalid);
    assert.throws(() => slot.live({}), invalid);
  }
});

test('incomplete controls and scheduled events fail independently of the caller', () => {
  for (const message of [
    { type: 'state.get' }, { type: 'state.set' }, { type: 'surface' },
    { type: 'state.set', state: { params: null } },
  ]) assert.throws(() => configured(synth).signal(message), invalid);

  for (const event of [
    { kind: 'panic' }, { kind: 'param', id: 'level' }, { kind: 'on', note: 50 },
    { kind: 'fx' }, { kind: 'fx', note: 50 }, { kind: 'fx', note: 50, id: 'slide' },
  ]) {
    const t = event.kind === 'panic' ? {} : { t: work.t0 };
    rejected({ events: [{ ...event, ...t }] }, synth);
  }
  rejected({ events: null });
});

test('missing fields on optional gestures cannot change the active surface', () => {
  const guest = new Guest(synth);
  const surface = (event) => guest.signal({ type: 'surface', event });
  const frame = { type: 'frame', time: 0 };
  assert.equal(surface(frame), undefined);
  guest.signal(configure());
  const before = surface(frame);
  for (const event of [
    null, { type: 0 }, { type: 'frame' }, { type: 'pointercancel' },
    { type: 'keydown' }, { type: 'keydown', key: false },
  ]) assert.equal(surface(event), undefined);
  for (const type of ['pointerdown', 'pointermove']) {
    for (const fields of [{}, { pointerId: 1 }, { pointerId: 1, x: 0 }]) {
      assert.equal(surface({ type, ...fields }), undefined);
    }
  }
  assert.deepEqual(surface(frame), before);
  guest.close();
});

test('grouping requires the negotiated block size and an actual offline effect bus', () => {
  const span = { ...work, frames: 1024, offlineBlockFrames: 512, input: new Float32Array(2048) };
  rejected(span);
  rejected({ ...span, offline: true, input: undefined });
  rejected({ ...span, offline: true, offlineBlockFrames: 256 });
  rejected({ ...span, offline: true, frames: 512, input: new Float32Array(1024) });
  rejected({ ...span, offline: true, frames: 4608, input: new Float32Array(9216) });
  const small = new Guest(effect);
  small.signal(configure(48000, 128));
  assert.throws(() => small.render({ ...span, offline: true }), invalid);
});
