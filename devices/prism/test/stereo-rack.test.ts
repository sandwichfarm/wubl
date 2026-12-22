import { describe, expect, it } from 'vitest';
import { FxVals, Rack } from '../src/fx.ts';
import { DISTS, FILTERS, FX } from '../src/params.ts';

const sampleRate = 48000;

function effect(name: (typeof FX)[number]) {
  const values = new FxVals();
  values.on[FX.indexOf(name)] = 1;
  return values;
}

// The filter runs fully wet at 6 kHz, exactly eight samples per cycle.
// Feed one side only so a shared state between channels is detectable.
function response(name: (typeof FILTERS)[number], input: number[]) {
  const values = effect('FILTER');
  values.xftype = FILTERS.indexOf(name);
  values.xfcut = 6000;
  values.xfres = 0.5;
  const left = Float32Array.from(input);
  const right = new Float32Array(input.length);
  const rack = new Rack(sampleRate);
  rack.process(left, right, 0, 5, values);
  rack.process(left, right, 5, left.length - 5, values);
  expect(right.every(s => s === 0)).toBe(true);
  expect(left.every(Number.isFinite)).toBe(true);
  return left;
}

describe('Prism stereo rack', () => {
  it('distinguishes symmetric clipping, asymmetric diode drive, wave folding and rectification', () => {
    const pulse = (mode: (typeof DISTS)[number]) => {
      const values = effect('DIST');
      values.dimode = DISTS.indexOf(mode);
      const left = Float32Array.of(0.75), right = Float32Array.of(-0.75);
      new Rack(sampleRate).process(left, right, 0, 1, values);
      return [left[0]!, right[0]!] as const;
    };
    const [hard, inverted] = pulse('HARD');
    expect(hard).toBeCloseTo(0.9985);
    expect(inverted).toBe(-hard);
    const [positive, negative] = pulse('DIODE');
    expect(negative).toBeLessThan(0);
    expect(positive).toBeGreaterThan(-negative);
    const [fold, reverse] = pulse('SIN FOLD');
    expect(fold).toBeLessThan(0);
    expect(reverse).toBe(-fold);
    const [rect, other] = pulse('RECTIFY');
    expect(rect).toBeGreaterThan(0);
    expect(other).toBe(rect);
  });

  it('separates the two flanger delays and clears their feedback on reset', () => {
    const rack = new Rack(sampleRate);
    const values = effect('FLANGER');
    values.flmix = 1;
    const left = new Float32Array(512), right = left.slice();
    left[0] = right[0] = 1;
    rack.process(left, right, 0, 512, values);
    expect([left[0], right[0]]).toEqual([0.5, 0.5]);
    expect(left.findIndex((v, i) => i > 0 && v !== 0)).toBe(98);
    expect(right.findIndex((v, i) => i > 0 && v !== 0)).toBe(182);
    rack.reset();
    rack.process(left.fill(0), right.fill(0), 0, 512, values);
    expect(left.some(Boolean) || right.some(Boolean)).toBe(false);
  });

  it('rejects DC in high-pass and band-pass modes and retains it in notch, peak and phaser modes', () => {
    const step = Array(256).fill(1);
    for (const mode of ['HP12', 'HP24', 'BP24'] as const) {
      expect(response(mode, step).at(-1)).toBeCloseTo(0, 5);
    }
    for (const mode of ['NOTCH', 'PEAK'] as const) expect(response(mode, step).at(-1)).toBeCloseTo(1, 5);
    // Four all-passes give unity DC. With feedback gain .45 and half wet, the DC gain follows.
    expect(response('PHASER', step).at(-1)).toBeCloseTo((1 + 1 / 0.55) / 2, 5);
  });

  it('returns a comb impulse after one period and flips only negative feedback on the next', () => {
    const impulse = [1, ...Array(24).fill(0)];
    for (const mode of ['COMB+', 'COMB-', 'FLANGE'] as const) {
      const trace = response(mode, impulse);
      expect([trace[0], trace[8], trace[16]]).toEqual([0.5, 0.5, mode === 'COMB-' ? -0.25 : 0.25]);
    }
  });

  it('keeps ring and sample-hold phase across the split', () => {
    const sine = response('RING MOD', Array(16).fill(1));
    expect([sine[2], sine[6], sine[10]]).toEqual([1, -1, 1]);
    const held = response('S&H', Array.from({ length: 16 }, (_, i) => i / 16));
    expect([...held]).toEqual([...Array(8).fill(0), ...Array(8).fill(0.5)]);
  });
});
