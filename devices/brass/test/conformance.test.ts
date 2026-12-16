import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';
import { withDefaults } from './util.ts';

const model = (name: string): number => MODELS.findIndex((m) => m.name === name);

describe('brass: conformance', () => {
  for (const [name, set] of [
    ['distant horn', {}],
    ['four horns', { model: model('FOUR HORNS') }],
    ['chamber brass', { model: model('CHAMBER BRASS') }],
    ['night trumpet, sketch', { model: model('NIGHT TRUMPET'), quality: 0 }],
  ] as const) {
    it(`passes (${name})`, () => {
      const r = checkDevice(withDefaults(set));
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
