import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const B = 512;
const sine = (f: number, b: number) => Float32Array.from({ length: B * 2 }, (_, i) => Math.sin((2 * Math.PI * f * (b * B + (i >> 1))) / 48000) * 0.5);
function rms(def = definition, set: Record<string, number>, f: number): number {
  const h = harness(def);
  h.core.handle({ type: 'state.set', state: { params: set } });
  let e = 0; let n = 0;
  for (let b = 0; b < 20; b++) { const pcm = h.render([], sine(f, b)); if (b >= 10) for (const v of pcm) { e += v * v; n++; } }
  return Math.sqrt(e / n);
}

describe('fx-filter', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-filter ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('hello hygiene: short uppercase names, every param on a page', () => {
    const paged = new Set(definition.pages.flatMap((p) => p.params));
    for (const p of definition.params) {
      expect(p.name.length).toBeLessThanOrEqual(8);
      expect(p.name).toBe(p.name.toUpperCase());
      expect(paged.has(p.id)).toBe(true);
    }
  });

  it('MIX = 0 is bit-exact dry', () => {
    const h = harness(definition);
    h.core.handle({ type: 'state.set', state: { params: { mix: 0, drive: 80, res: 90 } } });
    for (let b = 0; b < 6; b++) { const x = sine(3000, b); expect(h.render([], x)).toEqual(x); }
  });

  it('MIX = 0 reached by an automation event is bit-exact after settling', () => {
    const h = harness(definition);
    h.render([], sine(500, 0));
    h.render([{ t: h.t, kind: 'param', id: 'mix', value: 0 }], sine(500, 1));
    for (let b = 2; b < 10; b++) h.render([], sine(500, b));
    const x = sine(500, 10);
    expect(h.render([], x)).toEqual(x);
  });

  it('LP cuts highs, HP cuts lows, BP passes the centre', () => {
    const base = { cutoff: 1000, res: 0, drive: 0, mix: 100 };
    expect(rms(definition, { ...base, type: 0 }, 8000)).toBeLessThan(0.05);
    expect(rms(definition, { ...base, type: 0 }, 100)).toBeGreaterThan(0.3);
    expect(rms(definition, { ...base, type: 2 }, 100)).toBeLessThan(0.05);
    expect(rms(definition, { ...base, type: 2 }, 8000)).toBeGreaterThan(0.3);
    expect(rms(definition, { ...base, type: 1 }, 1000)).toBeGreaterThan(0.3);
  });
});
