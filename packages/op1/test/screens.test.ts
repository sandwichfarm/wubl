import { expect, it } from 'vitest';
import { iso, screens } from '../src/index.ts';

it('keeps the complete screen inventory in synth, drum and effect order', () => {
  const groups = [
    ['synth', 'cluster digital dimension dna drwave dsynth fm phase pulse string voltage vocoder'],
    ['drum', 'dbox'],
    ['fx', 'amp cwo delay fazer grid mother nitro phone punch spring terminal'],
  ] as const;
  const expected = groups.flatMap(([kind, names]) => names.split(' ').map(id => ({ kind, id })));
  expect(screens.map(({ kind, id }) => ({ kind, id }))).toEqual(expected);
});

it('projects symmetric isometric axes and raises the tile by one scaled unit', () => {
  const [right, down] = iso(240, 120, 1, 0, 0, 40);
  const [left, across] = iso(240, 120, 0, 1, 0, 40);
  expect(down).toBe(140);
  expect(across).toBe(down);
  expect(right - 240).toBeCloseTo(240 - left);
  expect(Math.hypot(right - 240, down - 120)).toBeCloseTo(40, 2);
  expect(iso(240, 120, 1, 1, 1, 40)).toEqual([240, 120]);
});
