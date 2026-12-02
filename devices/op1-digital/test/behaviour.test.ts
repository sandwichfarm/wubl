import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import { definition, T1 } from '../src/device.ts';

/** Hold a note, change one param mid-note, and return the blocks after the change. */
function hold(id: string, value: number): Float32Array {
  const h = harness(definition);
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
  shape: [0, 80],
  octave: [10, 70],
  detune: [0, 90],
  digital: [0, 90],
};

describe(`${definition.name} behaviour`, () => {
  for (const id of T1) {
    it(`${id} audibly changes a held note`, () => {
      const [a, b] = PAIRS[id];
      const r = diff(hold(id, a), hold(id, b));
      expect(r).toBeGreaterThan(0.05);
    });
  }
});
