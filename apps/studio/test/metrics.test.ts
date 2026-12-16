import { describe, expect, it } from 'vitest';
import type { Objective } from '@wubl/engine';
import { criterionFor, criterionProblem, directionFromWords, METRICS, readCriterion, readJudgement, resolveMetric } from '../src/analysis/metrics.ts';
import { advise, criterionProbe, kept, preserveProbe, report } from '../src/objectives.ts';

describe('metric registry: names', () => {
  it('every id is unique and every metric has a direction it defaults to that it supports', () => {
    expect(new Set(METRICS.map((m) => m.id)).size).toBe(METRICS.length);
    for (const m of METRICS) expect(m.directions).toContain(m.defaultDirection);
  });

  it('recognises crest and its aliases as a measured metric (not judged)', () => {
    for (const t of ['crest', 'crest factor', 'crest_db', 'peak-to-rms', 'Crest Factor']) expect(resolveMetric(t)?.metric.id, t).toBe('crest');
    expect(criterionProbe('crest').probe).toBe('crest');
  });

  it('recognises common names for loudness, peaks, width and mono compatibility', () => {
    expect(resolveMetric('LUFS')?.metric.id).toBe('lufs');
    expect(resolveMetric('integrated loudness')?.metric.id).toBe('lufs');
    expect(resolveMetric('true peak')?.metric.id).toBe('true_peak');
    expect(resolveMetric('dBTP')?.metric.id).toBe('true_peak');
    expect(resolveMetric('high width')?.metric.id).toBe('width_high');
    expect(resolveMetric('mono compatibility')?.metric.id).toBe('mono_loss');
    expect(resolveMetric('LRA')?.metric.id).toBe('lra');
    expect(resolveMetric('emotional honesty')).toBeNull();
  });
});

describe('metric registry: directions', () => {
  it('loudness is not "higher is better": it defaults to preserve', () => {
    expect(criterionProbe('loudness')).toMatchObject({ probe: 'lufs', direction: 'preserve', from: 'default' });
    expect(criterionProbe('keep loudness consistent')).toMatchObject({ probe: 'lufs', direction: 'preserve', from: 'wording' });
    expect(criterionProbe('louder overall')).toMatchObject({ probe: 'lufs', direction: 'increase' });
  });

  it('reads bounds and targets from the wording', () => {
    expect(criterionProbe('true peak below -1')).toMatchObject({ probe: 'true_peak', direction: 'max', max: -1 });
    expect(criterionProbe('loudness around -14 ±0.5')).toMatchObject({ probe: 'lufs', direction: 'target', target: -14, tolerance: 0.5 });
    expect(criterionProbe('crest at least 8')).toMatchObject({ probe: 'crest', direction: 'min', min: 8 });
    expect(criterionProbe('high width between 0.3 and 0.6')).toMatchObject({ probe: 'width_high', direction: 'range', min: 0.3, max: 0.6 });
    expect(directionFromWords('reduce mud')).toEqual({ direction: 'decrease' });
  });

  it('structured criteria are taken as given, and bad ones are refused', () => {
    expect(criterionFor({ metric: 'crest', direction: 'increase', threshold: 1, weight: 2 })).toMatchObject({ probe: 'crest', direction: 'increase', threshold: 1, weight: 2, from: 'given' });
    expect(criterionProblem(criterionFor({ metric: 'lufs', direction: 'target' }))).toMatch(/needs a value/);
    expect(criterionProblem(criterionFor({ metric: 'true_peak', direction: 'increase' }))).toMatch(/cannot be asked to increase/);
    expect(criterionFor({ metric: 'nonsense' })).toMatchObject({ probe: 'judged', unknown: 'nonsense' });
    // A bare true-peak ceiling gets the usual −1 dBTP.
    expect(criterionFor({ metric: 'true_peak' })).toMatchObject({ direction: 'max', max: -1 });
  });
});

describe('metric registry: reading results', () => {
  const crest = criterionFor({ metric: 'crest', direction: 'increase' });
  it('a change inside the noise floor is not an improvement', () => {
    expect(readCriterion(crest, 10, 10.2).verdict).toBe('within noise');
    expect(readCriterion(crest, 10, 11).verdict).toBe('improved');
    expect(readCriterion(crest, 10, 9).verdict).toBe('regressed');
    expect(readCriterion({ ...crest, threshold: 1.5 }, 10, 11).verdict).toBe('within noise');
  });
  it('preserve, target and bounds', () => {
    const keep = criterionFor('keep loudness');
    expect(readCriterion(keep, -14, -14.6).verdict).toBe('held');
    expect(readCriterion(keep, -14, -12.5).verdict).toBe('drifted');
    const tgt = criterionFor({ metric: 'lufs', direction: 'target', target: -14, tolerance: 1 });
    expect(readCriterion(tgt, -20, -14.5).verdict).toBe('met');
    expect(readCriterion(tgt, -20, -17).verdict).toBe('closer');
    expect(readCriterion(tgt, -16, -19).verdict).toBe('further');
    const tp = criterionFor('true peak below -1');
    expect(readCriterion(tp, -3, -1.2).verdict).toBe('met');
    expect(readCriterion(tp, -3, -0.4).verdict).toBe('not met');
  });
  it('relative metrics are judged in percent of the baseline', () => {
    const c = criterionFor({ metric: 'centroid', direction: 'preserve', tolerance: 5 });
    expect(readCriterion(c, 2000, 2080)).toMatchObject({ verdict: 'held', change: 4 });
    expect(readCriterion(c, 2000, 2200).verdict).toBe('drifted');
  });
  it('judgements by ear count beside the numbers', () => {
    expect(readJudgement('better: the snare cuts through')?.score).toBe(1);
    expect(readJudgement('worse: smeared')?.score).toBe(-1);
    expect(readJudgement('same')?.score).toBe(0);
  });
  it('preserve items resolve through the registry with tolerances', () => {
    expect(preserveProbe('loudness')).toMatchObject({ probe: 'lufs', direction: 'preserve', tolerance: 1 });
    expect(preserveProbe({ metric: 'crest', tolerance: 0.5 })).toMatchObject({ probe: 'crest', tolerance: 0.5 });
    expect(kept(preserveProbe({ metric: 'crest', tolerance: 0.5 }), 0.7)).toBe(false);
    expect(kept(preserveProbe('overall brightness'), 30)).toBe(true);
    expect(kept(preserveProbe('overall brightness'), -30)).toBe(false);
  });
});

describe('objective tracking: weights, trade-offs, stopping', () => {
  const base = (iterations: Objective['iterations'], extra: Partial<Objective> = {}): Objective => ({
    id: 'o', goal: 'more punch, same loudness', preserve: [], evaluate: ['punch', 'loudness'], max_iterations: 6, by: 'agent', at: 0, status: 'open',
    criteria: [{ ...criterionProbe('transient punch'), weight: 2 }, criterionProbe('keep loudness consistent')], keep: [],
    baseline: { measures: { 'transient punch': 9, 'keep loudness consistent': -14 } }, iterations, ...extra,
  });
  it('flags a trade-off when one criterion improves while another regresses', () => {
    const o = base([{ n: 1, at: 0, note: 'limiter off', measures: { 'transient punch': 11, 'keep loudness consistent': -16 }, drift: {} }]);
    const a = advise(o);
    expect(a.trade_offs[0]).toMatch(/transient punch went the asked way, but keep loudness consistent went against it/);
    // Weighted: (2·1 + 1·−1) / 3.
    expect(a.scores[0]).toBe(0.33);
  });
  it('advises stopping when everything asked is met, and never picks a winner itself', () => {
    const o = base([{ n: 1, at: 0, note: 'transient shaper', measures: { 'transient punch': 11, 'keep loudness consistent': -14.2 }, drift: {} }]);
    const r = report(o);
    expect(r.advice.join(' ')).toMatch(/consider stopping/);
    expect(r).not.toHaveProperty('chosen');
  });
  it('advises a change of approach after `patience` iterations that move nothing beyond noise', () => {
    const it = (n: number) => ({ n, at: 0, note: 'tweak', measures: { 'transient punch': 9.1, 'keep loudness consistent': -14.1 }, drift: {} });
    expect(advise(base([it(1), it(2)])).advice.join(' ')).toMatch(/changed nothing beyond measurement noise/);
    expect(advise(base([it(1), it(2)], { patience: 3 })).advice.join(' ')).not.toMatch(/changed nothing/);
  });
});
