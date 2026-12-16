import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';
import { withDefaults } from './util.ts';

const model = (name: string): number => MODELS.findIndex((m) => m.name === name);

describe('brass: conformance', () => {
  // Budget (brief): eight full lip-and-bore players with 2× oversampled steepening are allowed up to
  // 2.0 ms per block at PLAY (they measure about 0.7 ms on a laptop, and about twice that on a slow CI
  // runner); SKETCH has to meet 1.5 ms.
  for (const [name, set, budgetMs] of [
    ['distant horn', {}, 2.0],
    ['four horns', { model: model('FOUR HORNS') }, 2.0],
    ['chamber brass', { model: model('CHAMBER BRASS') }, 2.0],
    ['distant horn, sketch', { quality: 0 }, 1.5],
    ['night trumpet, sketch', { model: model('NIGHT TRUMPET'), quality: 0 }, 1.5],
  ] as const) {
    it(`passes (${name})`, () => {
      const r = checkDevice(withDefaults(set), { budgetMs });
      console.log(`brass ${name} ${r.msPerBlock.toFixed(3)} ms/block`);
      for (const c of r.checks.filter((c) => !c.ok)) console.log(name, c.name, c.detail);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    });
  }
  it('declares its pages over real params, labels of 8 and noteFx of 3', () => {
    const ids = new Set(definition.params.map((p) => p.id));
    for (const pg of definition.pages) {
      expect(pg.params.length).toBeLessThanOrEqual(4);
      for (const id of pg.params) expect(ids.has(id)).toBe(true);
    }
    for (const p of definition.params) {
      expect(p.name).toBe(p.name.toUpperCase());
      expect(p.name.length).toBeLessThanOrEqual(8);
    }
    for (const fx of definition.noteFx ?? []) expect(fx.name.length).toBeLessThanOrEqual(3);
    expect(definition.reports).toBe(true);
    expect(definition.performance?.articulations?.length).toBeGreaterThan(5);
  });
});
