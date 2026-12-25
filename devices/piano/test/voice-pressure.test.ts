import { expect, it } from 'vitest';
import { DeviceSession, rms } from '@wubl/device/verify';
import { Sympathetic } from '../src/body.ts';
import { definition } from '../src/device.ts';
import { designString, loopPitch } from '../src/string.ts';
import { SR } from './util.ts';

it('reuses a ringing key but allocates a fresh voice for one already fading out', () => {
  const session = new DeviceSession(definition, { params: { timing: 0, poly: 8 } });
  const strike = (t: number, note: number) => ({ t, kind: 'on' as const, note, vel: 0.6 });
  const keys = Array.from({ length: 8 }, (_, i) => strike(i, 60 + i));
  const sound = session.block(512, [
    ...keys, { t: 60, kind: 'off', note: 60 }, strike(80, 60),
    { t: 100, kind: 'off', note: 60 }, strike(120, 72), strike(140, 60), strike(160, 60),
  ]);
  const reports = session.replies.flatMap(m => m.type === 'report' ? m.entries : []);
  const steals = reports.filter(e => e.kind === 'limited').map(e => [e.frame, e.note]);
  expect(steals).toEqual([[120, 72], [140, 60]]);
  expect(rms(sound)).toBeGreaterThan(0);
  expect(session.faults).toEqual([]);
});

it('reports a full-keyboard cluster at the right event frame and stops all ringing and fading strings on panic', () => {
  const session = new DeviceSession(definition, { params: { timing: 0, poly: 64 } });
  // Strike 73 distinct keys before the first stolen voice finishes its 5 ms fade.
  const keys = Array.from({ length: 73 }, (_, i) => ({ t: i, kind: 'on' as const, note: 21 + i, vel: 0.5 }));
  const sound = session.block(512, [...keys, { t: 301, kind: 'panic' }]);
  const limited = session.replies.flatMap(m => m.type === 'report' ? m.entries.filter(e => e.kind === 'limited') : []);
  expect(limited.filter(e => e.frame === 72 && e.note === 93)).toHaveLength(2);
  expect(rms(sound, 0, 602)).toBeGreaterThan(0);
  expect(rms(sound, 602)).toBe(0);
  expect(rms(session.block(512))).toBe(0);
  expect(session.faults).toEqual([]);
});

it('keeps the fundamental tuned as stiffness stretches the higher partials', () => {
  for (const frequency of [55, 220, 880]) {
    const design = designString(frequency, 0.0008, SR, 5, 1, 6000);
    expect(loopPitch(design, SR, frequency * 1.01)).toBeCloseTo(frequency, 4);
    expect(loopPitch(design, SR, frequency * 3, 3)).toBeGreaterThan(frequency * 3);
  }
});

it('shortening open-string decay attenuates the sympathetic tail without moving the first echo', () => {
  const impulse = (feedback: number) => {
    const bank = new Sympathetic(SR);
    bank.tune(0, 400, 2);
    bank.setRange(0, 1);
    bank.open[0] = bank.base = 1;
    bank.setDecay(feedback);
    const stereo = new Float64Array(2);
    return Float64Array.from({ length: 960 }, (_, i) => {
      bank.tick(i === 0 ? 1 : 0, stereo);
      return stereo[0]!;
    });
  };
  const long = impulse(0.98), short = impulse(0.25);
  expect(long.slice(0, 180)).toEqual(short.slice(0, 180));
  expect(rms(long, 480)).toBeGreaterThan(10 * rms(short, 480));
});
