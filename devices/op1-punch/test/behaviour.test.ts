import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

const B = 512;
/** A drum-ish test signal: decaying noise bursts every 4096 samples, plus a saw. */
function input(b: number): Float32Array {
  const x = new Float32Array(B * 2);
  let s = 12345 + b;
  for (let i = 0; i < B; i++) {
    const n = b * B + i;
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const burst = Math.exp(-(n % 4096) / 300) * ((s / 0x7fffffff) * 2 - 1);
    const saw = ((n * 220) / 48000) % 1 * 2 - 1;
    x[i * 2] = x[i * 2 + 1] = 0.5 * burst + 0.3 * saw;
  }
  return x;
}
function run(set: Record<string, number>, blocks = 16): { out: Float32Array; inp: Float32Array } {
  const h = harness(definition);
  const out: number[] = []; const inp: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const ev: DeviceEvent[] = b === 0 ? Object.entries(set).map(([id, value]) => ({ t: 0, kind: 'param' as const, id, value })) : [];
    const x = input(b);
    out.push(...h.render(ev, x)); inp.push(...x);
  }
  return { out: Float32Array.from(out), inp: Float32Array.from(inp) };
}
const diff = (a: Float32Array, b: Float32Array): number => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i]! - b[i]!); return d / a.length; };

describe('punch', () => {
  it('MIX 0 passes the input bit-exact', () => {
    const { out, inp } = run({ mix: 0, power: 99 });
    expect(out).toEqual(inp);
  });
  for (const [id, lo, hi] of [['freq', 5, 95], ['punch', 0, 99], ['rounds', 1, 4], ['power', 0, 99]] as const) {
    it(`${id} changes the sound`, () => {
      expect(diff(run({ [id]: lo }).out, run({ [id]: hi }).out)).toBeGreaterThan(1e-3);
    });
  }
});
