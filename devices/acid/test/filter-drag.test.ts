import { expect, it, vi } from 'vitest';
import { runDevice } from '@wubl/device/flow';
import { instrumentSurface } from '../../../tests/fixtures/instrument-surface.ts';

vi.mock('@wubl/device/flow', async load => ({ ...await load<typeof import('@wubl/device/flow')>(), runDevice: vi.fn() }));

async function filterPanel(context: object) {
  vi.resetModules();
  vi.mocked(runDevice).mockClear();
  await import('../src/main.ts');
  expect(runDevice).toHaveBeenCalledOnce();
  const [definition, options] = vi.mocked(runDevice).mock.calls[0]!;
  const panel = instrumentSurface(definition.params, context);
  options!.surface!(panel.root, panel.api);
  return panel;
}

it('drags cutoff logarithmically and resonance linearly in CSS pixels and releases the pointer', async () => {
  const panel = await filterPanel({ scale: vi.fn() });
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

it('draws the shallower high end of the two-pole filter and fades the activity light', async () => {
  let now = 1000;
  vi.stubGlobal('performance', { now: () => now });
  const pen = {
    scale: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), stroke: vi.fn(),
    lineTo: vi.fn<(x: number, y: number) => void>(), arc: vi.fn(), fill: vi.fn(), fillStyle: '',
  };
  const panel = await filterPanel(pen);
  panel.api.view().activity.set(1, now);
  panel.frame();
  const [right, fourPole] = pen.lineTo.mock.calls.at(-1)!;
  expect(right).toBe(320);
  expect(pen.fillStyle).toBe('rgba(200,240,60,1)');
  panel.params.poles = 1;
  now += 250;
  panel.frame();
  const [end, twoPole] = pen.lineTo.mock.calls.at(-1)!;
  expect(end).toBe(right);
  expect(twoPole).toBeLessThan(fourPole);
  expect(pen.fillStyle).toBe('rgba(200,240,60,0.25)');
  expect(pen.fill).toHaveBeenCalledTimes(2);
});
