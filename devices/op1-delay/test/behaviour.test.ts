import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition, T1 } from '../src/device.ts';

const B = 512; const SR = 48000;

/** A deterministic test signal: a chirpy burst for the first blocks, then silence. */
function input(block: number): Float32Array {
  const x = new Float32Array(B * 2);
  if (block >= 6) return x;
  for (let i = 0; i < B; i++) {
    const n = block * B + i;
    const v = 0.5 * Math.sin(n * 0.031 + 0.00002 * n * n) * Math.exp(-n / 2000) + 0.2 * Math.sin(n * 0.11);
    x[i * 2] = v; x[i * 2 + 1] = v * 0.9;
  }
  return x;
}

function run(params: Record<string, number>, blocks = 120): Float32Array {
  const h = harness(definition);
  const out = new Float32Array(blocks * B * 2);
  for (let b = 0; b < blocks; b++) {
    const evs: DeviceEvent[] = b === 0 ? Object.entries(params).map(([id, value]) => ({ t: 0, kind: 'param' as const, id, value })) : [];
    out.set(h.render(evs, input(b)), b * B * 2);
  }
  return out;
}

const rmsDiff = (a: Float32Array, b: Float32Array): number => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2; return Math.sqrt(s / a.length); };
const rms = (a: Float32Array): number => { let s = 0; for (const v of a) s += v * v; return Math.sqrt(s / a.length); };

describe(`${definition.name} behaviour`, () => {
  it('MIX 0 passes the input bit-exact', () => {
    const h = harness(definition);
    for (let b = 0; b < 30; b++) {
      const x = input(b % 6);
      const y = h.render(b === 0 ? [{ t: 0, kind: 'param', id: 'level', value: 0 }] : [], x);
      for (let i = 0; i < x.length; i++) if (y[i] !== x[i]) throw new Error(`block ${b} sample ${i}: ${y[i]} vs ${x[i]}`);
    }
  });

  const alt: Record<string, number> = { range: 40, speed: 95, feedback: 95, level: 99 };
  for (const id of T1) {
    it(`${id} audibly changes the output`, () => {
      const base = run({});
      const moved = run({ [id]: alt[id]! });
      expect(rmsDiff(base, moved)).toBeGreaterThan(0.05 * rms(base));
    });
  }

  it('SPEED 99 audibly wobbles a held tone (echo spectrum smears)', () => {
    const tone = (speed: number): number[] => {
      const h = harness(definition);
      const evs: DeviceEvent[] = [{ t: 0, kind: 'param', id: 'speed', value: speed }, { t: 0, kind: 'param', id: 'feedback', value: 0 }, { t: 0, kind: 'param', id: 'level', value: 99 }];
      const ys: number[] = [];
      for (let b = 0; b < 80; b++) {
        const x = new Float32Array(B * 2);
        for (let i = 0; i < B; i++) { const v = 0.5 * Math.sin((2 * Math.PI * 1000 * (b * B + i)) / 48000); x[i * 2] = v; x[i * 2 + 1] = v; }
        const y = h.render(b === 0 ? evs : [], x);
        if (b >= 30) for (let i = 0; i < B; i++) ys.push(y[i * 2]!);
      }
      return ys;
    };
    const at1k = (ys: number[]): number => { let re = 0; let im = 0; ys.forEach((v, n) => { const a = (2 * Math.PI * 1000 * n) / 48000; re += v * Math.cos(a); im -= v * Math.sin(a); }); return Math.hypot(re, im); };
    // with the wobble the 1 kHz line loses at least 3 dB of its energy to sidebands
    expect(20 * Math.log10(at1k(tone(0)) / at1k(tone(99)))).toBeGreaterThan(3);
  });

  it('stays finite and bounded at max settings with sustained input', () => {
    const h = harness(definition);
    const x = Float32Array.from({ length: B * 2 }, (_, i) => Math.sin(i * 0.2) * 0.9);
    const evs: DeviceEvent[] = T1.map((id) => ({ t: 0, kind: 'param', id, value: 99 }));
    for (let b = 0; b < 200; b++) for (const v of h.render(b === 0 ? evs : [], x)) if (!Number.isFinite(v) || Math.abs(v) > 2) throw new Error(`sample ${v}`);
  });
});
