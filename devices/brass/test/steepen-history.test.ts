import { expect, it } from 'vitest';
import { Steepen } from '../src/physics.ts';

// At zero pressure shift the propagation delay is exactly 48 samples, or 96 half-samples.
// Use the entire history so this reference never wraps or overwrites a filter tap.
function linearHistory() {
  const input: number[] = [];
  const wave: number[] = [];
  const filtered: number[] = [];
  const sample = (age: number) => input.at(-1 - age) ?? 0;
  const tap = (age: number) => filtered.at(-1 - age) ?? 0;
  return (x: number, os: number) => {
    input.push(x);
    wave.push(sample(3));
    if (os === 1) return wave.at(-49) ?? 0;
    const mid = 2 * (0.30683 * (sample(3) + sample(2))
      - 0.06958 * (sample(4) + sample(1)) + 0.01275 * (sample(5) + sample(0)));
    wave.push(mid);
    filtered.push(wave.at(-98) ?? 0, wave.at(-97) ?? 0);
    return 0.5 * tap(5) + 0.30683 * (tap(4) + tap(6))
      - 0.06958 * (tap(2) + tap(8)) + 0.01275 * (tap(0) + tap(10));
  };
}

it('keeps the propagation and half-band delays exact across wraps, rate changes and resets', () => {
  const filter = new Steepen();
  for (const rate of [1, 2, 'mixed'] as const) {
    const reference = linearHistory();
    const expected = new Float64Array(4099);
    const actual = new Float64Array(expected.length);
    for (let i = 0; i < expected.length; i++) {
      filter.os = rate === 'mixed' ? 1 + (Math.floor(i / 113) % 2) : rate;
      const x = i < 127 ? Number(i === 0) : (i % 2 ? -1 : 1) * (1 + i % 127) / 128;
      expected[i] = reference(x, filter.os);
      actual[i] = filter.process(x);
    }
    expect(actual).toEqual(expected);
    filter.clear();
  }
});

it('resets both histories after nonlinear propagation at a non-aligned position', () => {
  const filter = new Steepen();
  const fresh = new Steepen();
  filter.amount = 12;
  for (let i = 0; i < 331; i++) filter.process(i % 2 ? -0.75 : 0.5);
  filter.clear();
  const render = (steepen: Steepen) => Float64Array.from({ length: 2053 }, (_, i) => {
    steepen.os = i % 179 < 91 ? 2 : 1;
    steepen.amount = (i % 41) / 8;
    return steepen.process((i % 97 - 48) / 64);
  });
  const expected = render(fresh);
  expect(expected.some(x => x !== 0)).toBe(true);
  expect(render(filter)).toEqual(expected);
});
