import { describe, expect, it } from 'vitest';
import { resample } from '@wubl/engine';
import { groove, masking, maskingInTime, onsets, spectrum, stereoBands, tempoFromOnsets } from '../src/analysis/audio.ts';
import { fft, powerSpectrum } from '../src/analysis/dsp.ts';
import { spectrogramPng } from '../src/analysis/png.ts';
import { characterise } from '../src/analysis/sample.ts';
import { rng, SR, tone } from './fixtures-samples.ts';

/** Seeded stereo noise through two low-pass stages, with a slow attack and gentle release. */
function swell(seconds: number, cutoff: number): Float32Array {
  const noise = rng(7), frames = SR * seconds;
  const pcm = new Float32Array(2 * frames);
  let first = 0, second = 0;
  for (let i = 0; i < frames; i++) {
    first += cutoff * (noise() - first);
    second += cutoff * (first - second);
    const envelope = Math.min(1, i / (SR * 0.15), (frames - i) / (SR * 0.05));
    pcm[2 * i] = pcm[2 * i + 1] = second * envelope;
  }
  return pcm;
}

describe('pitch and timbre at the sample store boundary', () => {
  it.each([
    { ms: 20, source: null, hz: null, confidence: 0 },
    { ms: 60, source: 'low-partial', hz: 100, confidence: 0.6 },
    { ms: 70, source: 'yin', hz: 100, confidence: 1 },
  ])('uses the available body of a $ms ms kick after rate conversion', ({ ms, source, hz, confidence }) => {
    // At 48 kHz the pitch estimator needs about 68 ms. A shorter hit can still
    // have a clear low partial after the attack, but a 20 ms hit has no such tail.
    const original = tone(100, ms / 1000, { cut: 100, attack: 1 });
    const imported = resample(resample(original, SR, SR / 2), SR / 2, SR);
    const expected = { category: 'kick', fundamental_hz: hz, pitch_source: source, pitch_confidence: confidence };
    expect(characterise(original)).toMatchObject(expected);
    expect(characterise(imported)).toMatchObject(expected);
  });

  it('distinguishes pitched drum bodies from higher pitched keys on a quick attack', () => {
    const hit = (hz: number) => characterise(tone(hz, 0.2, { cut: hz, attack: 1 }));
    expect(hit(180)).toMatchObject({ category: 'tom', pitch_source: 'yin', fundamental_hz: 180 });
    expect(hit(1000)).toMatchObject({ category: 'keys', pitch_source: 'yin', root_note: 'B5' });
  });

  it('finds the key of a panned arpeggio without mistaking it for a drum loop', () => {
    const notes = [261.63, 329.63, 392, 523.26]; // C E G C
    const loop = new Float32Array(SR * 4);
    for (let i = 0; i < 8; i++) {
      const hz = notes[i % notes.length]!;
      const note = tone(hz, 0.25, { cut: hz, attack: 10 });
      loop.set(note.map((v, j) => j % 2 ? v * 0.2 : v), i * SR / 2);
    }
    const traits = characterise(loop);
    expect(traits).toMatchObject({ kind: 'loop', category: 'music-loop', key: 'C major' });
    expect(traits.character).toContain('wide');
    expect(traits.key_confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('distinguishes a short midrange strike from a slow swell without inventing a note', () => {
    const strike = characterise(tone(1000, 0.05, { cut: 1000, attack: 1 }));
    const soft = characterise(tone(1000, 0.05, { cut: 1000, attack: 30 }));
    expect(strike).toMatchObject({ category: 'perc', category_confidence: 0.4, root_note: null });
    expect(soft).toMatchObject({ category: 'fx', category_confidence: 0.25, root_note: null });
  });

  it.each([
    { seconds: 0.7, cutoff: 1, kind: 'one-shot', category: 'fx', confidence: 0.4 },
    { seconds: 2, cutoff: 1, kind: 'sustained', category: 'texture', confidence: 0.4 },
    { seconds: 0.7, cutoff: 0.25, kind: 'one-shot', category: 'fx', confidence: 0.25 },
    { seconds: 2, cutoff: 0.25, kind: 'sustained', category: 'pad', confidence: 0.3 },
  ])('classifies a $seconds s noise swell with filter coefficient $cutoff', ({ seconds, cutoff, kind, category, confidence }) => {
    const traits = characterise(swell(seconds, cutoff));
    expect(traits).toMatchObject({ kind, category, category_confidence: confidence, pitch_source: null, fundamental_hz: null });
  });
});

describe('frame-based measurements', () => {
  it('counts a midrange overlap only in the segment where both tracks play', () => {
    const keys = tone(1000, 1, { cut: 1000 });
    const lead = keys.slice();
    lead.fill(0, SR); // Half a second, two samples per frame.
    const stems = [{ name: 'keys', pcm: keys }, { name: 'lead', pcm: lead }, { name: 'bus', pcm: keys, bus: true }];
    const bars = [0, SR / 2, SR];
    expect(masking(stems, SR, bars)).toEqual([
      { a: 'keys', b: 'lead', band: 'mid', segments: [0], severity: 0.5 },
    ]);
    // About 9.5 dB down, still active but outside the 6 dB clash threshold.
    const quiet = { name: 'distant', pcm: keys.map(v => v / 3) };
    expect(masking([stems[0]!, quiet], SR, bars)).toEqual([]);
  });

  it('ignores onsets rounding to the previous or next bar', () => {
    const start = SR, end = start + 2 * SR;
    const onset = (frame: number) => ({ frame, strength: 1 });
    const outside = [onset(start - SR / 8), onset(end - SR / 16)];
    expect(groove(outside, SR, 120, start, 1)).toEqual({
      onsets: 0, per_bar: [0], mean_offset_ms: null, timing_sd_ms: null, swing: null, on_grid: null,
    });
    expect(groove([outside[0]!, onset(start), outside[1]!], SR, 120, start, 1)).toMatchObject({ onsets: 1, per_bar: [1] });
  });

  it('requires four onsets and a positive interval before reporting a tempo', () => {
    for (const rate of [44100, SR]) {
      const beats = Array.from({ length: 4 }, (_, i) => ({ frame: i * rate / 2 }));
      expect(tempoFromOnsets(beats.slice(0, 3), rate)).toBeNull();
      expect(tempoFromOnsets(beats.map(() => ({ frame: 0 })), rate)).toBeNull();
      expect(tempoFromOnsets(beats, rate)).toBe(120);
    }
  });
});

describe('analysis windows at a clip edge', () => {
  it('keeps an empty selection and a one-frame selection free of invented spectral energy', () => {
    const one = new Float64Array([0.75]);
    fft(one, new Float64Array(1));
    expect(one[0]).toBe(0.75);
    expect(powerSpectrum(one, 0, 1, 8)).toEqual(new Float64Array(5));
    expect(() => fft(new Float64Array(3), new Float64Array(3))).toThrow('not a power of two');
    expect(onsets(new Float32Array(0), SR)).toEqual([]);
    expect(characterise(new Float32Array(SR))).toMatchObject({
      lead_silence_ms: 500, tail_silence_ms: 0, peak_dbfs: null, fundamental_hz: null,
    });
  });

  it('locates a midrange tone when the input rate limits the top octave', () => {
    const halfRate = resample(tone(1000, 0.1, { cut: 1000 }), SR, SR / 2);
    const measured = spectrum(halfRate, SR / 2);
    expect(measured.centroid_hz).toBeCloseTo(1000, 0);
    expect(measured.bands.mid).toBe(0);
    expect(measured.tilt_db_per_oct).toBeTypeOf('number');
  });

  it('clips spectrogram bar lines at the end of the audio and prints only digits', async () => {
    const pcm = tone(1000, 0.1, { cut: 1000 });
    const dimensions = { width: 24, height: 12 };
    const first = await spectrogramPng(pcm, SR, { ...dimensions, marks: [{ frame: 0, label: '3' }] });
    const bounded = await spectrogramPng(pcm, SR, {
      ...dimensions, marks: [{ frame: 0, label: 'bar 3' }, { frame: pcm.length / 2 }],
    });
    expect(bounded).toEqual(first);
  });

  it('can measure a short stereo image before there is a full window of simultaneous activity', () => {
    const pcm = tone(1000, 0.05, { cut: 1000 });
    const stems = [{ name: 'lead', pcm }, { name: 'double', pcm }];
    const image = stereoBands(pcm, SR).find(band => band.band === 'mid');
    expect(image).toMatchObject({ width: 0, correlation: 1, mono_loss_db: 0 });
    expect(maskingInTime(stems, SR, [0, pcm.length / 2], 0.05)).toEqual([]);
    const low = tone(100, 0.05, { cut: 100 });
    expect(masking(stems.map(s => ({ ...s, pcm: low })), SR, [0, low.length / 2])).toEqual([]);
  });
});
