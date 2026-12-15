import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition, LATENCY, meters } from '../src/device.ts';
import { truePeak, hot } from './signals.ts';

const B = 512;
const SR = 48000;
const withDefaults = (set: Record<string, number>) => ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });



function run(set: Record<string, number>, input: Float32Array): Float32Array {
  const h = harness(withDefaults(set));
  const frames = input.length / 2; const out = new Float32Array(input.length);
  for (let b = 0; b * B < frames; b++) out.set(h.render([], input.subarray(b * B * 2, (b + 1) * B * 2)), b * B * 2);
  return out;
}
const chan = (x: Float32Array, c: number) => Float64Array.from({ length: x.length / 2 }, (_, i) => x[i * 2 + c]!);

describe('fx-limit', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-limit ${r.msPerBlock.toFixed(3)} ms/block, latency ${LATENCY}`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('passes conformance driven hard', () => {
    expect(checkDevice(withDefaults({ input: 24, ceiling: -6, release: 5 })).checks.filter((c) => !c.ok)).toEqual([]);
  });

  for (const ceiling of [-1, -0.1, -6]) {
    it(`keeps the true peak under ${ceiling} dBTP`, () => {
      const y = run({ ceiling, release: 60 }, hot(48128));
      const tp = Math.max(truePeak(chan(y, 0)), truePeak(chan(y, 1)));
      const db = 20 * Math.log10(tp);
      console.log(`fx-limit ceiling ${ceiling} dBTP: max true peak ${db.toFixed(3)} dBTP`);
      expect(db).toBeLessThanOrEqual(ceiling + 0.1);
      expect(db).toBeGreaterThan(ceiling - 1.5); // it limits, it does not just turn down
    });
  }

  it('MIX 0 is the input delayed by exactly LATENCY frames, bit for bit', () => {
    const x = hot(8192); const y = run({ mix: 0 }, x);
    for (let n = 0; n < 8192 * 2; n++) expect(y[n]).toBe(n < LATENCY * 2 ? 0 : x[n - LATENCY * 2]);
  });

  it('declares its latency in hello', () => {
    expect(LATENCY).toBe(112);
    expect(harness(definition).core.hello.latency).toBe(112);
  });

  it('quiet input passes unchanged, delayed by LATENCY', () => {
    const x = new Float32Array(4096 * 2); for (let i = 0; i < 4096; i++) x[i * 2] = x[i * 2 + 1] = Math.sin(i * 0.05) * 0.25;
    const y = run({}, x);
    for (let i = LATENCY; i < 4096; i++) expect(y[i * 2]).toBe(x[(i - LATENCY) * 2]);
  });

  it('reports gain reduction and loudness', () => {
    run({ input: 12 }, hot(512 * 376));
    expect(meters.gr).toBeLessThan(-3);
    expect(meters.shortTerm).toBeGreaterThan(-20);
    expect(meters.integrated).toBeGreaterThan(-20);
    expect(meters.integrated).toBeLessThan(0);
  });

  it('K-weighted loudness of a 1 kHz sine at −20 dBFS reads −20 LUFS', () => {
    const N = 512 * 376; const x = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) x[i * 2] = x[i * 2 + 1] = Math.sin((2 * Math.PI * 1000 * i) / SR) * 0.1;
    run({}, x);
    // BS.1770: a 0 dBFS 1 kHz sine in one channel is −3.01 LUFS; both channels at −20 dBFS sum to −20.0.
    expect(Math.abs(meters.shortTerm + 20)).toBeLessThan(0.2);
    expect(Math.abs(meters.integrated + 20)).toBeLessThan(0.2);
  });
});
