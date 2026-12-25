import { expect, it } from 'vitest';
import { AcousticIdentity } from '@wubl/device';
import { renderDevice, rms } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { INSTRUMENTS } from '../src/models.ts';
import { ART_OPTIONS } from '../src/params.ts';
import { Bore, biquadDelay, onePoleDelay } from '../src/physics.ts';
import { OPEN_BELL, Player } from '../src/player.ts';
import { SR, at } from './util.ts';

it('delays the written attack and drops the blowing note and bell tail at the panic frame', () => {
  const phrase = (art: 'DLY' | 'IMM') => renderDevice(definition, [
    { t: 0, kind: 'fx', note: 62, id: 'art', value: ART_OPTIONS.indexOf(art) },
    { t: 0, kind: 'fx', note: 62, id: 'dyn', value: 10 },
    { t: 0, kind: 'fx', note: 62, id: 'tun', value: -7 },
    { t: 0, kind: 'fx', note: 62, id: 'var', value: 9 },
    { t: 0, kind: 'on', note: 62, vel: 0.8 },
    { t: at(0.3), kind: 'panic' },
  ], { seconds: 0.35 });
  const slow = phrase('DLY'), fast = phrase('IMM');
  expect(slow.faults).toEqual([]);
  expect(rms(slow.L, 0, at(0.05))).toBeLessThan(rms(fast.L, 0, at(0.05)));
  expect(rms(slow.L, at(0.22), at(0.3))).toBeGreaterThan(0);
  expect(rms(slow.L, at(0.3)) + rms(slow.R, at(0.3))).toBe(0);
});

it('returns a linear trumpet player to rest even after changing partials', () => {
  const player = new Player(SR, INSTRUMENTS.trumpet!, new AcousticIdentity(7, 'trumpet'), {
    pressure: 1, tension: 0, lipQ: 1, compliance: 1, aperture: 1, stable: 0.8, life: 0.5,
    cutoff: 1, reflect: 0, flare: 0, cylinder: 0, slide: 0, tongue: 0.5, slurMs: 40, actionScale: 1,
    vibDepth: 0, vibRate: 5, vibDelay: 0.4, effort: 1, recover: 1, load: OPEN_BELL, handParam: 50,
    air: 0.1, age: 0.2, os: 1, steep: 0,
  });
  expect(player.busy).toBe(false);
  player.play(233.08, 0.8, 'tongued', 0.4, 7, 0);
  for (let i = 0; i < 2048; i++) player.tick();
  expect(player.busy).toBe(true);
  player.play(349.62, 0.8, 'legato', 0.55, 8, 0);
  expect(player.moved).toBe('slur');
  player.silence();
  player.tick();
  expect(player.busy).toBe(false);
  expect([player.out, player.inner, player.mouth]).toEqual([0, 0, 0]);
});

it('matches direct and transmitted bell pressure without steepening and clears the bore after the last reflection', () => {
  const tube = new Bore(SR);
  tube.configure({ cutoff: 1500, flare: 0.7, reflect: 0.95, cup: 2800, cupQ: 0.9 });
  tube.tune(440, 3);
  expect(tube.gain(440)).toBeGreaterThan(tube.gain(6000));
  tube.inject(1);
  expect(tube.idle).toBe(false);
  let peak = 0, error = 0;
  for (let i = 0; i < 2048; i++) {
    tube.arrive();
    peak = Math.max(peak, Math.abs(tube.radiated()));
    error = Math.max(error, Math.abs(tube.radiated() - tube.transmit(tube.atBell)));
    tube.inject(0);
  }
  expect(peak).toBeGreaterThan(0);
  expect(error).toBeLessThan(1e-8);
  expect(tube.idle).toBe(true);
});

it('gets the same phase delay for a one-pole filter and its biquad representation', () => {
  for (const w of [0.01, Math.PI / 4, Math.PI / 2]) {
    expect(onePoleDelay(0.25, w)).toBeCloseTo(biquadDelay(0.25, 0, 0, -0.75, 0, w), 10);
  }
});
