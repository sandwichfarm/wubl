// #221. Timing noise is allowed to suppress the shorthand. Missing internal timing is a failure.
import assert from 'node:assert/strict';
import test from 'node:test';
import { measuredInstrument } from './fixtures/profile-report.mjs';

const rows = ['idle (no notes)', '1 note held', '2 notes held', '4 notes held', '8 notes held',
  '16 notes held', '0.5 s after release'].map(scenario => ({
  scenario, runs:5, ms_per_block:0.07, ci95:[0.062,0.077],
}));
const flat = {
  role:'instrument', measured_in_module:true, rows,
  per_voice:{ ms:0.001, ci95:[-0.002,0.004], significant:false },
};
const rising = {
  ...flat, per_voice:{ ms:0.03, ci95:[0.02,0.04], significant:true }, per_voice_ms:0.03,
};

test('a measured instrument can have no significant per-voice cost', () => {
  assert.ok(measuredInstrument(flat));
  assert.equal(measuredInstrument({ ...flat, per_voice_ms:0.001 }), false);
  assert.equal(measuredInstrument({ ...flat, per_voice:{ ...flat.per_voice, ci95:[0.001,0.004] } }), false);
});

test('a significant fit must report its actual slope, even with a rounded lower bound', () => {
  assert.ok(measuredInstrument(rising));
  assert.ok(measuredInstrument({ ...rising, per_voice:{ ...rising.per_voice, ci95:[0,0.04] } }));
  for (const per_voice_ms of [undefined, 0.04, NaN]) {
    assert.equal(measuredInstrument({ ...rising, per_voice_ms }), false);
  }
  assert.equal(measuredInstrument({ ...rising, per_voice:{ ...rising.per_voice, ci95:[-0.01,0.04] } }), false);
});

test('the browser journey requires all internal timing rows and a valid fit', () => {
  for (const changes of [
    { measured_in_module:false }, { per_voice:undefined }, { rows:rows.slice(1) },
    { rows:rows.toReversed() }, { rows:rows.with(2,{ ...rows[2], ms_per_block:NaN }) },
    { per_voice:{ ...rising.per_voice, ci95:[0.04,0.05] } },
  ]) assert.equal(measuredInstrument({ ...rising, ...changes }), false);
});
