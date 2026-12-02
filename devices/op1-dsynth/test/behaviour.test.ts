import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import type { DeviceDefinition } from '@wubl/device';
import { definition, T1, SHIFT } from '../src/device.ts';

/** Hold one note for `blocks` blocks with `id` set to `value` from the first sample. */
function hold(def: DeviceDefinition, id: string, value: number, blocks = 40, note = 57): Float32Array {
  const h = harness(def);
  const out = new Float32Array(blocks * 1024);
  for (let b = 0; b < blocks; b++) {
    const pcm = h.render(b === 0 ? [{ t: 0, kind: 'param', id, value }, { t: 0, kind: 'on', note, vel: 0.9 }] : []);
    out.set(pcm, b * 1024);
  }
  return out;
}
const energy = (x: Float32Array): number => { let e = 0; for (const v of x) e += v * v; return e / x.length; };
/** Difference energy relative to the two renders' energy (0 = identical, 1 = unrelated). */
function change(a: Float32Array, b: Float32Array): number {
  let d = 0; for (let i = 0; i < a.length; i++) { const x = a[i]! - b[i]!; d += x * x; }
  return d / a.length / (energy(a) + energy(b));
}

describe(`${definition.name} behaviour`, () => {
  for (const id of [...T1, ...SHIFT]) {
    it(`${id} audibly changes a held note`, () => {
      const spec = definition.params.find((p) => p.id === id)!;
      const at = (u: number): number => Math.round(spec.min + u * (spec.max - spec.min));
      const lo = hold(definition, id, at(0.05)); const hi = hold(definition, id, at(0.95));
      expect(energy(lo)).toBeGreaterThan(1e-4);
      expect(energy(hi)).toBeGreaterThan(1e-4);
      expect(change(lo, hi)).toBeGreaterThan(0.05);
    });
  }
});
