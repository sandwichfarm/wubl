import { describe, expect, it } from 'vitest';
import { verifyInstrument } from '@wubl/device/verify';
import { definition } from '../src/device.ts';

describe('skin: the LI-001 verification kit', () => {
  for (const [name, note, params] of [['kick', 36, {}], ['snare', 37, {}], ['brushed snare, SMALL HOURS', 37, { model: 0 }]] as const) {
    it(`passes every check (${name})`, () => {
      const r = verifyInstrument(definition, { note, params, spacing: 12 });
      for (const c of r.checks) console.log(`${name}: ${c.ok ? 'ok ' : 'BAD'} ${c.name} ${c.detail ?? ''} ${c.metrics ? JSON.stringify(c.metrics) : ''}`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    }, 240_000);
  }
});
