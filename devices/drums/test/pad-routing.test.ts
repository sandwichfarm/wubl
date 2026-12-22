import { expect, it } from 'vitest';
import { renderDevice, rms } from '@wubl/device/verify';
import { definition } from '../src/device.ts';

it.each([
  { name: 'snare', note: 37, side: 0 },
  { name: 'clap', note: 40, side: -1 },
  { name: 'rim', note: 41, side: -1 },
  { name: 'perc', note: 43, side: 1 },
])('$name respects its own level and stereo placement without leaking into an adjacent pad', ({ name, note, side }) => {
  const { L, R, faults } = renderDevice(definition, [
    { t: 0, kind: 'param', id: name + '_level', value: 0 },
    { t: 0, kind: 'on', note, vel: 0.9 },
    { t: 170, kind: 'on', note: 36, vel: 0.6 },
    { t: 480, kind: 'panic' },
    { t: 515, kind: 'param', id: name + '_level', value: 80 },
    { t: 515, kind: 'on', note, vel: 0.9 },
  ], { params: { width: 100 }, seconds: 0.05 });
  expect(faults).toEqual([]);
  expect(rms(L, 0, 170) + rms(R, 0, 170)).toBe(0);
  expect(rms(L, 170, 480)).toBeGreaterThan(0);
  expect(L.subarray(170, 480)).toEqual(R.subarray(170, 480));
  const l = rms(L, 515), r = rms(R, 515);
  expect(Math.min(l, r)).toBeGreaterThan(0);
  expect(Math.sign(r - l)).toBe(side);
});
