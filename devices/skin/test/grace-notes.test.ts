import { expect, it } from 'vitest';
import { Brush } from '../src/objects.ts';
import { ARTICULATIONS, BASE, V } from '../src/params.ts';
import { at, fx, on, play, rms, SR } from './util.ts';

const snare = BASE + V.SNARE;

it.each(['FLAM', 'DRAG'] as const)('panic cancels the queued %s main stroke after the first grace', art => {
  const events = [fx(0, snare, 'art', ARTICULATIONS.indexOf(art)), on(0, snare, 0.9)];
  const patch = { pocket: 0, life: 0, auto: 0 };
  const full = play(events, 0.1, patch);
  const cut = play([...events, { kind: 'panic', t: at(0.015) }], 0.1, patch);
  const plain = play([on(0, snare, 0.9)], 0.015, patch);
  const grace = rms(cut.mono, 0, at(0.015));
  expect(grace).toBeGreaterThan(0);
  expect(grace).toBeLessThan(rms(plain.mono, 0, plain.mono.length));
  expect(rms(full.mono, at(0.06), at(0.1))).toBeGreaterThan(0);
  expect(rms(cut.mono, at(0.015), at(0.1))).toBe(0);
  expect(cut.r.faults).toEqual([]);
});

it('a pedal splash reopens the hats after the initial close', () => {
  const pedal = BASE + V.PH;
  const open = [on(0, BASE + V.OH, 0.7)];
  const close = on(0.06, pedal, 1);
  const normal = play([...open, close], 0.25).mono;
  const splash = play([...open, fx(0.06, pedal, 'art', ARTICULATIONS.indexOf('SPLASH')), close], 0.25).mono;
  expect(splash.slice(0, at(0.06))).toEqual(normal.slice(0, at(0.06)));
  expect(rms(splash, at(0.15), at(0.25))).toBeGreaterThan(rms(normal, at(0.15), at(0.25)));
});

it('changing from a felt to a wood beater changes the kick attack', () => {
  const kick = [on(0, BASE + V.KICK, 0.8)];
  expect(play(kick, 0.02, { kick_beater: 1 }).mono).not.toEqual(play(kick, 0.02, { kick_beater: 3 }).mono);
});

it('a written buried kick overrides full rebound at the chosen strike position', () => {
  const kick = BASE + V.KICK;
  const hit = [fx(0, kick, 'pos', 30), on(0, kick, 0.8)];
  const patch = { kick_beater: 3, auto: 0, life: 0, rebound: 100 };
  const free = play(hit, 0.35, patch).mono;
  const buried = play([fx(0, kick, 'art', ARTICULATIONS.indexOf('BURIED')), ...hit], 0.35, patch).mono;
  const resting = play(hit, 0.35, { ...patch, rebound: 0 }).mono;
  const defaultAttack = play([on(0, kick, 0.8)], 0.02, patch).mono;
  expect(free.subarray(0, defaultAttack.length)).not.toEqual(defaultAttack);
  expect(buried.every((v, i) => v === resting[i])).toBe(true);
  expect(rms(buried, at(0.15), buried.length)).toBeLessThan(rms(free, at(0.15), free.length) * 0.7);
});

it('lifting a brush ends contact while its tap rings, clearing also stops the tail', () => {
  const brush = new Brush(SR);
  brush.configure(0.4, 0.7);
  brush.sweep(0.7, 0.5, -1, 2, 42);
  brush.process();
  expect(brush.isSweeping).toBe(true);
  brush.lift();
  expect(brush.isSweeping).toBe(false);
  expect(brush.active).toBe(true);
  brush.clear();
  expect(brush.active).toBe(false);
  expect([brush.drive, brush.direct]).toEqual([0, 0]);
});
