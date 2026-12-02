import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const B = 512;
const withDefaults = (set: Record<string, number>) => ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });
const sine = (b: number, hz = 220, amp = 0.5) => { const x = new Float32Array(B * 2); for (let i = 0; i < B; i++) { const v = Math.sin((2 * Math.PI * hz * (b * B + i)) / 48000) * amp; x[i * 2] = v; x[i * 2 + 1] = v; } return x; };

describe('fx-tape', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-tape ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('passes conformance fully dirty', () => {
    const r = checkDevice(withDefaults({ wow: 100, flutter: 100, sat: 100, age: 100, hiss: 100, crush: 100 }));
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('MIX = 0 passes the input through unchanged', () => {
    const h = harness(withDefaults({ mix: 0, wow: 100, hiss: 100, crush: 100 }));
    for (let b = 0; b < 8; b++) { const x = sine(b); expect(Array.from(h.render([], x))).toEqual(Array.from(x)); }
  });

  it('wow bends the pitch: the wet signal drifts against a straight copy', () => {
    const h = harness(withDefaults({ wow: 100, flutter: 0, sat: 0, age: 0 }));
    let maxDiff = 0;
    for (let b = 0; b < 200; b++) { const x = sine(b, 440); const y = h.render([], x); if (b > 100) for (let i = 0; i < B * 2; i++) maxDiff = Math.max(maxDiff, Math.abs(y[i]! - x[i]!)); }
    expect(maxDiff).toBeGreaterThan(0.05);
  });

  it('AGE darkens: a bright tone comes out quieter', () => {
    const level = (age: number) => { const h = harness(withDefaults({ wow: 0, flutter: 0, sat: 0, age })); let s = 0; for (let b = 0; b < 40; b++) { const y = h.render([], sine(b, 9000)); if (b > 20) for (let i = 0; i < B * 2; i++) s += y[i]! * y[i]!; } return s; };
    expect(level(100)).toBeLessThan(level(0) * 0.1);
  });
});
