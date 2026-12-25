import { expect, it, vi } from 'vitest';
import { instrumentSurface } from '../../../tests/fixtures/instrument-surface.ts';
import { params, WAVES } from '../src/device.ts';
import { surface } from '../src/surface.ts';

it('draws a square and a triangle on their own oscillator layers and only redraws on a patch change', () => {
  const strokes: number[][] = [];
  let line: number[] = [];
  const point = (_x: number, y: number) => line.push(y);
  const pen = {
    scale: vi.fn(), clearRect: vi.fn(), fillText: vi.fn(), arc: vi.fn(), fill: vi.fn(),
    setLineDash: vi.fn(), quadraticCurveTo: vi.fn(), moveTo: point, lineTo: point,
    beginPath() { line = []; }, stroke() { strokes.push(line); },
  };
  const panel = instrumentSurface(params, pen);
  Object.assign(panel.params, { wave1: WAVES.indexOf('SQR'), wave2: WAVES.indexOf('TRI') });
  surface(panel.root, panel.api);
  panel.frame();
  const waves = strokes.filter(path => path.length === 241);
  expect(waves).toHaveLength(2);
  expect(new Set(waves[0]).size).toBeGreaterThan(30);
  expect(new Set(waves[1]).size).toBe(2);
  panel.frame();
  expect(pen.clearRect).toHaveBeenCalledTimes(1);
  panel.params.osc2 = 0;
  strokes.length = 0;
  panel.frame();
  expect(strokes.filter(path => path.length === 241)).toEqual([waves[1]]);
});
