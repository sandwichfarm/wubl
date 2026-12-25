import { expect, it } from 'vitest';
import { DeviceSession, rms } from '@wubl/device/verify';
import { definition } from '../src/device.ts';

const sample = 'sha256:' + '8'.repeat(64);
const zone = { t: 0, kind: 'zone', note: 60, sample, start: 17, frames: 96, semis: 0, gain: 0.5 } as const;
const strike = { t: 0, kind: 'on', note: 60, vel: 1 } as const;

it('refuses a dropped sample without replaying the old binding and accepts the replacement after panic', () => {
  const session = new DeviceSession(definition);
  const load = (v: number) => session.send({ type: 'sample.load', id: sample, frames: 128, pcm: new Float32Array(256).fill(v) });
  load(0.5);
  expect(session.block(128, [zone, strike])[60]).toBeCloseTo(0.25);
  session.send({ type: 'sample.drop', id: sample });
  expect(rms(session.block(128, [{ ...zone, t: 128 }, { ...strike, t: 128 }]))).toBe(0);
  session.block(64, [{ ...zone, t: 256 }, { kind: 'panic', t: 270 }]);
  load(-0.5);
  const rebound = session.block(128, [{ ...zone, t: 320 }, { ...strike, t: 320 }, { kind: 'panic', t: 380 }]);
  expect(rebound[60]).toBeCloseTo(-0.25);
  expect(rms(rebound, 120)).toBe(0);
  expect(session.faults).toEqual([]);
});

it('a backwards grain inside a slice matches the same slice reversed before loading, even when the head wraps', () => {
  const play = (reverse: boolean) => {
    const session = new DeviceSession(definition, { params: { mode: 2, grain: 12, density: 160, speed: -100, spray: 0 } });
    const pcm = new Float32Array(256);
    for (let i = 0; i < zone.frames; i++) {
      const j = 2 * (zone.start + i);
      pcm[j] = (reverse ? i : zone.frames - 1 - i) / zone.frames;
      pcm[j + 1] = -pcm[j]!;
    }
    session.send({ type: 'sample.load', id: sample, frames: 128, pcm });
    const result = session.block(2048, [{ ...zone, reverse }, strike]);
    expect(session.faults).toEqual([]);
    expect(rms(result, 3000)).toBeGreaterThan(0.01);
    return result;
  };
  expect(play(true)).toEqual(play(false));
});
