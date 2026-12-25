import { expect, it } from 'vitest';
import { ART_OPTIONS } from '../src/params.ts';
import { at, fx, lastReport, on, play, rms } from './util.ts';

it.each(['HAM', 'PUL', 'SLD'] as const)('reports an orphaned %s after panic and plucks the destination', art => {
  const take = play([
    on(0, 35, 0.7),
    { t: at(0.06), kind: 'panic' },
    fx(0.09, 37, 'art', ART_OPTIONS.indexOf(art)), on(0.09, 37, 0.7),
  ], 0.2);
  expect(rms(take, 0, at(0.06))).toBeGreaterThan(0);
  expect(rms(take, at(0.06), at(0.09))).toBe(0);
  expect(rms(take, at(0.09), take.length)).toBeGreaterThan(0);
  expect(lastReport).toContainEqual(expect.objectContaining({ kind: 'inferred', note: 37, frame: at(0.09) }));
});
