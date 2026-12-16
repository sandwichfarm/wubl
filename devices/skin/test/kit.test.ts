import { describe, expect, it } from 'vitest';
import { verifyInstrument } from '@wubl/device/verify';
import { definition } from '../src/device.ts';

describe('skin: the LI-001 verification kit', () => {
  // The HUMAN performer remembers each limb's last stroke, so an edit may carry forward (§15.1): that
  // pass skips the phrase trial and gives the spaced one a full breath.
  for (const [name, note, params, carriesState] of [['kick', 36, {}, false], ['snare', 37, {}, false], ['brushed snare, SMALL HOURS', 37, { model: 0 }, false], ['hi-hat, HUMAN performer', 38, { performer: 2 }, true]] as const) {
    it(`passes every check (${name})`, () => {
      const r = verifyInstrument(definition, { note, params, spacing: 12, carriesState });
      for (const c of r.checks) console.log(`${name}: ${c.ok ? 'ok ' : 'BAD'} ${c.name} ${c.detail ?? ''} ${c.metrics ? JSON.stringify(c.metrics) : ''}`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    }, 240_000);
  }
});
