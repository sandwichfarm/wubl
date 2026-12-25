import { expect, it } from 'vitest';
import { instrumentSurface } from '../../../tests/fixtures/instrument-surface.ts';
import { definition } from '../src/device.ts';
import { surface } from '../src/surface.ts';

it('toggles sostenuto independently of half-pedalling and double-click release', () => {
  const panel = instrumentSurface(definition.params);
  surface(panel.root, panel.api);
  const pedal = panel.control('pedal');
  pedal.fire('pointerdown', { clientY: 100 });
  pedal.fire('pointermove', { clientY: 60 });
  pedal.fire('pointerup');
  panel.control('sost').fire('click');
  expect(panel.params).toMatchObject({ pedal: 50, sost: 1 });
  pedal.fire('dblclick');
  expect(panel.params).toMatchObject({ pedal: 0, sost: 1 });
  panel.control('sost').fire('click');
  expect(panel.params.sost).toBe(0);
});
