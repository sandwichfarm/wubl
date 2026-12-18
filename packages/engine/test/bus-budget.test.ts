import { describe, expect, it } from 'vitest';
import { MixGraph, mixPlan, emptyProject, newTrack, normalizeProject, projectGains, MASTER_CHAIN, withChainEffects, withSend } from '../src/index.ts';

/**
 * Issue #26 budget: the shell-side bus work per 512-frame block (two return sums from eight tracks, then the
 * master sum) must stay a small fraction of a block (10.7 ms at 48 kHz). The bus effects themselves are ordinary
 * effect modules, held to their own render budget by their conformance tests. Timed project: runs alone.
 */
describe('bus sums budget', () => {
  it('sums 64 tracks through 4 groups into 8 returns and the master well inside a block', () => {
    // 60 tracks in 4 groups of 15, every track sending to all 8 returns, a live master chain.
    const base = emptyProject();
    const groups = Array.from({ length: 4 }, (_, k) => newTrack(k, { group: true, name: `G${k}` }));
    const tracks = Array.from({ length: 60 }, (_, i) => {
      let t = { ...newTrack(i), instrument: { id: `i${i}`, kind: 'poly', params: {} }, output: groups[i % 4]!.id };
      for (let r = 0; r < 8; r++) t = withSend(t, r, { db: -12, pre: r % 2 === 0 });
      return t;
    });
    const all = [...groups, ...tracks];
    let p = normalizeProject({ ...base, tracks: all, returns: Array.from({ length: 8 }, (_, r) => ({ ...base.returns![0]!, id: `r${r}`, name: 'ABCDEFGH'[r]! })), arrangement: { lanes: all.map(() => []), loop: { startTick: 0, endTick: 3840, on: false }, markers: [] } });
    p = withChainEffects(p, MASTER_CHAIN, [{ id: 'm', kind: 'fx-tape', params: {} }]);
    const plan = mixPlan(p);
    const gains = projectGains(p);
    let masters = 0;
    const g: MixGraph = new MixGraph({ start: (c, t0, pcm) => { if (c === MASTER_CHAIN) masters++; g.done(c, t0, pcm); } });
    const pcm = Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i / 7) * 0.5);
    const sources = tracks.map((_, i) => i + 4);
    const run = (n: number) => {
      for (let b = 0; b < n; b++) {
        const t0 = b * 512;
        g.open(t0, 512, sources, plan, gains);
        for (const i of sources) g.done(i, t0, pcm);
      }
    };
    run(100); // warm up
    const n = 1000;
    const t = performance.now();
    run(n);
    const perBlock = (performance.now() - t) / n;
    console.log(`bus sums (60 tracks, 4 groups, 8 returns, master): ${(perBlock * 1000).toFixed(1)} µs per block`);
    expect(masters).toBe(n + 100);
    // A block is 10.7 ms at 48 kHz: the shell's sums must stay a small fraction of it.
    expect(perBlock).toBeLessThan(2);
  });
});
