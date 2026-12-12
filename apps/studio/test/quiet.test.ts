import { expect, test } from 'vitest';
import { QuietPeriods } from '../src/audio/quiet.ts';

test.each([[3000, 1000],[1000, 3000]])('load and export complete at %d, %d', (a, b) => {
  const calls: [number, boolean][] = [];
  const periods = new QuietPeriods((until, reset) => calls.push([until, reset]));
  periods.begin();
  periods.begin();
  periods.end(a);
  expect(calls).toEqual([[Number.MAX_SAFE_INTEGER,false]]);
  periods.end(b);
  expect(calls.at(-1)).toEqual([3000,true]);
  periods.begin();
  periods.end(5000);
  expect(calls.at(-1)).toEqual([5000,true]);
});
