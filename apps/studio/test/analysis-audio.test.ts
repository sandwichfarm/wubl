import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from '@wubl/engine';
import {
  BANDS, chroma, compare, groove, keyOf, loudness, masking, onsets, pitch, segments, spectrum, stereo, type Onset,
} from '../src/analysis/audio.ts';
import { biquadDb, fft, kWeighting, toMono } from '../src/analysis/dsp.ts';
import { spectrogramPng, toBase64, zlib } from '../src/analysis/png.ts';
import { assess } from '../src/analysis/judge.ts';

const SR = SAMPLE_RATE;

/** Interleaved stereo from two per-frame functions. */
function stereoOf(seconds: number, l: (i: number) => number, r: (i: number) => number = l): Float32Array {
  const n = Math.round(seconds * SR), out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { out[i * 2] = l(i); out[i * 2 + 1] = r(i); }
  return out;
}
const sine = (hz: number, amp: number, phase = 0) => (i: number): number => amp * Math.sin((2 * Math.PI * hz * i) / SR + phase);
const silent = (): number => 0;
/** Deterministic uniform noise in −1..1. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 31 - 1;
  };
}
/** 12 dB/oct RBJ high-pass (Q 0.707). */
function highpass(x: Float64Array, hz: number): Float64Array {
  const w = (2 * Math.PI * hz) / SR, al = Math.sin(w) / (2 * Math.SQRT1_2), c = Math.cos(w), a0 = 1 + al;
  const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, b2 = b0, a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const y0 = b0 * x[i]! + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]!; y2 = y1; y1 = y0; y[i] = y0; }
  return y;
}
function concat(...xs: Float32Array[]): Float32Array {
  const out = new Float32Array(xs.reduce((s, x) => s + x.length, 0));
  let o = 0;
  for (const x of xs) { out.set(x, o); o += x.length; }
  return out;
}

describe('dsp', () => {
  it('fft of a cosine puts its energy in one bin', () => {
    const n = 64, re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
    fft(re, im);
    expect(re[5]).toBeCloseTo(32, 9);
    expect(re[59]).toBeCloseTo(32, 9);
    expect(Math.abs(re[6]!) + Math.abs(im[6]!)).toBeLessThan(1e-9);
  });

  it('K-weighting matches the BS.1770 48 kHz coefficients', () => {
    const [shelf, hpf] = kWeighting(48000);
    expect(shelf.b0).toBeCloseTo(1.53512485958697, 8);
    expect(shelf.a1).toBeCloseTo(-1.69065929318241, 8);
    expect(hpf.a1).toBeCloseTo(-1.99004745483398, 8);
    expect(hpf.a2).toBeCloseTo(0.99007225036621, 8);
    const g = biquadDb(shelf, 997, 48000) + biquadDb(hpf, 997, 48000);
    expect(g).toBeCloseTo(0.69, 1);
  });
});

describe('loudness', () => {
  it('reads −3.01 LUFS for a 0 dBFS 997 Hz sine in one channel, 0 in both', () => {
    expect(Math.abs(loudness(stereoOf(5, sine(997, 1), silent), SR).integrated_lufs! + 3.01)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(loudness(stereoOf(5, sine(997, 1)), SR).integrated_lufs!)).toBeLessThanOrEqual(0.1);
  });

  it('reads −20 LUFS for a −20 dBFS 997 Hz sine in both channels, with peaks, RMS and crest', () => {
    const l = loudness(stereoOf(10, sine(997, 0.1)), SR);
    expect(Math.abs(l.integrated_lufs! + 20)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(l.momentary_max_lufs! + 20)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(l.short_term_max_lufs! + 20)).toBeLessThanOrEqual(0.1);
    expect(l.range_lu).toBeLessThanOrEqual(0.1);
    expect(l.sample_peak_dbfs).toBeCloseTo(-20, 1);
    expect(Math.abs(l.true_peak_dbtp! + 20)).toBeLessThanOrEqual(0.1);
    expect(l.rms_dbfs).toBeCloseTo(-23, 0);
    expect(l.crest_db).toBeCloseTo(3, 0);
  });

  it('gating ignores silence', () => {
    const tone = stereoOf(10, sine(997, 0.1));
    const gappy = concat(stereoOf(5, silent), tone, stereoOf(20, silent));
    expect(Math.abs(loudness(gappy, SR).integrated_lufs! - loudness(tone, SR).integrated_lufs!)).toBeLessThan(0.15);
    expect(Math.abs(loudness(gappy, SR).integrated_lufs! + 20)).toBeLessThan(0.15);
  });

  it('returns null for silence and for gated measures of very short audio', () => {
    const s = loudness(stereoOf(2, silent), SR);
    expect(Object.values(s).every((v) => v === null)).toBe(true);
    const short = loudness(stereoOf(0.3, sine(997, 0.5)), SR);
    expect(short.integrated_lufs).toBeNull();
    expect(short.range_lu).toBeNull();
    expect(short.sample_peak_dbfs).toBeCloseTo(-6, 0);
    const two = loudness(stereoOf(2, sine(997, 0.5)), SR);
    expect(two.integrated_lufs).not.toBeNull();
    expect(two.short_term_max_lufs).toBeNull();
  });

  it('measures loudness range across a 10 LU step (EBU 3342 style)', () => {
    const l = loudness(concat(stereoOf(20, sine(1000, 0.1)), stereoOf(20, sine(1000, 0.1 / Math.sqrt(10)))), SR);
    expect(Math.abs(l.range_lu! - 10)).toBeLessThanOrEqual(1);
  });

  it('finds inter-sample peaks: fs/4 sine at 45° has −3 dB samples but a 0 dBTP true peak', () => {
    const l = loudness(stereoOf(1, sine(SR / 4, 1, Math.PI / 4)), SR);
    expect(l.sample_peak_dbfs).toBeCloseTo(-3, 0);
    expect(l.true_peak_dbtp).toBeGreaterThanOrEqual(-0.5);
    expect(l.true_peak_dbtp).toBeLessThanOrEqual(0.1);
  });

  it('reads full-scale sines, cut anywhere, as 0 dBTP (±0.1) from 100 Hz to 18 kHz', () => {
    for (const hz of [100, 1000, 5000, 10000, 15000, 18000]) {
      for (const ph of [0, 0.3, 0.7, 1.1, 2]) {
        expect(Math.abs(loudness(stereoOf(0.5, sine(hz, 1, ph)), SR).true_peak_dbtp!), `${hz} Hz phase ${ph}`).toBeLessThanOrEqual(0.1);
      }
    }
  });
});

describe('stereo', () => {
  it('inverted right channel: correlation −1, big mono loss', () => {
    const s = stereo(stereoOf(1, sine(440, 0.5), (i) => -sine(440, 0.5)(i)));
    expect(s.correlation).toBe(-1);
    expect(s.mono_loss_db).toBeLessThan(-60);
    expect(s.width).toBe(99);
  });

  it('mono: width 0, correlation 1, no mono loss; balance from channel levels', () => {
    const s = stereo(stereoOf(1, sine(440, 0.5)));
    expect(s).toEqual({ correlation: 1, width: 0, mono_loss_db: 0, balance_db: 0 });
    expect(stereo(stereoOf(1, sine(440, 0.5), sine(440, 0.25))).balance_db).toBeCloseTo(6.0, 1);
  });

  it('uncorrelated noise: correlation ≈ 0, width ≈ 1, mono loss ≈ −3 dB', () => {
    const a = rng(1), b = rng(2);
    const s = stereo(stereoOf(2, () => a() * 0.3, () => b() * 0.3));
    expect(Math.abs(s.correlation!)).toBeLessThan(0.02);
    expect(Math.abs(s.width! - 1)).toBeLessThan(0.05);
    expect(Math.abs(s.mono_loss_db! + 3)).toBeLessThanOrEqual(0.1);
  });
});

describe('spectrum', () => {
  it('a 50 Hz sine lives in the sub band', () => {
    const s = spectrum(stereoOf(2, sine(50, 0.5)), SR);
    expect(s.bands.sub).toBeGreaterThan(-0.1);
    for (const b of BANDS) if (b.name !== 'sub') expect(s.bands[b.name] ?? -999).toBeLessThan(-20);
  });

  it('white noise: shares follow bandwidth and sum to 1, tilt ≈ 0, centroid ≈ 10 kHz', () => {
    const r = rng(7);
    const s = spectrum(stereoOf(8, () => r() * 0.5), SR);
    let sum = 0;
    for (const b of BANDS) {
      const expected = 10 * Math.log10((b.hi - b.lo) / 19980);
      expect(Math.abs(s.bands[b.name]! - expected), b.name).toBeLessThan(0.3);
      sum += 10 ** (s.bands[b.name]! / 10);
    }
    expect(Math.abs(sum - 1)).toBeLessThan(0.02);
    expect(Math.abs(s.tilt_db_per_oct!)).toBeLessThan(0.3);
    expect(Math.abs(s.centroid_hz! - 10010)).toBeLessThan(200);
    expect(Math.abs(s.rolloff_hz! - (20 + 0.85 * 19980))).toBeLessThan(200);
  });

  it('silence gives nulls', () => {
    const s = spectrum(stereoOf(1, silent), SR);
    expect(s.centroid_hz).toBeNull();
    expect(s.bands.sub).toBeNull();
  });
});

describe('segments', () => {
  it('measures each segment on its own', () => {
    const pcm = concat(stereoOf(2, sine(997, 0.1)), stereoOf(2, sine(997, 0.1 / Math.sqrt(10))), stereoOf(0.05, silent));
    const segs = segments(pcm, SR, [0, 2 * SR, 4 * SR]);
    expect(segs.length).toBe(2);
    expect(Math.abs(segs[0]!.lufs! + 20)).toBeLessThanOrEqual(0.2);
    expect(Math.abs(segs[1]!.lufs! + 30)).toBeLessThanOrEqual(0.2);
    expect(segs[0]!.peak_dbfs).toBeCloseTo(-20, 1);
    expect(segs[1]!.bands.mid).toBeGreaterThan(-0.5);
    // Unsorted, out-of-range and short bounds still work.
    expect(segments(pcm, SR, [9e9, 100, 0]).map((s) => [s.start, s.end])).toEqual([[0, 100], [100, pcm.length / 2]]);
  });
});

describe('masking', () => {
  it('finds two stems overlapping at 55 Hz but not a 55 Hz stem vs a 3 kHz stem', () => {
    const kick = stereoOf(8, sine(55, 0.5)), bass = stereoOf(8, sine(57, 0.35)), hat = stereoOf(8, sine(3000, 0.5));
    const bounds = [0, 2 * SR, 4 * SR, 6 * SR, 8 * SR];
    const m = masking([{ name: 'kick', pcm: kick }, { name: 'bass', pcm: bass }, { name: 'hat', pcm: hat }], SR, bounds);
    const sub = m.find((x) => x.band === 'sub');
    expect(sub).toMatchObject({ a: 'kick', b: 'bass', segments: [0, 1, 2, 3] });
    expect(sub!.severity).toBeGreaterThan(0.6);
    expect(m.some((x) => x.a === 'hat' || x.b === 'hat')).toBe(false);
    expect(m.some((x) => x.band === 'bass')).toBe(false);
    expect(m[0]).toBe(sub);
    expect(assess({ masking: m, seconds: 8 }).readings.map((r) => r.text)).toContain(`kick and bass both carry sub in segments 1–4 (overlap ${sub!.severity.toFixed(2)}); fine if one is meant to sit under the other`);
  });

  it('ignores stems more than 6 dB apart', () => {
    const m = masking([{ name: 'a', pcm: stereoOf(2, sine(55, 0.5)) }, { name: 'b', pcm: stereoOf(2, sine(55, 0.1)) }], SR, []);
    expect(m).toEqual([]);
  });

  it('does not count a high-passed keys part and a quiet bright percussion layer as fighting in the bass (a)', () => {
    // Keys: C3 E3 G3 C4 through a 12 dB/oct high-pass at 280 Hz. Percussion: quiet decaying 200 Hz knocks over hiss.
    // Bass: a 65 Hz line that owns the band. Keys and percussion leak into 60–250 Hz within 6 dB of each other,
    // but 18–20 dB under the bass there, so neither masks anything.
    const keysDry = new Float64Array(8 * SR);
    for (let i = 0; i < keysDry.length; i++) keysDry[i] = [130.8, 164.8, 196, 261.6].reduce((a, f) => a + 0.1 * Math.sin((2 * Math.PI * f * i) / SR), 0);
    const keysHp = highpass(keysDry, 280);
    const keys = stereoOf(8, (i) => keysHp[i]!);
    const r = rng(9), beat = SR / 2;
    const perc = stereoOf(8, (i) => { const t = (i % beat) / SR; return 0.3 * Math.exp(-t / 0.05) * Math.sin(2 * Math.PI * 200 * t) + 0.1 * r(); });
    const bass = stereoOf(8, sine(65, 0.5));
    const bounds = [0, 2 * SR, 4 * SR, 6 * SR, 8 * SR];
    const m = masking([{ name: 'keys', pcm: keys }, { name: 'perc', pcm: perc }, { name: 'bass', pcm: bass }], SR, bounds);
    expect(m.filter((x) => x.band === 'sub' || x.band === 'bass')).toEqual([]);
    // Without the bass the two leaks are all there is in the band (and above the −40 dBFS floor), so they are compared.
    expect(masking([{ name: 'keys', pcm: keys }, { name: 'perc', pcm: perc }], SR, bounds).some((x) => x.band === 'bass')).toBe(true);
  });

  it('never pairs a return (bus) with the track that feeds it (b)', () => {
    const track = stereoOf(8, sine(55, 0.4)), verb = stereoOf(8, sine(55, 0.3, 1));
    const bounds = [0, 2 * SR, 4 * SR, 6 * SR, 8 * SR];
    expect(masking([{ name: '1 bass', pcm: track }, { name: 'return A', pcm: verb }], SR, bounds).length).toBeGreaterThan(0);
    expect(masking([{ name: '1 bass', pcm: track }, { name: 'return A', pcm: verb, bus: true }], SR, bounds)).toEqual([]);
  });

  it('reports a kick landing on a sustained bass note even when the bar means are more than 6 dB apart (c)', () => {
    const beat = SR / 2;
    const kick = stereoOf(8, (i) => { const t = (i % beat) / SR; return 0.9 * Math.exp(-t / 0.06) * Math.sin(2 * Math.PI * 55 * t); });
    const bass = stereoOf(8, sine(55, 0.5));
    const hat = stereoOf(8, (i) => ((i % beat) < 0.02 * SR ? 0.3 * Math.sin((2 * Math.PI * 8000 * i) / SR) : 0));
    const bounds = [0, 2 * SR, 4 * SR, 6 * SR, 8 * SR];
    const m = masking([{ name: 'kick', pcm: kick }, { name: 'bass', pcm: bass }, { name: 'hat', pcm: hat }], SR, bounds);
    expect(m.find((x) => x.band === 'sub')).toMatchObject({ a: 'kick', b: 'bass', segments: [0, 1, 2, 3] });
    expect(m.some((x) => x.a === 'hat' || x.b === 'hat')).toBe(false);
    // The same kick against a bass an octave and a half up, in a different band, is not a sub clash.
    const high = masking([{ name: 'kick', pcm: kick }, { name: 'bass', pcm: stereoOf(8, sine(160, 0.5)) }], SR, bounds);
    expect(high.some((x) => x.band === 'sub')).toBe(false);
  });
});

/** Clicks: a 2 ms decaying noise burst starting at each frame, over faint noise. */
function clicks(frames: readonly number[], seconds: number): Float32Array {
  const r = rng(3), pcm = stereoOf(seconds, () => r() * 0.001);
  for (const f of frames) {
    for (let i = 0; i < 96; i++) {
      const v = r() * 0.8 * Math.exp(-i / 30);
      pcm[(f + i) * 2] = pcm[(f + i) * 2]! + v;
      pcm[(f + i) * 2 + 1] = pcm[(f + i) * 2 + 1]! + v;
    }
  }
  return pcm;
}

describe('onsets', () => {
  it('finds clicks at known frames within 5 ms', () => {
    const at = [4801, 30017, 55555, 80003, 100001, 123457];
    const found = onsets(clicks(at, 3), SR);
    expect(found.length).toBe(at.length);
    found.forEach((o, i) => expect(Math.abs(o.frame - at[i]!)).toBeLessThanOrEqual(SR * 0.005));
    const worst = Math.max(...found.map((o, i) => Math.abs(o.frame - at[i]!)));
    expect(worst).toBeLessThanOrEqual(SR * 0.002);
  });

  it('finds clicks 10 dB under a sustained 110 Hz tone', () => {
    const at = [9601, 33333, 60007, 90001];
    const pcm = clicks(at, 2.5);
    const tone = sine(110, 0.37);
    for (let i = 0; i < pcm.length / 2; i++) { pcm[i * 2] = pcm[i * 2]! + tone(i); pcm[i * 2 + 1] = pcm[i * 2 + 1]! + tone(i); }
    const found = onsets(pcm, SR).filter((o) => o.frame > 0.05 * SR);
    expect(found.map((o) => o.frame).length).toBe(at.length);
    found.forEach((o, i) => expect(Math.abs(o.frame - at[i]!)).toBeLessThanOrEqual(SR * 0.005));
  });

  it('finds the start of tone bursts, and nothing in silence', () => {
    const pcm = concat(stereoOf(0.3, silent), stereoOf(0.2, sine(440, 0.5)), stereoOf(0.3, silent), stereoOf(0.2, sine(660, 0.5)), stereoOf(0.2, silent));
    const found = onsets(pcm, SR);
    expect(found.map((o) => Math.round((o.frame / SR) * 1000))).toEqual([300, 800]);
    expect(onsets(stereoOf(1, silent), SR)).toEqual([]);
  });
});

describe('groove', () => {
  const bpm = 120, s16 = (SR * 60) / (bpm * 4);

  it('straight 16ths 5 ms late: offset 5 ms, no swing, all on grid', () => {
    const ons: Onset[] = Array.from({ length: 32 }, (_, k) => ({ frame: Math.round(k * s16 + 0.005 * SR), strength: 1 }));
    const g = groove(ons, SR, bpm);
    expect(g).toMatchObject({ onsets: 32, per_bar: [16, 16], mean_offset_ms: 5, timing_sd_ms: 0, swing: 0, on_grid: 1 });
  });

  it('triplet swing on rendered clicks reads ≈ 0.33', () => {
    const at = Array.from({ length: 32 }, (_, k) => Math.round((k + (k % 2 ? 1 / 3 : 0)) * s16) + 2400);
    const g = groove(onsets(clicks(at, 4.2), SR), SR, bpm, 2400, 2);
    expect(g.onsets).toBe(32);
    expect(g.per_bar).toEqual([16, 16]);
    expect(Math.abs(g.swing! - 1 / 3)).toBeLessThan(0.02);
    expect(g.on_grid).toBeCloseTo(0.5, 2);
  });
});

describe('compare', () => {
  it('a signal against itself at −6 dB: gain +6, flat band deltas, tiny difference', () => {
    const r = rng(11);
    const a = stereoOf(4, (i) => 0.3 * sine(220, 1)(i) + 0.05 * r(), (i) => 0.3 * sine(330, 1)(i) + 0.05 * r());
    const b = a.map((v) => v * 0.5);
    const c = compare(a, b, SR);
    expect(Math.abs(c.gain_match_db! - 6.02)).toBeLessThanOrEqual(0.1);
    for (const band of BANDS) expect(Math.abs(c.bands_delta_db[band.name]!)).toBeLessThanOrEqual(0.1);
    expect(c.crest_delta_db).toBe(0);
    expect(c.width_delta).toBe(0);
    expect(Math.abs(c.true_peak_delta_db!)).toBeLessThanOrEqual(0.1);
    expect(c.difference_db).toBeLessThan(-60);
    expect(compare(a, a, SR).difference_db).toBe(-120);
  });

  it('copes with different lengths and a brighter B', () => {
    const a = stereoOf(3, sine(200, 0.3));
    const b = stereoOf(2, (i) => sine(200, 0.3)(i) + sine(8000, 0.1)(i));
    const c = compare(a, b, SR);
    expect(c.bands_delta_db.air).toBeNull();
    expect(c.difference_db).toBeGreaterThan(-20);
  });
});

describe('pitch, chroma, key', () => {
  it('a 110 Hz saw is A2; a 440 Hz sine is A4', () => {
    const saw = new Float32Array(SR).map((_, i) => 0.5 * (2 * ((i * 110) / SR - Math.floor((i * 110) / SR + 0.5))));
    const p = pitch(saw, SR);
    expect(p.note).toBe('A2');
    expect(Math.abs(p.hz! - 110)).toBeLessThan(0.3);
    expect(p.confidence).toBeGreaterThan(0.9);
    const s = pitch(new Float32Array(SR).map((_, i) => sine(440, 0.5)(i)), SR);
    expect(s.note).toBe('A4');
    expect(Math.abs(s.midi! - 69)).toBeLessThan(0.02);
    expect(pitch(new Float32Array(SR), SR)).toEqual({ hz: null, midi: null, note: null, confidence: 0 });
  });

  it('chroma of a C major triad peaks at C, E and G', () => {
    const hz = [261.63, 329.63, 392.0];
    const mono = new Float32Array(SR * 2).map((_, i) => hz.reduce((s, f) => s + sine(f, 0.2)(i), 0));
    const c = chroma(mono, SR);
    const top = c.map((v, i) => [v, i] as const).sort((x, y) => y[0] - x[0]).slice(0, 3).map(([, i]) => i).sort((x, y) => x - y);
    expect(top).toEqual([0, 4, 7]);
    expect(Math.max(...c)).toBe(1);
  });

  it('key of a C major scale is C major; with A weighted it is A minor', () => {
    expect(keyOf([1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1]).key).toBe('C major');
    expect(keyOf([0.6, 0, 0.4, 0, 0.7, 0.4, 0, 0.4, 0, 1, 0, 0.4]).key).toBe('A minor');
    expect(keyOf(new Array(12).fill(0))).toEqual({ key: 'none', confidence: 0 });
  });
});

describe('assessment of real signals', () => {
  it('states technical facts plainly, and stays quiet about ordinary values', () => {
    const hot = loudness(stereoOf(5, (i) => 1.1 * sine(SR / 4, 1, Math.PI / 4)(i)), SR);
    const a = assess({ loudness: hot, stereo: stereo(stereoOf(5, sine(100, 0.5), (i) => -sine(100, 0.5)(i))), seconds: 5 });
    const tp = a.readings.find((r) => /^true peak \+\d\.\d dBTP: it clips/.test(r.text));
    expect(tp?.stance).toBe('technical');
    expect(tp!.confidence).toBeGreaterThanOrEqual(0.9);
    expect(a.readings.some((r) => r.stance === 'technical' && /cancels in mono \(−120\.0 dB\)/.test(r.text))).toBe(true);
    const r = rng(5);
    const plain = stereoOf(4, () => r() * 0.1);
    expect(assess({ stereo: stereo(toStereoMono(plain)), seconds: 4 }).readings).toEqual([]);
  });
});

/** Copy the left channel to both sides. */
function toStereoMono(pcm: Float32Array): Float32Array {
  return pcm.map((_, i) => pcm[i - (i % 2)]!);
}

describe('png', () => {
  const pcm = stereoOf(2, (i) => sine(440, 0.3)(i) + sine(5000, 0.05)(i));

  it('encodes a valid PNG with the right IHDR and image data (compressed and stored)', async () => {
    const png = await spectrogramPng(pcm, SR, { marks: [{ frame: 0, label: '1' }, { frame: SR, label: '2' }] });
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const dv = new DataView(png.buffer, png.byteOffset);
    expect(String.fromCharCode(...png.subarray(12, 16))).toBe('IHDR');
    expect([dv.getUint32(16), dv.getUint32(20), png[24], png[25]]).toEqual([640, 240, 8, 2]);
    const idatLen = dv.getUint32(33);
    expect(String.fromCharCode(...png.subarray(37, 41))).toBe('IDAT');
    const raw = inflateSync(png.subarray(41, 41 + idatLen));
    expect(raw.length).toBe(240 * (1 + 3 * 640));
    for (let y = 0; y < 240; y++) expect(raw[y * (1 + 3 * 640)]).toBe(0);
    // The 440 Hz row is brighter than the 3 kHz row (nothing there).
    const rowOf = (hz: number): number => Math.round(239 * (1 - Math.log(hz / 30) / Math.log(16000 / 30)));
    const lum = (y: number): number => raw[y * 1921 + 1 + 3 * 320]! + raw[y * 1921 + 2 + 3 * 320]! + raw[y * 1921 + 3 + 3 * 320]!;
    expect(lum(rowOf(440))).toBeGreaterThan(lum(rowOf(3000)) + 200);

    const data = new Uint8Array(200_000).map((_, i) => (i * 31) & 255);
    expect(Buffer.from(inflateSync(await zlib(data, true))).equals(Buffer.from(data))).toBe(true);
    expect(Buffer.from(inflateSync(await zlib(data))).equals(Buffer.from(data))).toBe(true);
  });

  it('honours a custom size', async () => {
    const png = await spectrogramPng(pcm, SR, { width: 100, height: 50 });
    const dv = new DataView(png.buffer, png.byteOffset);
    expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([100, 50]);
  });

  it('toBase64 matches Buffer', () => {
    for (const n of [0, 1, 2, 3, 4, 5, 10_000]) {
      const b = new Uint8Array(n).map((_, i) => (i * 97 + 13) & 255);
      expect(toBase64(b)).toBe(Buffer.from(b).toString('base64'));
    }
  });
});

describe('performance', () => {
  it('loudness + spectrum + stereo of 30 s stereo is fast', () => {
    const r = rng(9);
    const pcm = stereoOf(30, (i) => 0.4 * sine(110, 1)(i) + 0.2 * r(), (i) => 0.4 * sine(165, 1)(i) + 0.2 * r());
    const t = performance.now();
    loudness(pcm, SR); spectrum(pcm, SR); stereo(pcm);
    const ms = performance.now() - t;
    console.log(`analysis of 30 s stereo: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(1500);
  });

  it('mono mixdown matches the engine', () => {
    expect([...toMono(new Float32Array([1, 0, 0.5, 0.5]))]).toEqual([0.5, 0.5]);
  });
});
