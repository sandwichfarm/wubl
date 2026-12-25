import { expect, it } from 'vitest';
import { renderDevice, rms } from '@wubl/device/verify';
import { definition } from '../src/device.ts';

it('panic forgets all held keys so a new key can release the noise bed on its own', () => {
  const { L, R, faults } = renderDevice(definition, [
    { kind: 'on', t: 0, note: 50, vel: 1 },
    { kind: 'on', t: 100, note: 52, vel: 0.7 },
    { kind: 'panic', t: 301 },
    { kind: 'on', t: 750, note: 60, vel: 1 },
    { kind: 'off', t: 1300, note: 60 },
  ], { params: { fade: 5 }, seconds: 0.12 });
  expect(faults).toEqual([]);
  for (const channel of [L, R]) {
    expect(rms(channel, 120, 301)).toBeGreaterThan(0);
    expect(rms(channel, 301, 750)).toBe(0);
    expect(rms(channel, 800, 1300)).toBeGreaterThan(0);
    expect(rms(channel, 5400)).toBe(0);
  }
});
