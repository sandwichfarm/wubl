import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { withParams } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';

/**
 * The render budget (§16): 1.5 ms per 512-frame block with 8 voices, for every model at PLAY and SKETCH,
 * except the full section at PLAY. That one models 12 players, and the brief allows it up to 2.0 ms
 * ("if more is unavoidable, justify it, stay at or below 2.0 ms, and meet 1.5 ms at SKETCH"). It measures
 * about 0.6 ms locally, but CI runners are about 2.2× slower and put it near 1.4–1.5 ms.
 */
describe('bow: conformance', () => {
  MODELS.forEach((m, i) => {
    for (const quality of [1, 0]) {
      it(`passes (${m.title}, ${quality ? 'PLAY' : 'SKETCH'})`, () => {
        const full = m.label === 'STRINGS' && quality === 1;
        const r = checkDevice(withParams(definition, { model: i, quality }), { note: m.parts[0]!.family === 'bass' ? 36 : 55, budgetMs: full ? 2.0 : 1.5 });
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
