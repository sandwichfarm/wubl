import { describe, expect, it } from 'vitest';
import type { DeviceEvent, Hello } from '@wubl/protocol';
import { overlaps, profileModule, quantile, slope, stats } from '../src/bench/profile.ts';
import type { Driver } from '../src/bench/driver.ts';

describe('profile statistics', () => {
  it('median, percentiles and a bootstrap interval that contains the median', () => {
    const s = stats([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]);
    expect(s.median).toBe(5.5);
    expect(s.p90).toBeGreaterThan(9);
    expect(s.ci95[0]).toBeLessThanOrEqual(s.median);
    expect(s.ci95[1]).toBeGreaterThanOrEqual(s.median);
    expect(s.ci95[1]).toBeLessThan(100); // one outlier does not drag the median's interval
    expect(quantile([0, 10], 0.25)).toBe(2.5);
  });
  it('a slope with an interval: clear growth excludes zero, noise does not', () => {
    const grow = slope([1, 2, 4, 8, 16].flatMap((n) => [[n, 0.1 + 0.02 * n], [n, 0.1 + 0.02 * n + 0.001]] as [number, number][]));
    expect(grow.b).toBeCloseTo(0.02, 3);
    expect(grow.ci95[0]).toBeGreaterThan(0);
    const flat = slope([[1, 0.3], [2, 0.1], [4, 0.25], [8, 0.12], [16, 0.2], [1, 0.15], [16, 0.28]]);
    expect(flat.ci95[0]).toBeLessThan(0);
    expect(flat.ci95[1]).toBeGreaterThan(0);
    expect(overlaps({ ci95: [1, 2] }, { ci95: [1.5, 3] })).toBe(true);
  });
});

/** A fake instrument whose reported render time depends on the voices held (`perVoice`) plus seeded jitter, and the first calls pay a warm-up. */
function fake(perVoice: number, jitter: number, cap = Infinity): () => Promise<Driver> {
  return async () => {
    let held = 0, calls = 0, seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
    const hello: Hello = { type: 'hello', protocol: '0.4', name: 'FAKE', role: 'instrument', params: [], encodings: ['f32'] } as unknown as Hello;
    return {
      hello,
      async reset() { held = 0; },
      async render(_t0: number, frames: number, events: readonly DeviceEvent[]) {
        for (const e of events) if (e.kind === 'on') held++; else if (e.kind === 'off') held = Math.max(0, held - 1);
        calls++;
        const warm = calls < 20 ? 3 : 0;
        const ms = ((0.2 + perVoice * Math.min(held, cap) + (rnd() - 0.5) * jitter + warm) * frames) / 512;
        return { pcm: new Float32Array(frames * 2), ms };
      },
      close() {},
    };
  };
}

describe('profile_module, statistically', () => {
  it('reports a per-voice cost when it is real', async () => {
    const p = await profileModule(fake(0.03, 0.01), { reps: 5 });
    expect(p.per_voice!.significant).toBe(true);
    expect(p.per_voice_ms!).toBeCloseTo(0.03, 2);
    expect(p.method).toMatchObject({ warmup_runs: 1, reps: 5, order: 'rotated' });
  });
  it('does not call noise a per-voice cost, even when 16 notes measure cheaper than 1', async () => {
    const p = await profileModule(fake(0, 0.2), { reps: 5 });
    expect(p.per_voice!.significant).toBe(false);
    expect(p.per_voice_ms).toBeUndefined();
    expect(p.findings.join(' ')).toMatch(/does not measurably grow with notes held/);
  });
  it('the warm-up run keeps the compile cost out of the first scenario', async () => {
    const p = await profileModule(fake(0.03, 0.005), { reps: 3 });
    const idle = p.rows.find((r) => r.scenario === 'idle (no notes)')!;
    expect(idle.ms_per_block).toBeLessThan(0.3);
  });
  it('finds a voice cap as a plateau', async () => {
    const p = await profileModule(fake(0.05, 0.005, 8), { reps: 5 });
    expect(p.per_voice!.plateau_after).toBe(8);
    expect(p.findings.join(' ')).toMatch(/stops rising after 8 notes/);
  });
});

describe('regression between module revisions', async () => {
  const { regression } = await import('../src/bench/regress.ts');
  const same = { matched_gain_db: 0.2, tone_db: [{ band: 'low', db: 0.3 }], crest_change_db: 0.1, width_change: 0, null_db: -45 };
  it('a revision that only changes code style keeps everything', () => {
    const r = regression(same, { a: { attack_ms: 5, release_ms: 300 }, b: { attack_ms: 5.2, release_ms: 310 } }, { a: { ms: 0.2, ci95: [0.18, 0.22] }, b: { ms: 0.21, ci95: [0.19, 0.23] } });
    expect(r.kept).toBe(true);
  });
  it('flags timbre, loudness, envelope and CPU changes against configurable tolerances', () => {
    const r = regression({ matched_gain_db: -2.5, tone_db: [{ band: 'high', db: 3 }], crest_change_db: 0.2, width_change: 0, null_db: -12 },
      { a: { attack_ms: 5, release_ms: 300 }, b: { attack_ms: 5, release_ms: 600 } }, { a: { ms: 0.2, ci95: [0.19, 0.21] }, b: { ms: 0.5, ci95: [0.48, 0.52] } });
    expect(r.kept).toBe(false);
    const changed = r.checks.filter((c) => c.kept === false).map((c) => c.aspect);
    expect(changed).toEqual(['perceived loudness', 'timbre (tone by band, matched)', 'envelope release', 'CPU (ms per block)']);
    expect(regression({ ...same, tone_db: [{ band: 'high', db: 3 }], null_db: -12 }, null, null, { tone_db: 4 }).kept).toBe(true);
  });
});
