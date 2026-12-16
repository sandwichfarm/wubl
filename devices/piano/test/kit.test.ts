import { describe, expect, it } from 'vitest';
import { checkBlockSizes, checkClockOrigin, checkDeterminism, checkStability, verifyInstrument } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { PRESETS } from '../src/presets.ts';

/**
 * The LI-001 verification kit (§17.1) over the piano: determinism, block-size and clock independence,
 * velocity as instruction, memory, idle silence, stable variation, stability and the state round trip.
 */
const preset = (name: string): Record<string, number> => ({ ...PRESETS.find((p) => p.name === name)!.values });

describe('piano: verification kit (LI-001 §17.1)', () => {
  const cases: [string, Record<string, number>, number][] = [
    ['defaults, C4', {}, 60],
    ['defaults, D2 (one string per key, two polarisations)', {}, 38],
    ['QUALITY SKETCH', { quality: 0 }, 60],
    ['QUALITY RENDER', { quality: 2 }, 60],
    ['OLD IVORY (AGE 90)', preset('OLD IVORY'), 55],
    ['PREPARED FELT', preset('PREPARED FELT'), 60],
    ['MIDNIGHT UPRIGHT, VARIATION and TIME VARIATION', { ...preset('MIDNIGHT UPRIGHT'), vary: 100, timing: 20 }, 60],
  ];
  for (const [name, params, note] of cases) {
    it(`passes every check (${name})`, () => {
      const r = verifyInstrument(definition, { note, params });
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    }, 120_000);
  }

  // With the sustain pedal held the strings ring for their full T60 (half a minute in the bass), so
  // the checks that wait for silence do not apply; the rest do.
  it('passes the timing and stability checks with the sustain pedal down', () => {
    const params = { pedal: 100, res: 100, quality: 2 };
    for (const c of [checkDeterminism, checkBlockSizes, checkClockOrigin, checkStability]) {
      const r = c(definition, { note: 48, params });
      expect(r.ok, `${r.name}: ${r.detail}`).toBe(true);
    }
  }, 120_000);
});
