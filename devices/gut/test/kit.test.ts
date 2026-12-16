import { describe, expect, it } from 'vitest';
import { verifyInstrument } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';

const idx = (title: string): number => MODELS.findIndex((m) => m.title === title);

/**
 * The 0a verification kit (§17.1) on a bass and a guitar. GUT's fingering is performer state that
 * carries forward inside a phrase (the hand stays where the last note left it, the plucking fingers
 * alternate), so removing a note can move the notes after it to another string: `carriesState`. Across a
 * pause the hand returns to rest, which the spaced trial checks at 1e-6.
 */
describe('gut: verification kit', () => {
  for (const [name, params, note] of [['old upright', {}, 40], ['studio finger', { model: idx('STUDIO FINGER') }, 40], ['steel folk', { model: idx('STEEL FOLK') }, 52]] as const) {
    it(`passes every check (${name})`, () => {
      const r = verifyInstrument(definition, { note, params, carriesState: true });
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    }, 120_000);
  }
});
