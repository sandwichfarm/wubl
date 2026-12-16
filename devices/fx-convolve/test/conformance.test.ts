import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition, WET_DELAY } from '../src/device.ts';
import { rt60 } from './rt60.ts';

const B = 512;
const SR = 48000;
const withDefaults = (set: Record<string, number>) => ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });

/** Render an impulse through the device (wet only) for `seconds`; returns the left channel. */
function impulse(set: Record<string, number>, seconds: number, h = harness(withDefaults({ mix: 100, ...set }))): Float64Array {
  const blocks = Math.ceil((seconds * SR) / B); const y = new Float64Array(blocks * B);
  for (let b = 0; b < blocks; b++) {
    const x = new Float32Array(B * 2); if (b === 0) x[0] = x[1] = 1;
    const o = h.render([], x); for (let i = 0; i < B; i++) y[b * B + i] = o[i * 2]!;
  }
  return y;
}


describe('fx-convolve', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-convolve ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('passes conformance at the longest decay', () => {
    const r = checkDevice(withDefaults({ decay: 6, mix: 100, width: 200, damp: 0 }));
    console.log(`fx-convolve (6 s) ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  for (const [room, decay, damp] of [[1, 0.5, 40], [1, 1.8, 40], [0, 1, 0], [2, 3, 80], [1, 6, 40]] as const) {
    it(`RT60 of ${decay} s (room ${room}, damping ${damp}) measures within 20%`, () => {
      const r = rt60(impulse({ room, decay, damp }, decay * 1.2 + 0.2));
      console.log(`fx-convolve room ${room} decay ${decay}s damp ${damp}: T20 ${r.t20.toFixed(3)}s T30 ${r.t30.toFixed(3)}s`);
      expect(Math.abs(r.t20 / decay - 1)).toBeLessThan(0.2);
      expect(Math.abs(r.t30 / decay - 1)).toBeLessThan(0.2);
    });
  }

  it('PREDELAY sets when the reverb starts (never before WET_DELAY frames)', () => {
    const first = (pre: number) => impulse({ predelay: pre }, 0.3).findIndex((v) => Math.abs(v) > 1e-9);
    expect(first(0)).toBeGreaterThanOrEqual(WET_DELAY); expect(first(0)).toBeLessThan(WET_DELAY + 4);
    expect(Math.abs(first(50) - 0.05 * SR)).toBeLessThan(2);
  });

  it('MIX 0 is the dry input bit for bit', () => {
    const h = harness(withDefaults({ mix: 0, decay: 4 }));
    for (let b = 0; b < 20; b++) { const x = new Float32Array(B * 2); for (let i = 0; i < B * 2; i++) x[i] = Math.sin(i * 0.01 + b) * 0.5; expect(Array.from(h.render([], x))).toEqual(Array.from(x)); }
  });

  it('a DECAY change rebuilds the response and crossfades without a click', () => {
    const h = harness(withDefaults({ mix: 100, decay: 0.5 }));
    let prev = 0, worst = 0;
    const tone = (b: number) => { const x = new Float32Array(B * 2); for (let i = 0; i < B; i++) x[i * 2] = x[i * 2 + 1] = Math.sin((2 * Math.PI * 220 * (b * B + i)) / SR) * 0.5; return x; };
    for (let b = 0; b < 300; b++) {
      const y = h.render(b === 40 ? [{ t: h.t, kind: 'param', id: 'decay', value: 4 }] : [], b < 200 ? tone(b) : new Float32Array(B * 2));
      for (let i = 0; i < B; i++) { if (b > 2) worst = Math.max(worst, Math.abs(y[i * 2]! - prev)); prev = y[i * 2]!; }
    }
    expect(worst).toBeLessThan(0.1);
    // After the swap the tail is the long one: well after the tone stops there is still sound.
    const tail = h.render(); let e = 0; for (const v of tail) e += v * v;
    expect(e).toBeGreaterThan(1e-6); // a 0.5 s response would be ~120 dB down by now
  });
});
