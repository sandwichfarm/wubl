import { describe, expect, it } from 'vitest';
import { checkDevice } from '../src/conformance.ts';
import { verifyInstrument } from '../src/verify.ts';
import { FIXTURES } from './fixtures/instruments.ts';

/** The wind's breath carries an edit forward through the phrase (§15.1): compare it after a full breath. */
const OPTS: Record<string, Parameters<typeof verifyInstrument>[1]> = { wind: { carriesState: true, spacing: 3.5 } };

/**
 * Every fixture instrument, built only from the acoustic library, passes the device conformance checks
 * (the render budget is timed separately in budget.test.ts) and every check of the verification kit.
 */
describe('acoustic library: fixture instruments', () => {
  for (const def of FIXTURES) {
    it(`${def.name} passes conformance`, () => {
      const r = checkDevice(def);
      expect(r.checks.filter((c) => !c.ok && !c.name.startsWith('render budget'))).toEqual([]);
    });
    it(`${def.name} passes the verification kit`, () => {
      const r = verifyInstrument(def, { note: 57, ...OPTS[def.name] });
      for (const c of r.checks) console.log(`${def.name}: ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}${c.metrics ? ` ${JSON.stringify(c.metrics, (_k, v) => (typeof v === 'number' ? Number(v.toPrecision(3)) : v))}` : ''}`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    }, 120_000);
  }
});
