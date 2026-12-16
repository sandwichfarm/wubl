import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';
import { withDefaults } from './util.ts';

describe('piano: conformance', () => {
  // The default budget (1.5 ms per block with 8 voices) at every QUALITY, RENDER included.
  for (const [name, set] of [['concert', {}], ['upright, felt', { size: 0, felt: 100 }], ['pedal down, far mics', { pedal: 100, distance: 100, air: 100 }], ['QUALITY SKETCH', { quality: 0 }], ['QUALITY RENDER, pedal down, old', { quality: 2, pedal: 100, age: 100 }]] as const) {
    it(`passes (${name})`, () => {
      const r = checkDevice(withDefaults(set));
      console.log(`piano ${name} ${r.msPerBlock.toFixed(3)} ms/block`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    });
  }
  it('declares its pages over real params', () => {
    const ids = new Set(definition.params.map((p) => p.id));
    for (const pg of definition.pages) for (const id of pg.params) expect(ids.has(id)).toBe(true);
    expect(definition.params.length).toBeLessThanOrEqual(256);
  });
});
