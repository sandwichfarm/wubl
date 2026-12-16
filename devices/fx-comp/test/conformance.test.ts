import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const B = 512;
const SR = 48000;
const withDefaults = (set: Record<string, number>) => ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });
const sine = (b: number, hz: number, amp: number) => { const x = new Float32Array(B * 2); for (let i = 0; i < B; i++) { const v = Math.sin((2 * Math.PI * hz * (b * B + i)) / SR) * amp; x[i * 2] = v; x[i * 2 + 1] = v * 0.7; } return x; };

describe('fx-comp', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-comp ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.msPerBlock).toBeLessThan(1.5);
  });

  it('passes conformance flat out', () => {
    const r = checkDevice(withDefaults({ thresh: -60, ratio: 20, attack: 0.1, release: 10, makeup: 24, auto: 1, mode: 1, low: -24 }));
    console.log(`fx-comp flat out ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.msPerBlock).toBeLessThan(1.5);
  });

  it('MIX = 0 passes the input through unchanged, bit for bit', () => {
    const h = harness(withDefaults({ ...{ thresh: -60, ratio: 20, attack: 0.1, release: 10, makeup: 24, auto: 1, mode: 1, low: -24 }, mix: 0 }));
    for (let b = 0; b < 8; b++) { const x = sine(b, 220, 0.5); expect(h.render([], x)).toEqual(x); }
  });
});
