import { expect, it } from 'vitest';
import { renderDevice, rms } from '@wubl/device/verify';
import { definition } from '../src/device.ts';

it('slides back to the remaining held key, releases fully and reopens for a detached accented slide', () => {
  const { L, faults } = renderDevice(definition, [
    { t: 0, kind: 'on', note: 48, vel: 0.4 },
    { t: 500, kind: 'on', note: 55, vel: 0.4 },
    { t: 900, kind: 'on', note: 60, vel: 0.4 },
    { t: 1100, kind: 'off', note: 55 },
    { t: 1500, kind: 'off', note: 60 },
    { t: 11000, kind: 'off', note: 48 },
    { t: 19000, kind: 'fx', note: 72, id: 'slide', value: 1 },
    { t: 19000, kind: 'fx', note: 72, id: 'accent', value: 1 },
    { t: 19000, kind: 'on', note: 72, vel: 0.4 },
    { t: 22517, kind: 'panic' },
  ], { seconds: 0.5, params: { cutoff: 6000, reso: 0, poles: 1, slide: 50 } });
  expect(faults).toEqual([]);
  // The held C3 runs at 131 Hz, about thirteen cycles in the last 100 ms.
  const held = L.subarray(6200, 11000);
  const rises = held.filter((v, i) => v > 0 && held[i - 1]! <= 0).length;
  expect(rises).toBeGreaterThanOrEqual(12);
  expect(rises).toBeLessThanOrEqual(14);
  expect(rms(L, 18000, 19000)).toBe(0);
  expect(rms(L, 19000, 22517)).toBeGreaterThan(rms(held));
  expect(rms(L, 22517)).toBe(0);
});
