import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { withParams } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';

/** The render budget (§16): 1.5 ms per 512-frame block with 8 voices, for every model at PLAY and SKETCH. */
describe('bow: conformance', () => {
  MODELS.forEach((m, i) => {
    for (const quality of [1, 0]) {
      it(`passes (${m.title}, ${quality ? 'PLAY' : 'SKETCH'})`, () => {
        const r = checkDevice(withParams(definition, { model: i, quality }), { note: m.parts[0]!.family === 'bass' ? 36 : 55 });
        console.log(`bow ${m.label} ${quality ? 'PLAY' : 'SKETCH'} ${r.msPerBlock.toFixed(3)} ms/block`);
        expect(r.checks.filter((c) => !c.ok)).toEqual([]);
      }, 60_000);
    }
  });
  it('declares its pages over real params, labels of at most 8 characters, note fx of at most 3', () => {
    const ids = new Set(definition.params.map((p) => p.id));
    for (const pg of definition.pages) { expect(pg.params.length).toBeLessThanOrEqual(4); for (const id of pg.params) expect(ids.has(id)).toBe(true); }
    for (const p of definition.params) expect(p.name.length).toBeLessThanOrEqual(8);
    for (const f of definition.noteFx ?? []) expect(f.name.length).toBeLessThanOrEqual(3);
    expect(definition.pages[0]!.name).toBe('CHARACTER');
    expect(definition.pages.at(-2)!.name).toBe('RECORD');
    expect(definition.pages.at(-1)!.name).toBe('ADVANCED');
  });
});
