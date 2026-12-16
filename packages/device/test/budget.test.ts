import { describe, expect, it } from 'vitest';
import { checkDevice } from '../src/conformance.ts';
import type { DeviceDefinition } from '../src/core.ts';
import { withParams } from '../src/verify.ts';
import { FIXTURES } from './fixtures/instruments.ts';

/** A device that spends a fixed time per block: the budget check must still catch it. */
const busy = (ms: number): DeviceDefinition => ({
  name: 'busy', role: 'instrument', params: [], pages: [],
  create: () => ({
    render(out, off, frames) { const t = performance.now(); while (performance.now() - t < ms * (frames / 512)) { /* spin */ } for (let i = 0; i < frames; i++) { out[(off + i) * 2] = 0; } },
  }),
});

describe('render budget', () => {
  it('fails a device that is slow on every block', () => {
    const r = checkDevice(busy(2.5));
    const b = r.checks.find((c) => c.name.startsWith('render budget'))!;
    expect(b.ok).toBe(false);
    expect(r.msPerBlock).toBeGreaterThan(2);
  });
});

/**
 * The acoustic library is cheap enough for real instruments: every fixture built from it, with 8 voices
 * sounding, stays inside the default budget (1.5 ms per 512-frame block), at PLAY and at SKETCH.
 * `string` is the reference instrument (stiff waveguides, coupling, body, mechanics, a mic pair).
 */
describe('render budget: instruments built from the acoustic library', () => {
  for (const def of FIXTURES) {
    for (const quality of [1, 0]) {
      it(`${def.name} at ${quality ? 'PLAY' : 'SKETCH'} is within the default budget`, () => {
        const r = checkDevice(withParams(def, { quality }));
        const b = r.checks.find((c) => c.name.startsWith('render budget'))!;
        console.log(`${def.name} ${quality ? 'PLAY' : 'SKETCH'} ${r.msPerBlock.toFixed(3)} ms/block`);
        expect(b.ok).toBe(true);
      });
    }
  }
});
