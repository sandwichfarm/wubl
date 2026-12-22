import { expect, it } from 'vitest';
import { DeviceSession } from '@wubl/device/verify';
import { definition, live } from '../src/device.ts';
import { ARTICULATIONS } from '../src/params.ts';
import { SR, at, fx, on, off, play, rms } from './util.ts';

it('substitutes a playable cello string when the written one is too high', () => {
  const performance = play([fx(0, 40, 'str', 1), on(0, 40)], 0.1, { performer: 2 });
  expect(live.note[0]).toBe(40);
  expect(live.string[0]).toBe(0);
  expect(performance.reports).toContainEqual(expect.objectContaining({ kind: 'adjusted', note: 40, frame: 0 }));
});

it('slurs back to the held note of a trill and lifts the bow automatically for spiccato', () => {
  const session = new DeviceSession(definition);
  session.block(4096, [on(0, 50)]);
  session.block(4096, [fx(0.1, 53, 'art', ARTICULATIONS.indexOf('LEGATO')), on(0.1, 53)]);
  expect(live.note[0]).toBe(53);
  session.block(4096, [off(0.2, 53)]);
  expect(live.note[0]).toBe(50);
  expect(live.bowing[0]).toBe(1);
  session.block(4096, [off(0.27, 50), fx(0.3, 54, 'art', ARTICULATIONS.indexOf('SPICC')), on(0.3, 54)]);
  session.block(2048);
  expect(live.bowing[0]).toBe(0);
  expect(session.faults).toEqual([]);
});

it('sounds both notes in a pizzicato double stop and cuts all ringing strings at panic', () => {
  const pizz = fx(0, 48, 'art', ARTICULATIONS.indexOf('PIZZ'));
  const stop = { t: at(0.05), kind: 'panic' } as const;
  const single = play([pizz, on(0, 48), stop], 0.1);
  const chord = play([pizz, on(0, 48), on(0, 57), stop], 0.1);
  expect(chord.mono.slice(0, stop.t)).not.toEqual(single.mono.slice(0, stop.t));
  expect(rms(chord.mono, 0, stop.t)).toBeGreaterThan(0);
  expect(rms(chord.mono, stop.t, chord.mono.length)).toBe(0);
});

it('retakes a repeated down-bow near the tip after a rest', () => {
  const session = new DeviceSession(definition, { params: { speed: 100, dynamic: 100, bowdir: 1 } });
  session.block(512, [on(0, 50, 1)]);
  while (live.pos[0]! < 0.82 && session.frame < 2 * SR) session.block(512);
  expect(live.pos[0]).toBeGreaterThan(0.8);
  // A 3/4 s rest completes the lift but keeps the bow within the same phrase.
  session.block(at(0.15), [{ t: session.frame, kind: 'off', note: 50 }]);
  for (let i = 0; i < 4; i++) session.block(at(0.15));
  session.block(512, [{ t: session.frame, kind: 'on', note: 53, vel: 0.9 }]);
  expect(live.dir[0]).toBe(1);
  expect(live.pos[0]).toBeLessThan(0.2);
  expect(session.faults).toEqual([]);
});

it('hands a legato melody from basses to violins when it jumps between their ranges', () => {
  const session = new DeviceSession(definition, { params: { model: 7, sync: 100 } });
  session.block(4096, [on(0, 32)]);
  expect([...live.bowing].some((v, i) => v && live.family[i] === 'bass')).toBe(true);
  session.block(4096, [on(0.1, 88)]);
  expect([...live.bowing].some((v, i) => v && live.family[i] === 'bass')).toBe(false);
  expect([...live.bowing].some((v, i) => v && live.family[i] === 'violin')).toBe(true);
  expect(session.faults).toEqual([]);
});
