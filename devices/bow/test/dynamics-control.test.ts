import { expect, it } from 'vitest';
import { instrumentSurface } from '../../../tests/fixtures/instrument-surface.ts';
import { definition } from '../src/device.ts';
import { surface } from '../src/surface.ts';

it('nudges dynamics from the echoed host value and suppresses repeated edits at the limit', () => {
  const panel = instrumentSurface(definition.params);
  surface(panel.root, panel.api);
  panel.params.dynamic = 97;
  const knob = panel.control('dynamic');
  expect(knob.fire('wheel', { deltaY: -120 })).toBe(false);
  expect(panel.params.dynamic).toBe(99);
  knob.fire('wheel', { deltaY: -120 });
  knob.fire('wheel', { deltaY: -120 });
  expect(panel.params.dynamic).toBe(100);
  expect(panel.api.setParam).toHaveBeenCalledTimes(2);
  knob.fire('dblclick');
  expect(panel.params.dynamic).toBe(70);
});
