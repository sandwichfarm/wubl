import { describe, expect, it } from 'vitest';
import { verifyInstrument } from '@wubl/device/verify';
import { definition } from '../src/device.ts';

/**
 * The 0a verification kit (§17.1). The bow's direction and travel carry from one note to the next on
 * purpose (§15.1), so the phrase trial of stable variation is skipped (`carriesState`); after a rest
 * the player starts afresh, which the spaced trial checks.
 */
describe('bow: verification kit', () => {
  for (const [name, params, note] of [['solo cello', { model: 2 }, 48], ['solo violin', { model: 0 }, 67], ['chamber violins', { model: 4 }, 67], ['full section', { model: 7 }, 55]] as const) {
    it(`passes every check (${name})`, () => {
      const r = verifyInstrument(definition, { note, params, carriesState: true });
      for (const c of r.checks) console.log(`${name}: ${c.ok ? 'ok ' : 'FAIL'} ${c.name} ${c.detail ?? ''} ${c.metrics ? JSON.stringify(c.metrics) : ''}`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    }, 240_000);
  }
});
