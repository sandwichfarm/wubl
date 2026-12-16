import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';
import { withDefaults } from './util.ts';

const BASS = 33; // A1: the budget chord runs from here up two octaves.
const GUITAR = 40; // E2

describe('gut: conformance and budget', () => {
  // The budget chord is eight notes at once: a four-string bass plays four and reports the rest (played
  // as written on extra strings), a guitar six plus two; STRINGS FREE gives every note its own string.
  const cases: [string, Record<string, number>, number][] = [
    ['old upright (default)', {}, BASS],
    ['studio finger, two pickups', { model: MODELS.findIndex((m) => m.title === 'STUDIO FINGER') }, BASS],
    ['steel folk, strummed', { model: MODELS.findIndex((m) => m.title === 'STEEL FOLK'), strum: 40 }, GUITAR],
    ['cedar nylon, unconstrained, render quality', { model: MODELS.findIndex((m) => m.title === 'CEDAR NYLON'), strings: 1, quality: 2 }, GUITAR],
    ['fretless, unconstrained, sketch', { model: MODELS.findIndex((m) => m.title === 'FRETLESS OAK'), strings: 1, quality: 0 }, BASS],
  ];
  for (const [name, set, note] of cases) {
    it(`passes (${name})`, () => {
      const r = checkDevice(withDefaults(set), { note });
      console.log(`gut ${name} ${r.msPerBlock.toFixed(3)} ms/block`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    });
  }
  it('declares its pages over real params, with short labels', () => {
    const ids = new Set(definition.params.map((p) => p.id));
    for (const pg of definition.pages) { expect(pg.params.length).toBeLessThanOrEqual(4); for (const id of pg.params) expect(ids.has(id)).toBe(true); }
    for (const p of definition.params) { expect(p.name).toBe(p.name.toUpperCase()); expect(p.name.length).toBeLessThanOrEqual(8); }
    for (const f of definition.noteFx ?? []) expect(f.name.length).toBeLessThanOrEqual(3);
    expect(definition.pages[0]!.params).toEqual(['warmth', 'touch', 'life', 'body']);
    expect(definition.pages.find((p) => p.name === 'RECORD')!.params).toEqual(['distance', 'position', 'width', 'air']);
    expect(definition.pages.find((p) => p.name === 'ADVANCED')!.params).toEqual(['model', 'identity', 'age', 'quality']);
  });
});
