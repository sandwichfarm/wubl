import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import { definition, T1 } from '../src/device.ts';

/** Hold a note, change one param mid-note, and return the blocks after the change. */
function hold(id: string, value: number, params: Record<string, number> = {}): Float32Array {
  const h = harness(definition);
  h.send({ type: 'state.set', state: { params } });
  h.render([{ t: 0, kind: 'on', note: 57, vel: 0.9 }]);
  h.render();
  const out: number[] = [];
  out.push(...h.render([{ t: h.t, kind: 'param', id, value }]));
  for (let b = 0; b < 3; b++) out.push(...h.render());
  return Float32Array.from(out);
}

/** Energy of the difference relative to the signal's own energy. */
function diff(a: Float32Array, b: Float32Array): number {
  let d = 0; let e = 0;
  for (let i = 0; i < a.length; i++) { d += (a[i]! - b[i]!) ** 2; e += a[i]! ** 2 + b[i]! ** 2; }
  return e > 0 ? d / e : 0;
}

const PAIRS: Record<(typeof T1)[number], [number, number]> = {
  wave: [3, 1],
  stereo: [0, 99],
  cutoff: [30, 80],
  res: [0, 95],
};

describe(`${definition.name} behaviour`, () => {
  it('spreads seeded white noise from one shared channel to independent channels', () => {
    const width = (stereo: number) => {
      const pcm = hold('wave', 0, { stereo });
      return diff(pcm.filter((_, i) => i % 2 === 0), pcm.filter((_, i) => i % 2 === 1));
    };
    expect(width(0)).toBe(0);
    expect(width(99)).toBeGreaterThan(0.5);
    expect(hold('wave', 0)).toEqual(hold('wave', 0));
  });

  it('adds an octave below the key in SAW+SUB, while SQUARE repeats at the key frequency', () => {
    // At 220 Hz one period is about 218 frames. Allow the filter to settle after changing the wave.
    const repeatError = (wave: number, periods: number) => {
      const pcm = hold('wave', wave, { stereo: 0 }).subarray(512);
      const offset = 2 * Math.round(periods * 48000 / 220);
      return diff(pcm.subarray(0, -offset), pcm.subarray(offset));
    };
    expect(repeatError(2, 1)).toBeLessThan(0.01);
    expect(repeatError(4, 1)).toBeGreaterThan(0.5);
    expect(repeatError(4, 2)).toBeLessThan(0.01);
  });

  for (const id of T1) {
    it(`${id} audibly changes a held note`, () => {
      const [a, b] = PAIRS[id];
      const r = diff(hold(id, a), hold(id, b));
      expect(r).toBeGreaterThan(0.05);
    });
  }
});
