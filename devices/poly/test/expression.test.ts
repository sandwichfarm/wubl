import { expect, it } from 'vitest';
import { renderDevice } from '@wubl/device/verify';
import { definition } from '../src/device.ts';

function phrase(bend: number, slide: number, pressure: number, afterRelease = false) {
  return renderDevice(definition, [
    { t: 0, kind: 'on', note: 57, vel: 0.8 },
    { t: 100, kind: 'on', note: 64, vel: 0.75 },
    { t: 380, kind: 'off', note: 64 },
    { t: afterRelease ? 390 : 215, kind: 'data', data: { action: 'expression', note: 64, bend, slide, pressure } },
    { t: 489, kind: 'on', note: 60, vel: 0.9 },
  ], { seconds: 0.025, params: { glide: 8, unison: 1, spread: 90, wave1: 1, wave2: 2 } });
}

it('limits over-range expression during a stereo glide without disturbing the preceding samples', () => {
  const limited = phrase(-48, 1, 1);
  expect(limited.faults).toEqual([]);
  expect(phrase(-60, 2, 1.5)).toEqual(limited);
  const dry = phrase(0, 0, 0);
  expect(limited.L.subarray(0, 215)).toEqual(dry.L.subarray(0, 215));
  expect(limited.L).not.toEqual(dry.L);
  expect(limited.R).not.toEqual(limited.L);
});

it('ignores malformed expression and leaves every release tail alone', () => {
  const dry = phrase(0, 0, 0);
  expect(phrase(5, 1, Infinity)).toEqual(dry);
  // Match event boundaries so the two active voices consume noise in the same order.
  expect(phrase(12, -1, 1, true)).toEqual(phrase(0, 0, 0, true));
});
