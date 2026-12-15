import { describe, expect, it } from 'vitest';
import { BusRouter, routingGains } from '../src/index.ts';

/**
 * Issue #26 budget: the shell-side bus work per 512-frame block (two return sums from eight tracks, then the
 * master sum) must stay a small fraction of a block (10.7 ms at 48 kHz). The bus effects themselves are ordinary
 * effect modules, held to their own render budget by their conformance tests. Timed project: runs alone.
 */
describe('bus sums budget', () => {
  it('sums 8 tracks into 2 returns and the master well inside a block', () => {
    const strip = { volume: -6, pan: 0.2, mute: false, solo: false };
    const tracks = Array.from({ length: 8 }, () => ({ ...strip, sends: [{ db: -9 }, { db: -12, pre: true }] }));
    const gains = routingGains(tracks, [strip, strip]);
    let masters = 0;
    const r: BusRouter = new BusRouter({ ret: (k, t0, pcm) => r.ret(k, t0, pcm), master: () => { masters++; } });
    const pcm = Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i / 7) * 0.5);
    const live = { returns: [true, true], master: true };
    const run = (n: number) => {
      for (let b = 0; b < n; b++) {
        const t0 = b * 512;
        r.open(t0, 512, [0, 1, 2, 3, 4, 5, 6, 7], gains, live);
        for (let i = 0; i < 8; i++) r.track(i, t0, pcm);
      }
    };
    run(200); // warm up
    const n = 2000;
    const t = performance.now();
    run(n);
    const perBlock = (performance.now() - t) / n;
    console.log(`bus sums: ${(perBlock * 1000).toFixed(1)} µs per block`);
    expect(masters).toBe(n + 200);
    expect(perBlock).toBeLessThan(0.5);
  });
});
