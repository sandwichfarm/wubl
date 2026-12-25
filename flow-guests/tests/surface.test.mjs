import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Guest, configure, load } from './guest.mjs';
import { decodeDeviceSignal, encodeShellSignal } from './reference.mjs';

const synth = load('acid');
const size = { width: 320, height: 120 };
const pull = { frames: 512, t0: 0, events: [], bpm: 120, playing: true };
const note = { t: 64, kind: 'on', note: 44, vel: 0.8 };

function surface(guest, event) {
  const update = guest.signal(encodeShellSignal({ type: 'surface', event }));
  if (update) return decodeDeviceSignal(update);
}

function draw(guest, time = 0) {
  return surface(guest, { ...size, type: 'frame', time }).draw;
}

function pointer(guest, type, x, y, pointerId = 12) {
  return surface(guest, { ...size, type, x, y, pointerId });
}

function param(guest, key, shift = false) {
  return surface(guest, { type: 'keydown', key, shift }).params[0];
}

function snapshot(guest) {
  return guest.signal({ type: 'state.get', id: 'patch' }).state;
}

test('the filter graph flashes on a note and its 250 ms animation never advances synthesis', () => {
  const shown = new Guest(synth);
  const hidden = new Guest(synth);
  for (const guest of [shown, hidden]) guest.signal(configure());
  const idle = draw(shown);
  assert.deepEqual(idle.map(d => d.op), [...Array(8).fill('rect'), 'path', 'circle']);
  assert.equal(idle[8].points.length, 322);
  assert.equal(idle[8].width, 2);
  const hit = { ...pull, events: [note] };
  const expected = hidden.render(hit);
  assert.deepEqual(shown.render(hit), expected);
  assert.equal(expected.findIndex(x => x !== 0), 64 * 2);
  assert.equal(draw(shown, 20)[8].width, 3.5);
  assert.equal(draw(shown, 145)[8].width, 2.75);
  assert.deepEqual(draw(shown, 270), idle);
  const next = { ...pull, t0: 512 };
  assert.deepEqual(shown.render(next), hidden.render(next));
  shown.close();
  hidden.close();
});

test('one captured pointer edits cutoff and resonance together, with no change until scheduled', () => {
  const guest = new Guest(synth);
  guest.signal(configure());
  const state = snapshot(guest);
  const before = draw(guest);
  pointer(guest, 'pointerdown', 120, 35);
  assert.match(draw(guest).at(-1).text, /420 Hz\s+70%/);
  pointer(guest, 'pointerdown', 5, 5, 9);
  assert.equal(pointer(guest, 'pointermove', 270, 100, 9), undefined);
  pointer(guest, 'pointerup', 120, 35, 9);
  const { params } = pointer(guest, 'pointermove', 200, 65);
  assert.ok(Math.abs(params[0].value - 420 * 200 ** 0.25) < 1e-10);
  assert.ok(Math.abs(params[1].value - 0.45) < 1e-12);
  assert.deepEqual(params.map(p => p.id), ['cutoff', 'reso']);
  assert.deepEqual(snapshot(guest), state);
  const events = params.map(p => ({ ...p, kind: 'param', t: 128 }));
  guest.render({ ...pull, events });
  assert.equal(snapshot(guest).params.cutoff, params[0].value);
  assert.notDeepEqual(draw(guest)[8].points, before[8].points);
  assert.deepEqual(pointer(guest, 'pointermove', 500, -120).params,
    [{ id: 'cutoff', value: 8000 }, { id: 'reso', value: 1 }]);
  pointer(guest, 'pointercancel', 0, 0);
  assert.equal(pointer(guest, 'pointermove', 300, 20), undefined);
  assert.equal(draw(guest).length, 10);
  guest.close();
});

test('arrow controls use the same normalized ranges, with finer moves under Shift', () => {
  const guest = new Guest(synth);
  guest.signal(configure());
  const state = snapshot(guest);
  assert.ok(Math.abs(param(guest, 'ArrowLeft').value - 420 / 200 ** 0.01) < 1e-10);
  assert.ok(Math.abs(param(guest, 'ArrowRight', true).value - 420 * 200 ** 0.001) < 1e-10);
  assert.deepEqual(param(guest, 'ArrowUp'), { id: 'reso', value: 0.71 });
  assert.deepEqual(param(guest, 'ArrowDown', true), { id: 'reso', value: 0.699 });
  assert.deepEqual(snapshot(guest), state);
  const four = draw(guest);
  guest.signal({ type: 'state.set', state: { params: { poles: 1 } } });
  assert.notDeepEqual(draw(guest)[8].points, four[8].points);
  // Unknown commands have no authority over the patch.
  for (const event of [{ type: 'keydown', key: 'Enter' }, { type: 'other' }]) {
    assert.equal(guest.signal({ type: 'surface', event }), undefined);
  }
  guest.close();
});

test('separate instances retain distinct patches before and after a time jump', () => {
  const a = new Guest(synth);
  const b = new Guest(synth);
  const state = { params: { cutoff: 9999, reso: -2, missing: 'ignore' } };
  a.signal({ type: 'state.set', state });
  b.signal({ type: 'state.set', state: { device: null } });
  for (const guest of [a, b]) guest.signal(configure());
  assert.equal(snapshot(a).params.cutoff, 8000);
  assert.equal(snapshot(a).params.reso, 0);
  assert.equal(snapshot(b).params.cutoff, 420);
  assert.notDeepEqual(a.render({ ...pull, events: [note] }), b.render({ ...pull, events: [note] }));
  const events = [
    { kind: 'param', id: 'unknown', value: 99 }, { kind: 'data', data: null },
    { kind: 'param', id: 'cutoff', value: 700 }, { kind: 'param', id: 'cutoff', value: 125 },
    { kind: 'panic' },
  ].map(e => ({ ...e, t: 5 }));
  assert.deepEqual(a.render({ ...pull, t0: 5, events }), new Float32Array(1024));
  assert.equal(snapshot(a).params.cutoff, 125);
  assert.equal(snapshot(a).params.unknown, undefined);
  assert.equal(snapshot(b).params.cutoff, 420);
  a.close();
  b.close();
});

test('Saturate ignores note events, unknown controls and optional surface traffic', () => {
  const guest = new Guest(load('fx-saturate'));
  guest.signal(configure());
  assert.equal(surface(guest, { type: 'frame', time: 0, ...size }), undefined);
  assert.equal(guest.signal({ type: 'capture', id: 'frame' }), undefined);
  assert.deepEqual(guest.render({ ...pull, events: [note] }), new Float32Array(1024));
  guest.close();
});
