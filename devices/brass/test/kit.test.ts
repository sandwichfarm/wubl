import { describe, expect, it } from 'vitest';
import { verifyInstrument } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';

const model = (name: string): number => MODELS.findIndex((m) => m.name === name);

describe('brass: instrument kit', () => {
  for (const [name, note] of [['DISTANT HORN', 62], ['NIGHT TRUMPET', 67], ['LOW WARMTH', 48], ['TUBA FLOOR', 38], ['FOUR HORNS', 60]] as const) {
    it(`verifies (${name})`, { timeout: 60_000 }, () => {
      const r = verifyInstrument(definition, { note, params: { model: model(name) }, carriesState: true, spacing: 3.5 });
      for (const c of r.checks.filter((c) => !c.ok)) console.log(name, c.name, c.detail);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    });
  }
});
