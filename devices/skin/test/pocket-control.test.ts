import { expect, it } from 'vitest';
import { instrumentSurface } from '../../../tests/fixtures/instrument-surface.ts';
import { definition } from '../src/device.ts';
import { surface } from '../src/surface.ts';

it('drags pocket through zero, clamps its negative limit and stops edits on cancellation', () => {
  const panel = instrumentSurface(definition.params);
  surface(panel.root, panel.api);
  const pocket = panel.control('pocket');
  pocket.fire('pointerdown', { clientY: 10, pointerId: 4 });
  expect(pocket.setPointerCapture).toHaveBeenCalledWith(4);
  pocket.fire('pointermove', { clientY: 71 });
  expect(panel.params.pocket).toBe(-41.3);
  pocket.fire('pointermove', { clientY: 150 });
  expect(panel.params.pocket).toBe(-100);
  pocket.fire('pointercancel');
  pocket.fire('pointermove', { clientY: 10 });
  expect(panel.api.setParam).toHaveBeenCalledTimes(2);
  pocket.fire('dblclick');
  expect(panel.params.pocket).toBe(40);
});
