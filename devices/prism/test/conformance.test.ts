import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';
import { withDefaults } from './util.ts';

describe('prism conformance', () => {
  it('passes at its defaults', () => {
    const r = checkDevice(definition);
    console.log(`prism ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
  it('passes with every section on', () => {
    const r = checkDevice(withDefaults({
      bon: 1, subon: 1, noon: 1, fon: 1, auni: 4, buni: 4, awarp: 13, awamt: 40,
      hyon: 1, dion: 1, flon: 1, phon: 1, chon: 1, dlon: 1, coon: 1, eqon: 1, xfon: 1, rvon: 1,
    }));
    console.log(`prism all-on ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
});
