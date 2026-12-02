import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition, T1 } from '../src/device.ts';

const B = 512;
/** Phase-continuous test signal: decaying noise hits every 6000 samples over a two-saw chord and a 3 kHz partial. */
function input(b: number): Float32Array {
  const x = new Float32Array(B * 2);
  for (let i = 0; i < B; i++) {
    const n = b * B + i;
    let s = (n * 2654435761) >>> 0; s ^= s >>> 13; s = Math.imul(s, 1274126177) >>> 0;
    const hit = Math.exp(-(n % 6000) / 500);
    const noise = (s / 4294967296) * 2 - 1;
    const saw = (((n * 110) / 48000) % 1) * 2 - 1 + ((((n * 164.8) / 48000) % 1) * 2 - 1);
    const hf = Math.sin((2 * Math.PI * 3000 * n) / 48000);
    x[i * 2] = 0.35 * hit * noise + 0.2 * saw * (0.3 + hit) + 0.1 * hf;
    x[i * 2 + 1] = x[i * 2]! * 0.9;
  }
  return x;
}
function run(set: Record<string, number>, blocks = 30): { out: Float32Array; inp: Float32Array } {
  const h = harness(definition);
  const out = new Float32Array(blocks * B * 2); const inp = new Float32Array(blocks * B * 2);
  for (let b = 0; b < blocks; b++) {
    const ev: DeviceEvent[] = b === 0 ? Object.entries(set).map(([id, value]) => ({ t: 0, kind: 'param' as const, id, value })) : [];
    const x = input(b);
    out.set(h.render(ev, x), b * B * 2); inp.set(x, b * B * 2);
  }
  return { out, inp };
}
/** Mean |a-b| over the later blocks, relative to the mean |a|+|b|. */
function rel(a: Float32Array, b: Float32Array, from = 8 * B * 2): number {
  let d = 0; let m = 0;
  for (let i = from; i < a.length; i++) { d += Math.abs(a[i]! - b[i]!); m += Math.abs(a[i]!) + Math.abs(b[i]!); }
  return m > 0 ? (2 * d) / m : 0;
}
const spec = (id: string) => definition.params.find((p) => p.id === id)!;

describe(definition.name, () => {
  it('MIX 0 passes the input bit-exact', () => {
    const extremes = Object.fromEntries(T1.map((id) => [id, spec(id).max]));
    const { out, inp } = run({ ...extremes, mix: 0 });
    let bad = -1;
    for (let i = 0; i < out.length; i++) if (out[i] !== inp[i]) { bad = i; break; }
    expect(bad).toBe(-1);
  });
  for (const id of T1) {
    it(`${id} audibly changes the sound`, () => {
      const p = spec(id);
      const r = rel(run({ [id]: p.min }).out, run({ [id]: p.max }).out);
      console.log(`${definition.name} ${id}: ${(r * 100).toFixed(1)}% difference`);
      expect(r).toBeGreaterThan(0.1);
    });
  }
  it('every MODEL runs finite, bounded and distinct from model 1', () => {
    const base = run({ model: 1, mix: 99 }).out;
    for (let m = 2; m <= 9; m++) {
      const { out } = run({ model: m, mix: 99 });
      for (const v of out) if (!Number.isFinite(v) || Math.abs(v) > 1.01) throw new Error(`model ${m}: sample ${v}`);
      expect(rel(base, out), `model ${m}`).toBeGreaterThan(0.02);
    }
  });
  it('silent input stays silent for every MODEL but the dithered one (5)', () => {
    for (const m of [1, 2, 3, 4, 6, 7, 8, 9]) {
      const h = harness(definition);
      let peak = 0;
      for (let b = 0; b < 20; b++) for (const v of h.render(b === 0 ? [{ t: 0, kind: 'param', id: 'model', value: m }] : [], new Float32Array(B * 2))) peak = Math.max(peak, Math.abs(v));
      expect(peak, `model ${m}`).toBeLessThan(1e-6);
    }
  });
});
