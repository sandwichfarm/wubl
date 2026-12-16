import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { withParams } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { KITS } from '../src/kits.ts';

describe('skin: conformance and render budget', () => {
  for (const [name, set] of [['DUST & SKIN (default, PLAY)', {}], ['SMALL HOURS, brushes', { model: 0 }], ['WIDE KIT, far mics', { model: 9, distance: 100, air: 100 }], ['CHAMBER, mallets', { model: 4 }], ['SKETCH', { quality: 0 }]] as const) {
    it(`passes, within 1.5 ms per block (${name})`, () => {
      const r = checkDevice(withParams(definition, set));
      console.log(`skin ${name}: ${r.msPerBlock.toFixed(3)} ms/block`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    }, 30_000);
  }
  it('every factory kit passes', () => {
    for (let m = 0; m < KITS.length; m++) {
      const r = checkDevice(withParams(definition, { model: m }), { budgetMs: 1.5 });
      console.log(`skin ${KITS[m]!.name}: ${r.msPerBlock.toFixed(3)} ms/block`);
      expect(r.checks.filter((c) => !c.ok), KITS[m]!.name).toEqual([]);
    }
  }, 120_000);
});
