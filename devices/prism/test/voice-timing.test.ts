import { describe, expect, it } from 'vitest';
import { Noise } from '@wubl/device';
import { renderDevice, rms } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { NOISES, SUB_SHAPES, WARPS } from '../src/params.ts';
import { Lfo, NoiseGen, subWave } from '../src/parts.ts';

const notes = [
  { t: 13, kind: 'on', note: 64, vel: 0.72 },
  { t: 857, kind: 'off', note: 64 },
] as const;

// A voice's control ticks and the one-sample feedback between oscillators
// must survive a host render boundary, including one in the release tail.
function render(params: Record<string, number>, blocks: number | readonly number[]) {
  return renderDevice(definition, notes, { seconds: 1024 / 48000, blocks,
    params: { auni: 4, awamt: 67, bon: 1, bsemi: 7, bpos: 38, e1h: 4, e1r: 2, l1div: 0, ...params },
  });
}

function checkBlocks(params: Record<string, number>) {
  const full = render(params, 512);
  expect(full.faults).toEqual([]);
  for (const channel of [full.L, full.R]) {
    expect(rms(channel, 0, 13)).toBe(0);
    expect(rms(channel, 50, 857)).toBeGreaterThan(0.01);
    expect(rms(channel, 960)).toBe(0);
  }
  expect(render(params, [31, 1, 33, 127])).toEqual(full);
}

describe('Prism voice timing', () => {
  it.each(WARPS.slice(1))('%s renders identically across irregular blocks', name => {
    const awarp = WARPS.indexOf(name);
    checkBlocks({ awarp, unimode: awarp % 4 });
  });

  it.each([
    { awarp: 13, bwarp: 14, subdirect: 0 },
    { awarp: 15, bwarp: 13, subdirect: 1 },
  ])('preserves reciprocal modulation, filtering and sub routing with %o', patch => {
    checkBlocks({ ...patch, bwamt: 39, noon: 1, nocolor: 2, subon: 1, fon: 1, fs: 1, fn: 1 });
  });

  it.each([13, 14, 15])('agrees with one-way modulation when warp %i has zero depth', warp => {
    // Both oscillators still run. With one depth at zero the feedback loop
    // must match the block renderer, including A's one-sample delay.
    const params = { awarp: warp, bwarp: warp, buni: 3, bwamt: 39 };
    const blocks = [31, 1, 33, 127];
    expect(render({ ...params, awamt: 0 }, blocks)).toEqual(render({ ...params, awarp: 0 }, 512));
    expect(render({ ...params, bwamt: 0 }, blocks)).toEqual(render({ ...params, bwarp: 0 }, 512));
  });
});

describe('Prism modulation and audio sources', () => {
  it('steps and interpolates the same seeded LFO endpoints', () => {
    const sample = (shape: number) => {
      const lfo = new Lfo(new Noise(21));
      lfo.start(0);
      // A 2 Hz cycle at 48 kHz takes 24,000 frames.
      const nodes = new Float64Array(8);
      return [6000, 6000, 12000].map(n => lfo.next(n, 48000, 2, shape, 0, nodes, 0, 0, 0));
    };
    expect(sample(2)).toEqual([0.25, 0.5, 0]);
    expect(sample(3)).toEqual([0.75, 0.5, 1]);
    expect(sample(4)).toEqual([1, 0, 1]);
    const [start, held, next] = sample(5);
    expect(held).toBe(start);
    expect(next).not.toBe(start);
    const [quarter, half, end] = sample(6);
    expect(quarter).not.toBe(start);
    expect(half).toBeCloseTo((start! + next!) / 2, 10);
    expect(end).toBe(next);
  });

  it.each(SUB_SHAPES)('%s stays continuous across the phase wrap', name => {
    const sample = (phase: number) => subWave(SUB_SHAPES.indexOf(name), phase, 1 / 64);
    expect(sample(1 - 1e-8)).toBeCloseTo(sample(0), 5);
    const cycle = Array.from({ length: 64 }, (_, i) => sample(i / 64));
    expect(Math.max(...cycle)).toBeGreaterThan(0.8);
    expect(Math.min(...cycle)).toBeLessThan(-0.8);
  });

  it.each(NOISES)('%s reproduces the same seeded samples with linear interpolation one octave down', name => {
    const color = NOISES.indexOf(name);
    const normal = new NoiseGen(new Noise(21));
    const lower = new NoiseGen(new Noise(21));
    const samples = Float64Array.from({ length: 4096 }, () => normal.next(color, 1));
    expect(samples.some(x => Math.abs(x) > 0.1)).toBe(true);
    const pitched = Float64Array.from({ length: 8192 }, () => lower.next(color, 0.5));
    expect(samples.every((sample, i) => pitched[2 * i + 1] === sample)).toBe(true);
    expect(samples.every((sample, i) => {
      const midpoint = ((samples[i - 1] ?? 0) + sample) / 2;
      return Math.abs(midpoint - pitched[2 * i]!) < 1e-12;
    })).toBe(true);
  });
});
