import { beforeAll, describe, expect, it } from 'vitest';
import { resample } from '@wubl/engine';
import { onsets, tempoFromOnsets } from '../src/analysis/audio.ts';
import { criterionFor, criterionProblem, metricById, metricsTable, readCriterion, readJudgement, resolveMetric } from '../src/analysis/metrics.ts';
import { readAudio } from '../src/analysis/render-readings.ts';
import { summariseFresh, type Summary } from '../src/analysis/render-summary.ts';
import { drumLoop, SR, tone } from './fixtures-samples.ts';

const range = { render: 'take', sampleRate: SR, first: 5, bounds: [0, 2 * SR, 4 * SR], loop: true };

function summaryOf(master: Float32Array, names: string[] = []): Summary {
  const stems = names.map((name, chain) => ({ name, chain, bus: false, pcm: master.map(v => v / names.length) }));
  return summariseFresh({
    master, stems, sampleRate: SR, id: range.render, label: 'break',
    firstBar: range.first, bars: range.bounds.filter(frame => frame < master.length / 2).concat(master.length / 2),
    ms: 0, loop: true, notRunning: [],
  });
}

describe('analysis after importing a stereo drum loop at half the project rate', () => {
  let pcm: Float32Array;
  let summary: Summary;
  beforeAll(() => {
    const source = drumLoop(120).map((v, i) => v * (i % 2 ? 0.35 : 0.65));
    const imported = resample(source, SR, SR / 2);
    pcm = resample(imported, SR / 2, SR);
    summary = summaryOf(pcm, ['break', 'layer']);
  });

  it('agrees on channels, bar positions and level across mix, stem and fresh summary readings', () => {
    const { loudness, stereo, spectrum, perBar } = summary;
    expect(stereo.balance_db).toBeCloseTo(5.4, 1);
    expect(perBar.map(b => b.bar)).toEqual([5, 6]);
    const common = { render: range.render, loudness, stereo, spectrum };
    expect(readAudio({ ...range, kind: 'mix', pcm })).toMatchObject({
      ...common, bars: '5–6', per_bar: perBar, assessment: { passage: expect.stringContaining('4 s, 2 bars, repeating') },
    });
    const stem = readAudio({ ...range, kind: 'stem', pcm, track: 2, name: 'break', bpm: 120 });
    expect(stem).toMatchObject({
      ...common, track: 2, name: 'break', per_bar: perBar.map(({ bar, lufs }) => ({ bar, lufs })),
      assessment: { judged_against: expect.stringContaining('one stem') },
      groove: { per_bar: [7, 8], mean_offset_ms: 0, on_grid: 1 },
    });
    expect(tempoFromOnsets(onsets(pcm, SR), SR)).toBe(120);
  });

  it('reads the same values through the metric registry, including the worst simultaneous overlap', () => {
    const { loudness, stereo, spectrum, maskingInTime } = summary;
    const values = {
      lufs: loudness.integrated_lufs, short_term_max: loudness.short_term_max_lufs, true_peak: loudness.true_peak_dbtp,
      crest: loudness.crest_db, lra: loudness.range_lu, correlation: stereo.correlation, mono_loss: stereo.mono_loss_db,
      width: stereo.width, centroid: spectrum.centroid_hz, tilt: spectrum.tilt_db_per_oct, ...spectrum.bands,
      masking: Math.max(...maskingInTime.map(m => m.perceptual)),
      low_masking: Math.max(...maskingInTime.filter(m => ['sub', 'bass'].includes(m.band)).map(m => m.perceptual)),
    };
    expect(values.low_masking).toBeGreaterThan(0);
    for (const [id, value] of Object.entries(values)) expect(metricById(id)!.measure(summary, null), id).toBe(value);
    const contrast = metricById('contrast')!;
    expect(contrast.measure(summary, null)).toBeNull();
    expect(contrast.measure(summary, summary)).toBe(0);
    expect(contrast.measure(summary, summaryOf(pcm.map(v => v / 2)))).toBeCloseTo(6, 1);
  });

  it('keeps groove offsets signed and rejects a reference outside the matching window', () => {
    const clip = pcm.slice(0, 2 * SR);
    const input = { kind: 'groove', sampleRate: SR, render: range.render, of: 'break', bars: 1, bpm: 120, pcm: clip } as const;
    expect(readAudio(input)).toMatchObject({ onsets: 3, per_bar: [3] });
    const shift = (ms: number) => {
      const samples = 2 * SR * ms / 1000;
      const reference = new Float32Array(clip.length);
      reference.set(clip.subarray(Math.max(0, -samples), clip.length - Math.max(0, samples)), Math.max(0, samples));
      return readAudio({ ...input, relativeTo: 1, others: [reference] });
    };
    expect(shift(20)).toMatchObject({ relative: { mean_offset_ms: -20, note: expect.stringContaining('ahead of track 1') } });
    expect(shift(-20)).toMatchObject({ relative: { mean_offset_ms: 20, note: expect.stringContaining('behind track 1') } });
    expect(shift(80)).toMatchObject({ relative: { mean_offset_ms: null, together: 0 } });
  });

  it('gain-matches only the shared passage and distinguishes a level edit from a spectral edit', () => {
    const half = pcm.slice(0, 2 * SR).map(v => v / 2);
    const lead = tone(1000, 1, { cut: 1000 });
    const versions = ['original', 'fader', 'lead', 'muted'].map(label => ({ id: label, label }));
    const others = [half, lead.map((v, i) => v + half[i]!), new Float32Array(half.length)];
    const comparison = readAudio({ kind: 'compare', sampleRate: SR, pcm, others, versions });
    expect(comparison).toMatchObject({
      versions: versions.map(({ id }) => ({ render: id, name: id })),
      versus: [
        { against: 'original', name: 'fader', gain_match_db: 6, difference_db: -120, width_delta: 0, summary: expect.stringContaining('balance is about the same') },
        { against: 'original', name: 'lead', summary: expect.stringMatching(/matched loudness .*\+\d+(\.\d+)? dB mid/) },
        { against: 'original', name: 'muted', gain_match_db: null, summary: expect.stringContaining('silent') },
      ],
    });
  });
});

describe('objective measurement boundaries', () => {
  it('weights stereo width by energy and distinguishes silence from mono', () => {
    // Hann bin 4 is in sub, bin 13 in bass. The sub is centred and the bass is
    // left only. Their equal amplitudes give twice as much energy to the sub.
    const frames = 4096;
    const mix = Float32Array.from({ length: 2 * frames }, (_, i) => {
      const phase = 2 * Math.PI * Math.floor(i / 2) / frames;
      return 0.3 * (Math.sin(4 * phase) + (i % 2 ? 0 : Math.sin(13 * phase)));
    });
    const low = metricById('width_low')!;
    expect(low.measure(summaryOf(mix), null)).toBeCloseTo(1 / 3, 2);
    const silence = summaryOf(new Float32Array(mix.length));
    expect(metricById('mid')!.measure(silence, null)).toBeNull();
    const mono = summaryOf(tone(220, 0.25));
    for (const id of ['width_low', 'width_mid', 'width_high']) {
      const metric = metricById(id)!;
      expect(metric.measure(silence, null), id).toBeNull();
      expect(metric.measure(mono, null), id).toBe(0);
    }
  });

  it('keeps target tolerance distinct from measurement noise and relative thresholds', () => {
    const table = metricsTable();
    expect(table.find(m => m.id === 'lufs')).toMatchObject({ noise: 0.3, default_tolerance: 1, unit: 'LUFS' });
    expect(table.find(m => m.id === 'centroid')).toMatchObject({ noise: '2 %', default_tolerance: '10 %' });
    const target = criterionFor({ metric: 'lufs', direction: 'target', target: -14 });
    expect(readCriterion(target, -17, -16.9)).toEqual({ verdict: 'not met', score: -0.5, change: 0.1, says: '2.9 LUFS from -14 LUFS' });
    expect(readCriterion(target, null, -16.9)).toMatchObject({ verdict: 'not met', change: null });
    expect(readCriterion(target, -17, -15)).toMatchObject({ verdict: 'met', change: 2 });
  });
});

describe('saved objectives applied to a new render', () => {
  it('retains the direction of legacy probes and declines comparisons without a usable baseline', () => {
    expect(resolveMetric('lra_lu')?.metric.id).toBe('lra');
    const crest = { text: 'open up peaks', probe: 'crest_db' };
    expect(readCriterion({ ...crest, better: 'up' }, 9, 10).verdict).toBe('improved');
    expect(readCriterion({ ...crest, better: 'down' }, 9, 10).verdict).toBe('regressed');
    expect(readCriterion({ ...crest, better: 'up' }, null, 10).verdict).toBe('unmeasured');
    const level = { text: 'keep level', probe: 'loudness' };
    expect(readCriterion(level, -16, -16.3).verdict).toBe('held');
    expect(readCriterion(level, null, -16).verdict).toBe('unmeasured');
    expect(readCriterion(level, -16, null).verdict).toBe('unmeasured');
    expect(readCriterion(criterionFor('brighter'), 0, 1200)).toMatchObject({ verdict: 'unmeasured', change: null });
  });

  it('normalises inverted range endpoints and rejects incomplete bounds', () => {
    const p = criterionFor('loudness from -12 to -15 LUFS');
    expect(p).toMatchObject({ direction: 'range', min: -15, max: -12 });
    expect(readCriterion(p, null, -15)).toMatchObject({ verdict: 'met', says: '-15 LUFS (-15…-12 LUFS)' });
    expect(readCriterion(criterionFor('correlation'), null, -0.1)).toMatchObject({ verdict: 'not met', says: '-0.1 (≥ 0)' });
    for (const direction of ['min', 'max', 'range'] as const) {
      const incomplete = criterionFor({ metric: 'lufs', direction });
      expect(criterionProblem(incomplete)).toContain(direction);
    }
    expect(criterionProblem(criterionFor({ metric: 'lufs', direction: 'range', min: -18 }))).toContain('needs min and max');
  });

  it('keeps an unknown metric distinct from an open-ended listening judgement', () => {
    expect(criterionProblem({ probe: 'obsolete', text: 'old measure' })).toBe('unknown metric obsolete');
    const subjective = criterionFor({ text: 'more suspense', weight: 2 });
    expect(subjective).toMatchObject({ probe: 'judged', weight: 2 });
    expect(criterionProblem(subjective)).toBeNull();
    expect(readJudgement(undefined)).toBeNull();
    expect(readJudgement('depends on the arrangement')).toMatchObject({ verdict: 'unmeasured', score: 0 });
  });
});
