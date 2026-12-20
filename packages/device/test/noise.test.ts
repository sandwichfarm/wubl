import { expect, it } from 'vitest';
import { Noise } from '../src/dsp.ts';

it.each([0, 1, -1, 0x7fffffff, 0x80000000, 0x9e3779b9, 0x100000001])(
  'preserves the original sample sequence for seed %d',
  seed => {
    const noise = new Noise(seed);
    const reference = new Uint32Array([seed]);
    if (reference[0] === 0) reference[0] = 1;
    const expected = new Float64Array(8192);
    for (let i = 0; i < expected.length; i++) {
      reference[0] = reference[0]! ^ (reference[0]! << 13);
      reference[0] = reference[0]! ^ (reference[0]! >>> 17);
      reference[0] = reference[0]! ^ (reference[0]! << 5);
      expected[i] = reference[0]! / 2147483648 - 1;
    }
    const actual = Float64Array.from(expected, () => noise.next());
    expect(actual).toEqual(expected);
  },
);
