import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

describe('dust', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`dust ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('crackles while held, quiet when released', () => {
    const h = harness(definition);
    let held = 0; let after = 0; let peak = 0;
    for (let b = 0; b < 400; b++) {
      const ev = b === 0 ? [{ t: 0, kind: 'on' as const, note: 60, vel: 1 }] : b === 200 ? [{ t: h.t, kind: 'off' as const, note: 60 }] : [];
      const y = h.render(ev);
      for (let i = 0; i < y.length; i++) { const a = Math.abs(y[i]!); if (b > 20 && b < 200) { held += a * a; peak = Math.max(peak, a); } if (b > 300) after += a * a; }
    }
    expect(held).toBeGreaterThan(0);
    expect(peak).toBeLessThan(1);
    expect(after).toBe(0);
  });
});
