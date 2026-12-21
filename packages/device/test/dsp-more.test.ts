import { describe, expect, it } from 'vitest';
import {
  AllpassDelay, Allpass1, Biquad, Convolver, Crossover, EnvelopeFollower, Fft, Grains, Ladder, Lfo, Oversampler, Pluck,
  SamplePlayer, Wavetable, compressorGain, dbToGain, detectPitch, gainToDb, hermite, makeImpulse, sincKernel, syncHz,
} from '../src/dsp-more.ts';

const SR = 48000;
const sine = (hz: number, n: number, amp = 1, sr = SR) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr));
const rms = (x: ArrayLike<number>, from = 0) => { let s = 0; for (let i = from; i < x.length; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, x.length - from)); };
/** Steady-state gain in dB of a per-sample processor at `hz`. */
const gainAt = (f: (x: number) => number, hz: number, sr = SR) => {
  const x = sine(hz, sr / 2, 0.5, sr), y = x.map((v) => f(v));
  return gainToDb(rms(y, sr / 4) / rms(x, sr / 4));
};

describe('Biquad', () => {
  it('matches its own response() at measured frequencies', () => {
    for (const [type, f, q, g] of [['lowpass', 1000, 0.707, 0], ['highpass', 200, 0.707, 0], ['peak', 2000, 1.5, 9], ['lowshelf', 150, 0.707, -6], ['highshelf', 6000, 0.707, 4], ['notch', 1000, 4, 0]] as const) {
      for (const hz of [100, 1000, 5000]) {
        const m = new Biquad(SR, type, f, q, g), p = new Biquad(SR, type, f, q, g);
        const measured = gainAt((x) => p.process(x), hz);
        if (m.response(hz) > -60) expect(measured, `${type} @ ${hz}`).toBeCloseTo(m.response(hz), 0);
      }
    }
  });
  it('lowpass is −3 dB at the cutoff and a peak is +gain at its centre', () => {
    expect(new Biquad(SR, 'lowpass', 1000).response(1000)).toBeCloseTo(-3.01, 1);
    expect(new Biquad(SR, 'peak', 2000, 1, 6).response(2000)).toBeCloseTo(6, 3);
    expect(new Biquad(SR, 'allpass', 1000, 1).response(300)).toBeCloseTo(0, 6);
  });
});

describe('Crossover', () => {
  it('sums flat (Linkwitz–Riley)', () => {
    for (const hz of [60, 200, 800, 5000]) {
      const c = new Crossover(SR, 200);
      expect(gainAt((x) => { c.process(x); return c.low + c.high; }, hz)).toBeCloseTo(0, 1);
    }
  });
  it('splits: the low band is down 24 dB an octave and a bit above', () => {
    const c = new Crossover(SR, 200);
    expect(gainAt((x) => { c.process(x); return c.low; }, 800)).toBeLessThan(-24);
  });
});

describe('Ladder', () => {
  it('passes lows, cuts 24 dB/oct above the cutoff, and stays bounded at full resonance', () => {
    const a = new Ladder(SR); a.set(1000, 0);
    expect(gainAt((x) => a.process(x * 0.2) / 0.2, 100)).toBeGreaterThan(-1.5);
    const b = new Ladder(SR); b.set(1000, 0);
    expect(gainAt((x) => b.process(x * 0.2) / 0.2, 8000)).toBeLessThan(-30);
    const c = new Ladder(SR); c.set(800, 1);
    let peak = 0; for (let i = 0; i < SR; i++) { const y = c.process(i === 0 ? 1 : 0); expect(Number.isFinite(y)).toBe(true); peak = Math.max(peak, Math.abs(y)); }
    expect(peak).toBeLessThan(10);
  });
});

describe('all-passes', () => {
  it('first-order all-pass is flat', () => {
    const a = new Allpass1(SR, 500);
    expect(gainAt((x) => a.process(x), 3000)).toBeCloseTo(0, 2);
  });
  it('Schroeder all-pass keeps energy', () => {
    const a = new AllpassDelay(113, 0.6);
    let e = 0; for (let i = 0; i < 20000; i++) { const y = a.process(i === 0 ? 1 : 0); e += y * y; }
    expect(e).toBeCloseTo(1, 3);
  });
});

describe('dynamics', () => {
  it('follows a step with the attack and release it was given', () => {
    const f = new EnvelopeFollower(SR, 10, 100);
    let n = 0; while (f.next(1) < 1 - 1 / Math.E) n++;
    expect(n / SR * 1000).toBeCloseTo(10, 0);
  });
  it('compressor curve: 4:1 above the knee, nothing below', () => {
    expect(compressorGain(-30, -20, 4)).toBe(0);
    expect(compressorGain(-8, -20, 4)).toBeCloseTo(-9, 6);
    expect(compressorGain(-20, -20, 4, 6)).toBeLessThan(0);
  });
  it('dB helpers round-trip', () => expect(gainToDb(dbToGain(-12.5))).toBeCloseTo(-12.5, 9));
});

describe('Oversampler', () => {
  it.each([2,4] as const)('matches a zero-stuffed %ix FIR sample for sample, including resets', factor => {
    const taps = 23, os = new Oversampler(factor, taps);
    const h = sincKernel(taps * factor - (factor - 1), .45 / factor);
    const up = new Float32Array(h.length), down = new Float32Array(h.length);
    const push = (buffer: Float32Array, x: number) => { buffer.copyWithin(1, 0); buffer[0] = x; };
    const dot = (buffer: Float32Array) => h.reduce((y, c, i) => y + c * buffer[i]!, 0);
    const shape = (x: number) => Math.tanh(x * 3 + .2);
    const expected: number[] = [], actual: number[] = [];
    for (let i = 0; i < 2048; i++) {
      if (i === 533) { os.reset(); up.fill(0); down.fill(0); }
      const input = Math.sin(i / 2.5) * .74 + Math.cos(i * 1.7) * .23;
      for (let phase = 0; phase < factor; phase++) {
        push(up, phase ? 0 : input * factor);
        push(down, shape(dot(up)));
      }
      expected.push(dot(down));
      actual.push(os.process(input, shape));
    }
    expect(actual).toEqual(expected);
  });

  it.each([8, 17, 31])('feeds a stateful curve all four phases in order with %i taps', taps => {
    const os = new Oversampler(4, taps);
    const h = sincKernel(taps * 4 - 3, 0.45 / 4);
    const input = new Float32Array(h.length);
    const expected: number[] = [], actual: number[] = [];
    let last = 0;
    for (let i = 0; i < 257; i++) {
      const x = Math.sin(i / 3) * .75;
      for (let phase = 0; phase < 4; phase++) {
        input.copyWithin(1, 0);
        input[0] = phase ? 0 : x * 4;
        expected.push(h.reduce((sum, c, k) => sum + c * input[k]!, 0));
      }
      os.process(x, sample => {
        actual.push(sample);
        const y = Math.tanh(sample - last);
        last = sample;
        return y;
      });
    }
    expect(actual).toEqual(expected);
  });

  it('is transparent for a linear function, after its latency', () => {
    const o = new Oversampler(4);
    expect(gainAt((x) => o.process(x, (v) => v), 1000)).toBeCloseTo(0, 1);
    const imp = Array.from({ length: 200 }, (_, i) => new Oversampler(2).process(0, (v) => v) + i * 0);
    expect(imp.every((v) => v === 0)).toBe(true);
    const p = new Oversampler(2); const y: number[] = []; for (let i = 0; i < 100; i++) y.push(p.process(i === 0 ? 1 : 0, (v) => v));
    const at = y.indexOf(Math.max(...y));
    expect(Math.abs(at - p.latency)).toBeLessThanOrEqual(1);
  });
  it('cuts the aliases of a hard clipper', () => {
    // 7 kHz clipped hard: its 5th harmonic (35 kHz) folds to 13 kHz at 48 kHz.
    const alias = (f: (x: number) => number) => {
      const x = sine(7000, SR, 0.9).map((v) => f(v * 3)), n = 4096, re = new Float64Array(n), im = new Float64Array(n);
      for (let i = 0; i < n; i++) re[i] = x[8000 + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
      new Fft(n).transform(re, im);
      const bin = Math.round((13000 / SR) * n); let m = 0;
      for (let k = bin - 2; k <= bin + 2; k++) m = Math.max(m, Math.hypot(re[k]!, im[k]!));
      return gainToDb(m);
    };
    const clip = (v: number) => Math.max(-1, Math.min(1, v));
    const o = new Oversampler(4);
    expect(alias((v) => o.process(v, clip))).toBeLessThan(alias(clip) - 15);
  });
});

describe('Fft', () => {
  it('finds a bin and inverts exactly', () => {
    const n = 1024, re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 10 * i) / n);
    const orig = Float64Array.from(re);
    const f = new Fft(n); f.transform(re, im);
    expect(Math.hypot(re[10]!, im[10]!)).toBeCloseTo(n / 2, 6);
    expect(Math.hypot(re[11]!, im[11]!)).toBeLessThan(1e-6);
    f.transform(re, im, true);
    for (let i = 0; i < n; i++) expect(re[i]).toBeCloseTo(orig[i]!, 6);
  });
  it('refuses sizes that are not powers of two', () => expect(() => new Fft(1000)).toThrow());
});

describe('Convolver', () => {
  it('equals direct convolution, delayed by its latency', () => {
    const ir = Float32Array.from({ length: 700 }, (_, i) => Math.exp(-i / 100) * Math.sin(i * 0.3));
    const x = Float32Array.from({ length: 3000 }, (_, i) => Math.sin(i * 0.05) + (i % 97 === 0 ? 1 : 0));
    const c = new Convolver(ir, 128);
    const y = Array.from({ length: x.length + c.latency }, (_, i) => c.process(x[i] ?? 0));
    for (let n = 0; n < x.length; n += 37) {
      let d = 0; for (let k = 0; k < ir.length && k <= n; k++) d += ir[k]! * x[n - k]!;
      expect(y[n + c.latency]).toBeCloseTo(d, 3);
    }
  });
  it('makes a deterministic unit-energy room', () => {
    const [l, r] = makeImpulse(SR, 1.2, { seed: 4 });
    const [l2] = makeImpulse(SR, 1.2, { seed: 4 });
    expect(l).toEqual(l2);
    expect(l).not.toEqual(r);
    expect(rms(l) * Math.sqrt(l.length)).toBeCloseTo(1, 4);
  });
});

describe('pitch', () => {
  it('detects a sawtooth-ish tone within a few cents, and refuses noise', () => {
    const x = Float32Array.from({ length: 4096 }, (_, i) => { const t = (i * 110) / SR; return 2 * (t - Math.floor(t)) - 1; });
    const p = detectPitch(x, SR)!;
    expect(1200 * Math.log2(p.hz / 110)).toBeLessThan(5);
    let s = 1; const noise = Float32Array.from({ length: 4096 }, () => { s = (s * 16807) % 2147483647; return s / 1073741823 - 1; });
    expect(detectPitch(noise, SR)).toBeNull();
  });
});

describe('playback', () => {
  it('hermite passes through its points', () => { expect(hermite(0, 1, 2, 3, 0)).toBe(1); expect(hermite(0, 1, 2, 3, 0.5)).toBeCloseTo(1.5, 9); });
  it('a sample player at rate 2 plays an octave up and stops at the end', () => {
    const n = 4800, pcm = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) pcm[i * 2] = pcm[i * 2 + 1] = Math.sin((2 * Math.PI * 200 * i) / SR);
    const p = new SamplePlayer(); p.play(pcm, 2);
    const out = new Float32Array(2400); for (let i = 0; i < 2400; i++) out[i] = p.next()[0];
    expect(detectPitch(out, SR)!.hz).toBeCloseTo(400, 0);
    p.next(); expect(p.playing).toBe(false);
  });
  it('grains are seeded and fill the output', () => {
    const pcm = new Float32Array(SR * 2).map((_, i) => Math.sin(i * 0.01));
    const run = () => { const g = new Grains(SR, pcm, 32, 9); g.position = 0.5; return Float32Array.from({ length: SR / 2 }, () => g.next()[0]); };
    const a = run(), b = run();
    expect(a).toEqual(b);
    expect(rms(a, SR / 10)).toBeGreaterThan(0.1);
  });
  it('a wavetable morphs between frames', () => {
    const N = 256, sn = Float32Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N)), sq = sn.map((v) => (v >= 0 ? 1 : -1));
    const at = (pos: number) => { const w = new Wavetable(SR, [sn, sq]); w.phase = 0.25; return w.next(0, pos); };
    expect(at(0)).toBeCloseTo(1, 3); expect(at(1)).toBe(1);
    const w = new Wavetable(SR, [sn, sq]); w.phase = 0.1;
    expect(w.next(0, 0.5)).toBeCloseTo((Math.sin(2 * Math.PI * 0.1) + 1) / 2, 2);
  });
});

describe('modulation and models', () => {
  it('a synced LFO lines up with the bar', () => {
    expect(syncHz(120, '1/4')).toBe(2);
    const l = new Lfo(SR, 2); l.sync(SR, 120, '1/1'); // 1 s at 120 bpm = half a bar
    expect(l.phase).toBeCloseTo(0.5, 9);
  });
  it('a plucked string is in tune and decays', () => {
    const p = new Pluck(SR); p.decay = 1; p.pluck(220);
    const out = Float32Array.from({ length: SR }, () => p.next());
    expect(Math.abs(1200 * Math.log2(detectPitch(out.subarray(2000, 8000), SR)!.hz / 220))).toBeLessThan(10);
    expect(rms(out.subarray(SR - 4800))).toBeLessThan(rms(out.subarray(0, 4800)) * 0.05);
  });
});
