import { describe, expect, it } from 'vitest';
import { verifyInstrument } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { model } from './util.ts';

/**
 * The 0a verification kit (§17.1) on each family. A woodwind's breath is performer state that carries
 * forward on purpose (the reserve a phrase has used, the effort it has cost, a breath taken in a rest),
 * so removing a note can change the notes after it: `carriesState`. After a full breath and a rest the
 * player is rested again, which the spaced trial checks at 1e-6 (spaced well past the 2 s recovery).
 */
describe('breath: verification kit', () => {
  const cases = [['clarinet', {}, 60], ['concert flute', { model: model('CONCERT FLUTE') }, 72], ['oboe', { model: model('OBOE') }, 67], ['bass clarinet', { model: model('BASS CLARINET') }, 50]] as const;
  for (const [name, params, note] of cases) {
    it(`passes every check (${name})`, () => {
      const r = verifyInstrument(definition, { note, params, carriesState: true, spacing: 3.5 });
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    }, 180_000);
  }
});
