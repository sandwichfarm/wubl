import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const B = 512;
const SR = 48000;
const withDefaults = (set: Record<string, number>) => ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });
/** Wide stereo: unrelated content left and right, low and high. */
const stereo = (b: number) => {
  const x = new Float32Array(B * 2);
  for (let i = 0; i < B; i++) { const t = (b * B + i) / SR; x[i * 2] = 0.5 * Math.sin(2 * Math.PI * 60 * t) + 0.3 * Math.sin(2 * Math.PI * 3000 * t); x[i * 2 + 1] = 0.4 * Math.sin(2 * Math.PI * 85 * t + 1) - 0.3 * Math.sin(2 * Math.PI * 5100 * t); }
  return x;
};
/** Side energy / mid energy over `blocks` blocks, ignoring the first quarter. */
function sideRatio(set: Record<string, number>, gen: (b: number) => Float32Array, blocks = 40): number {
  const h = harness(withDefaults(set)); let s = 0, m = 0;
  for (let b = 0; b < blocks; b++) { const y = h.render([], gen(b)); if (b >= blocks / 4) for (let i = 0; i < B; i++) { const l = y[i * 2]!, r = y[i * 2 + 1]!; s += (l - r) ** 2; m += (l + r) ** 2; } }
  return s / m;
}

describe('fx-imager', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-imager ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('passes conformance at its extremes', () => {
    const r = checkDevice(withDefaults({ width: 200, mono: 500, bal: -100, out: 6 })); expect(r.checks.filter((c) => !c.ok).map((c) => JSON.stringify(c))).toEqual([]);
  });

  it('WIDTH 0 is exact mono: L === R for every sample', () => {
    const h = harness(withDefaults({ width: 0, mono: 150, bal: 0, out: -3 }));
    for (let b = 0; b < 20; b++) { const y = h.render([], stereo(b)); for (let i = 0; i < B; i++) expect(y[i * 2]).toBe(y[i * 2 + 1]); }
  });

  it('WIDTH 100 with MONO BELOW off is bit-exact passthrough', () => {
    const h = harness(definition);
    for (let b = 0; b < 8; b++) { const x = stereo(b); expect(Array.from(h.render([], x))).toEqual(Array.from(x)); }
  });

  it('MIX 0 is the dry input bit for bit', () => {
    const h = harness(withDefaults({ width: 180, mono: 300, bal: 50, out: 6, mix: 0 }));
    for (let b = 0; b < 8; b++) { const x = stereo(b); expect(Array.from(h.render([], x))).toEqual(Array.from(x)); }
  });

  it('WIDTH 200 doubles the side, WIDTH 50 halves it', () => {
    const base = sideRatio({}, stereo);
    expect(sideRatio({ width: 200 }, stereo) / base).toBeCloseTo(4, 1);
    expect(sideRatio({ width: 50 }, stereo) / base).toBeCloseTo(0.25, 1);
  });

  it('MONO BELOW makes the lows mono and leaves the highs wide', () => {
    const lowOnly = (b: number) => { const x = stereo(b); for (let i = 0; i < B; i++) { const t = (b * B + i) / SR; x[i * 2] = 0.5 * Math.sin(2 * Math.PI * 50 * t); x[i * 2 + 1] = 0.2 * x[i * 2]!; } return x; };
    const highOnly = (b: number) => { const x = stereo(b); for (let i = 0; i < B; i++) { const t = (b * B + i) / SR; x[i * 2] = 0.5 * Math.sin(2 * Math.PI * 4000 * t); x[i * 2 + 1] = 0.5 * Math.sin(2 * Math.PI * 4000 * t + 2); } return x; };
    expect(sideRatio({ mono: 250 }, lowOnly, 80)).toBeLessThan(0.01);
    expect(sideRatio({ mono: 250 }, highOnly) / sideRatio({}, highOnly)).toBeGreaterThan(0.95);
  });

  it('a width sweep has no clicks', () => {
    const h = harness(definition); let worst = 0; let prev = 0;
    for (let b = 0; b < 30; b++) {
      const ev = b % 3 === 0 ? [{ t: h.t, kind: 'param' as const, id: 'width', value: b % 2 ? 0 : 200 }] : [];
      const x = new Float32Array(B * 2); for (let i = 0; i < B; i++) { const t = (b * B + i) / SR; x[i * 2] = 0.5 * Math.sin(2 * Math.PI * 200 * t); x[i * 2 + 1] = 0.5 * Math.sin(2 * Math.PI * 200 * t + 1.5); }
      const y = h.render(ev, x);
      for (let i = 0; i < B; i++) { const d = Math.abs(y[i * 2]! - prev); prev = y[i * 2]!; if (b > 0 || i > 0) worst = Math.max(worst, d); }
    }
    expect(worst).toBeLessThan(0.05); // a 200 Hz sine at 0.5 moves at most ~0.013 per sample; a step would be ~0.5
  });
});
