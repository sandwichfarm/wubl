import { expect, it } from 'vitest';
import { AdaptiveHorizon } from '@wubl/engine';

it('ignores malformed governor observations without interrupting an active pressure window', () => {
  const horizon = new AdaptiveHorizon();
  const advise = (levels: number[]) => horizon.update(levels, false, false, true, false, true);
  const metrics = [40, 2, .25, 35, 3, 128, 512 / 48];
  expect(advise([0, ...metrics])).toBeUndefined();
  expect(advise([])).toBeUndefined();
  expect(advise([5, ...metrics, 10])).toBeUndefined();
  expect(advise([250, ...metrics])).toBe(50);
  horizon.free();
});
