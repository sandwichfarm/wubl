import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { bandCurve, definition } from '../src/device.ts';

const B = 512;
const SR = 48000;
const withDefaults = (set: Record<string, number>) => ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });
const sine = (b: number, hz: number, amp: number) => { const x = new Float32Array(B * 2); for (let i = 0; i < B; i++) { const v = Math.sin((2 * Math.PI * hz * (b * B + i)) / SR) * amp; x[i * 2] = v; x[i * 2 + 1] = v; } return x; };
const dB = (a: number) => 20 * Math.log10(a);
const amp = (d: number) => Math.pow(10, d / 20);

/** RMS of the output (dB) after `blocks` blocks of a steady sine, measured over the last quarter. */
function level(set: Record<string, number>, hz: number, inDb: number, blocks = 160): number {
  const h = harness(withDefaults(set));
  let s = 0; let n = 0;
  for (let b = 0; b < blocks; b++) {
    const y = h.render([], sine(b, hz, amp(inDb)));
    if (b >= (blocks * 3) / 4) for (let i = 0; i < B * 2; i++) { s += y[i]! * y[i]!; n++; }
  }
  return 10 * Math.log10(s / n) - dB(Math.SQRT1_2); // dB of the equivalent sine peak
}

const NEUTRAL = { depth: 100, up: 0, down: 0 };

describe('fx-squash', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-squash ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('passes conformance flat out', () => {
    const r = checkDevice(withDefaults({ depth: 100, time: 0, up: 100, down: 100, in: 24, low: 24, mid: 24, high: 24, out: 24 }));
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('DEPTH = 0 passes the input through unchanged', () => {
    const h = harness(withDefaults({ depth: 0, up: 100, down: 100, in: 24 }));
    for (let b = 0; b < 8; b++) { const x = sine(b, 220, 0.5); expect(Array.from(h.render([], x))).toEqual(Array.from(x)); }
  });

  it('with UP and DOWN at 0 the three bands sum back flat', () => {
    for (const hz of [40, 90, 300, 1000, 2500, 6000, 14000]) {
      expect(Math.abs(level(NEUTRAL, hz, -12, 60) + 12)).toBeLessThan(0.25);
    }
  });

  it('squashes: 34 dB of input range comes out as less than 8', () => {
    const set = { depth: 100, up: 100, down: 100 };
    const loud = level(set, 1000, -6); const quiet = level(set, 1000, -40);
    expect(loud - quiet).toBeLessThan(8);
    expect(loud - quiet).toBeGreaterThan(0);
  });

  it('UP alone lifts quiet sounds and leaves loud ones', () => {
    const set = { depth: 100, up: 100, down: 0 };
    expect(level(set, 1000, -50) + 50).toBeGreaterThan(8);
    expect(Math.abs(level(set, 1000, -6) + 6)).toBeLessThan(0.5);
  });

  it('DOWN alone narrows the range from the top', () => {
    const set = { depth: 100, up: 0, down: 100 };
    const loud = level(set, 1000, -6); const mid = level(set, 1000, -20);
    expect(loud - mid).toBeLessThan(3);
  });

  it('the noise floor is left alone', () => {
    const set = { depth: 100, up: 100, down: 0 };
    expect(Math.abs(level(set, 1000, -96) + 96)).toBeLessThan(0.5);
  });

  it('HIGH turns only the high band up', () => {
    const set = { ...NEUTRAL, high: 12 };
    expect(Math.abs(level(set, 9000, -24, 60) + 12)).toBeLessThan(0.5);
    expect(Math.abs(level(set, 400, -24, 60) + 24)).toBeLessThan(0.5);
  });

  it('never passes full scale, however hard it is driven', () => {
    const h = harness(withDefaults({ depth: 100, up: 100, down: 100, in: 24, out: 24, low: 24, mid: 24, high: 24 }));
    let peak = 0;
    for (let b = 0; b < 60; b++) { const y = h.render([], sine(b, 60, 0.9)); for (const v of y) peak = Math.max(peak, Math.abs(v)); }
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.8);
  });

  it('TIME slows the response', () => {
    // A loud burst then quiet: count how many blocks the quiet part takes to come up.
    const rise = (time: number) => {
      const h = harness(withDefaults({ depth: 100, up: 100, down: 100, time }));
      for (let b = 0; b < 40; b++) h.render([], sine(b, 1000, amp(-3)));
      // The first quiet block holds the cut itself (a hard step), so the baseline is the second.
      let firstLevel = 0;
      for (let b = 40; b < 400; b++) {
        const y = h.render([], sine(b, 1000, amp(-40)));
        let s = 0; for (const v of y) s += v * v;
        if (b === 41) firstLevel = s;
        if (b > 41 && s > firstLevel * 16) return b - 40;
      }
      return 999;
    };
    expect(rise(0)).toBeLessThan(rise(100));
  });

  it('the gain curve: down above the threshold, up below, capped', () => {
    const o = [0, 0];
    bandCurve(-10, -36, 1, 1, o); expect(o[0]).toBe(0); expect(o[1]!).toBeCloseTo(-26 * (1 - 1 / 30), 6);
    bandCurve(-50, -36, 1, 1, o); expect(o[0]!).toBeCloseTo(14 * 0.75, 6); expect(o[1]).toBe(0);
    bandCurve(-60, -20, 1, 1, o); expect(o[0]).toBe(30);
    bandCurve(-72, -36, 1, 1, o); expect(o[0]!).toBeCloseTo(36 * 0.75 * 0.5, 6); // halfway through the floor fade
    bandCurve(-100, -36, 1, 1, o); expect(o[0]).toBe(0);
  });
});
