import { expect, it } from 'vitest';
import { AcousticIdentity } from '@wubl/device';
import { Voice } from '../src/voice.ts';
import { SR, at, on, play, rms } from './util.ts';

const reed = () => new Voice(SR, new AcousticIdentity(42, 'CLARINET'), 10, 0.7, null);

it('reserves a voice for a pending attack and the puff left by an interrupted attack', () => {
  const v = reed();
  expect(v.busy).toBe(false);
  v.attack(0.01, 0, 0.002);
  expect(v.busy).toBe(true);
  v.release(0.02, 0.01);
  expect(v.busy).toBe(true);
  v.clear();
  expect(v.busy).toBe(false);
});

it('keeps the voice busy as a negative pressure pulse travels along the bore and clears both waves', () => {
  const v = reed();
  const bore = v.bore;
  bore.tune(400, 0.6, 0.4, 3000);
  bore.incoming();
  bore.inject(-0.25);
  expect(v.busy).toBe(true);
  expect(bore.level).toBe(0);
  // Over the first period the incident pulse reaches the bell before a full round trip.
  const period = SR / 400;
  for (let i = 1; i < period && bore.level === 0; i++) {
    bore.incoming();
    bore.inject(0);
  }
  expect(bore.radiated).toBe(-0.25);
  expect(bore.level).toBe(0.25);
  v.clear();
  expect(v.busy).toBe(false);
  expect(bore.level).toBe(0);
  let peak = 0;
  for (let i = 0; i < period; i++) {
    peak = Math.max(peak, Math.abs(bore.incoming()));
    bore.inject(0);
  }
  expect(peak).toBe(0);
});

it('panic silences a sounding phrase, drops a simultaneous pending onset and permits a fresh note', () => {
  const stop = at(0.25), resume = at(0.32);
  const x = play([on(0, 60, 0.8), on(0.25, 65, 0.9), { kind: 'panic', t: stop }, on(0.32, 67, 0.8)], 0.55);
  expect(rms(x, at(0.15), stop)).toBeGreaterThan(0.01);
  expect(x.subarray(stop, resume).every((sample) => sample === 0)).toBe(true);
  expect(rms(x, at(0.45), x.length)).toBeGreaterThan(0.01);
});
