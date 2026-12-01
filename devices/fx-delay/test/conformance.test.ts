import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const B = 512;
const zero = () => new Float32Array(B * 2);
const sine = (f: number, b: number) => Float32Array.from({ length: B * 2 }, (_, i) => Math.sin((2 * Math.PI * f * (b * B + (i >> 1))) / 48000) * 0.5);

/** Feed one impulse and collect `blocks` of output, as [L[], R[]]. */
function impulse(set: Record<string, number>, blocks: number, ch: 'L' | 'R' | 'both' = 'both') {
  const h = harness(definition);
  h.core.handle({ type: 'state.set', state: { params: set } });
  const L: number[] = []; const R: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const x = zero();
    if (b === 0) { if (ch !== 'R') x[0] = 1; if (ch !== 'L') x[1] = 1; }
    const pcm = h.render([], x);
    for (let i = 0; i < B; i++) { L.push(pcm[i * 2]!); R.push(pcm[i * 2 + 1]!); }
  }
  return { L, R };
}
const peakAt = (a: number[], from: number, to: number) => { let k = from; for (let i = from; i < to; i++) if (Math.abs(a[i]!) > Math.abs(a[k]!)) k = i; return k; };

describe('fx-delay', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-delay ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('hello hygiene', () => {
    const paged = new Set(definition.pages.flatMap((p) => p.params));
    for (const p of definition.params) { expect(p.name.length).toBeLessThanOrEqual(8); expect(p.name).toBe(p.name.toUpperCase()); expect(paged.has(p.id)).toBe(true); }
  });

  it('MIX = 0 is bit-exact dry', () => {
    const h = harness(definition);
    h.core.handle({ type: 'state.set', state: { params: { mix: 0, fdbk: 90 } } });
    for (let b = 0; b < 30; b++) { const x = sine(440, b); expect(h.render([], x)).toEqual(x); }
  });

  it('first echo lands on the exact sample (1/8 at 120 bpm = 12000 frames)', () => {
    const { L, R } = impulse({ time: 1, ping: 0, mix: 100, fdbk: 0 }, 30);
    expect(L[0]).toBe(0);
    for (let i = 1; i < 12000; i++) expect(L[i]).toBe(0);
    expect(L[12000]).toBeGreaterThan(0.5);
    expect(R[12000]).toBeGreaterThan(0.5);
  });

  it('ping-pong alternates sides', () => {
    const { L, R } = impulse({ time: 0, ping: 1, mix: 100, fdbk: 60, tone: 18000 }, 40, 'L'); // 1/16 = 6000
    expect(Math.abs(L[6000]!)).toBeGreaterThan(0.3);
    expect(Math.abs(R[6000]!)).toBeLessThan(1e-6);
    expect(Math.abs(R[12000]!)).toBeGreaterThan(0.1);
    expect(Math.abs(L[12000]!)).toBeLessThan(1e-6);
    expect(peakAt(L, 17000, 19000)).toBe(18000);
  });

  it('feedback repeats decay and the tone filter darkens them', () => {
    const { L } = impulse({ time: 0, ping: 0, mix: 100, fdbk: 50, tone: 2000 }, 40);
    const e = (c: number) => { let s = 0; for (let i = c - 50; i < c + 200; i++) s += Math.abs(L[i]!); return s; };
    expect(e(12000)).toBeLessThan(e(6000));
    expect(e(18000)).toBeLessThan(e(12000));
    expect(e(18000)).toBeGreaterThan(0);
  });

  it('changing TIME mid-signal does not click', () => {
    const h = harness(definition);
    h.core.handle({ type: 'state.set', state: { params: { mix: 100, fdbk: 40 } } });
    let prevL = 0; let maxJump = 0;
    for (let b = 0; b < 120; b++) {
      const ev = b === 60 ? [{ t: h.t + 100, kind: 'param' as const, id: 'time', value: 5 }] : [];
      const pcm = h.render(ev, sine(220, b));
      for (let i = 0; i < B; i++) { const v = pcm[i * 2]!; if (b > 40) maxJump = Math.max(maxJump, Math.abs(v - prevL)); prevL = v; }
    }
    // A 220 Hz sine at 0.5 moves ~0.0145 per sample at most (wet + feedback a little more); a click jumps far more.
    expect(maxJump).toBeLessThan(0.025);
  });
});
