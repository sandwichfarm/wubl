import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition, LATENCY } from '../src/device.ts';

const B = 512;
const SR = 48000;
const withDefaults = (set: Record<string, number>) => ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });
const sine = (b: number, hz: number, amp: number) => { const x = new Float32Array(B * 2); for (let i = 0; i < B; i++) { const v = Math.sin((2 * Math.PI * hz * (b * B + i)) / SR) * amp; x[i * 2] = v; x[i * 2 + 1] = v * 0.7; } return x; };

describe('fx-saturate', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-saturate ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.msPerBlock).toBeLessThan(1.5);
  });

  it('passes conformance flat out', () => {
    const r = checkDevice(withDefaults({ type: 2, drive: 12, tone: 100, out: 12 }));
    console.log(`fx-saturate flat out ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.msPerBlock).toBeLessThan(1.5);
  });

  it('declares its latency in hello', () => {
    expect((harness(definition).out[0] as { latency?: number }).latency).toBe(LATENCY);
    expect(LATENCY).toBeGreaterThan(0);
  });

  it('MIX = 0 passes the input through unchanged, delayed by exactly LATENCY, bit for bit', () => {
    const h = harness(withDefaults({ type: 2, drive: 12, tone: 100, out: 12, mix: 0 }));
    const x = new Float32Array(8 * B * 2); const y = new Float32Array(8 * B * 2);
    for (let b = 0; b < 8; b++) { const v = sine(b, 220, 0.5); x.set(v, b * B * 2); y.set(h.render([], v), b * B * 2); }
    const want = new Float32Array(x.length); want.set(x.subarray(0, x.length - LATENCY * 2), LATENCY * 2);
    expect(y).toEqual(want);
  });
});
