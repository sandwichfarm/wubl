import { expect, it, vi } from 'vitest';
import { runDevice } from '@wubl/device';
import { instrumentSurface } from '../../../tests/fixtures/instrument-surface.ts';

vi.mock('@wubl/device', async load => ({ ...await load<typeof import('@wubl/device')>(), runDevice: vi.fn() }));

it('drags cutoff logarithmically and resonance linearly in CSS pixels and releases the pointer', async () => {
  await import('../src/main.ts');
  expect(runDevice).toHaveBeenCalledOnce();
  const [definition, options] = vi.mocked(runDevice).mock.calls[0]!;
  const panel = instrumentSurface(definition.params, { scale: vi.fn() });
  options!.surface!(panel.root, panel.api);
  const filter = panel.control('canvas');
  filter.fire('pointermove', { clientX: 20, clientY: 20 });
  expect(panel.api.setParam).not.toHaveBeenCalled();
  filter.fire('pointerdown', { clientX: 40, clientY: 40 });
  filter.fire('pointermove', { clientX: 120, clientY: 70 });
  expect(panel.params.cutoff).toBeCloseTo(420 * (8000 / 40) ** 0.25);
  expect(panel.params.reso).toBeCloseTo(0.45);
  filter.fire('pointerup');
  filter.fire('pointermove', { clientX: 220, clientY: 10 });
  expect(panel.api.setParam).toHaveBeenCalledTimes(2);
});
