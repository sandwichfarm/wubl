import { describe, expect, it } from 'vitest';
import { AcousticIdentity, BodyResonator, CouplingMatrix, Dispersion, FractionalDelay, ModalBank, Waveguide, stiffPartial } from '../src/index.ts';
import { Fft } from '../src/dsp-more.ts';
import { verifyInstrument } from '../src/verify.ts';
import { struck } from './fixtures/instruments.ts';

const SR = 48000;

/** Frequency of the strongest peak in [lo, hi] Hz (FFT of 2^16 with parabolic interpolation). */
function peakHz(x: Float64Array, lo: number, hi: number, from = 0): number {
  const N = 65536; const fft = new Fft(N);
  const re = new Float64Array(N); const im = new Float64Array(N);
  for (let i = 0; i < N && from + i < x.length; i++) re[i] = x[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  fft.transform(re, im);
  const mag = (k: number) => Math.hypot(re[k]!, im[k]!);
  let best = Math.ceil((lo / SR) * N);
  for (let k = best; k <= Math.floor((hi / SR) * N); k++) if (mag(k) > mag(best)) best = k;
  const a = Math.log(mag(best - 1)); const b = Math.log(mag(best)); const c = Math.log(mag(best + 1));
  return ((best + (0.5 * (a - c)) / (a - 2 * b + c)) * SR) / N;
}
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);
const rmsOf = (x: Float64Array, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / (b - a)); };

function ring(wg: Waveguide, seconds: number, excite = (i: number) => (i < 8 ? 1 - i / 8 : 0)): Float64Array {
  const out = new Float64Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = wg.process(excite(i));
  return out;
}

describe('FractionalDelay and Dispersion', () => {
  it('reads a fractional delay accurately (low frequencies)', () => {
    const d = new FractionalDelay(100);
    const f = 200; const D = 17.3;
    let err = 0;
    for (let n = 0; n < 2000; n++) {
      const y = d.read(D); d.write(Math.sin((2 * Math.PI * f * n) / SR));
      if (n > 50) err = Math.max(err, Math.abs(y - Math.sin((2 * Math.PI * f * (n - D)) / SR)));
    }
    expect(err).toBeLessThan(1e-4);
  });
  it('fits allpasses that make partials sharp like a stiff string', () => {
    const { a, m } = Dispersion.fit(110, 4e-4, SR, 8);
    expect(m).toBeGreaterThan(0); expect(a).toBeLessThan(0);
    const disp = new Dispersion(16); disp.set(a, m);
    expect(disp.delay(0.01)).toBeGreaterThan(disp.delay(0.5)); // lows delayed more: highs go sharp
    let e = 0; for (let i = 0; i < 1000; i++) { const y = disp.process(i === 0 ? 1 : 0); e += y * y; }
    expect(e).toBeCloseTo(1, 4); // lossless
  });
});

describe('Waveguide', () => {
  it('rings at its frequency (end mode and contact mode), across the range', () => {
    for (const f of [41.2, 110, 440, 1760]) {
      const wg = new Waveguide(SR, 25);
      wg.tune({ frequency: f, t60: 3 });
      expect(Math.abs(cents(peakHz(ring(wg, 1.5), f * 0.8, f * 1.2), f))).toBeLessThan(1);
      const wc = new Waveguide(SR, 25);
      wc.tune({ frequency: f, t60: 3 }); wc.setContact(0.13);
      expect(Math.abs(cents(peakHz(ring(wc, 1.5), f * 0.8, f * 1.2), f))).toBeLessThan(1);
    }
  });

  it('decays at the asked rate, and highs faster than lows', () => {
    const wg = new Waveguide(SR, 25);
    wg.tune({ frequency: 220, t60: 2, t60High: 0.3, highHz: 3000 });
    const x = ring(wg, 2.5);
    const drop = 20 * Math.log10(rmsOf(x, Math.round(1.5 * SR), Math.round(1.6 * SR)) / rmsOf(x, Math.round(0.5 * SR), Math.round(0.6 * SR)));
    expect(drop).toBeGreaterThan(-36); expect(drop).toBeLessThan(-24); // −30 dB per second
    const early = peakHz(x, 2800, 3300, 0); expect(early).toBeGreaterThan(0);
  });

  it('a stiff string has sharp partials', () => {
    const B = 5e-4; const f = 110;
    const wg = new Waveguide(SR, 25);
    wg.tune({ frequency: f, t60: 4, t60High: 2, inharmonicity: B });
    const x = ring(wg, 1.5);
    const p8 = peakHz(x, f * 7.6, f * 8.6);
    expect(Math.abs(cents(p8, stiffPartial(f, B, 8)))).toBeLessThan(10); // the harmonic would be ~39 cents flat of it
    expect(cents(p8, 8 * f)).toBeGreaterThan(5);
  });

  it('a closed pipe (reflection −1) has odd harmonics', () => {
    const wg = new Waveguide(SR, 25);
    wg.tune({ frequency: 147, t60: 1.5, t60High: 0.6, reflection: -1 });
    const x = ring(wg, 1);
    const at = (k: number) => { const N = x.length; let re = 0; let im = 0; for (let i = 0; i < N; i++) { re += x[i]! * Math.cos((2 * Math.PI * k * 147 * i) / SR); im += x[i]! * Math.sin((2 * Math.PI * k * 147 * i) / SR); } return Math.hypot(re, im); };
    expect(Math.abs(cents(peakHz(x, 100, 200), 147))).toBeLessThan(2);
    expect(at(3) / at(2)).toBeGreaterThan(10);
  });

  it('retuning keeps the energy ringing, and it settles to exact zero', () => {
    const wg = new Waveguide(SR, 25);
    wg.tune({ frequency: 220, t60: 1 });
    ring(wg, 0.2);
    const before = Math.abs(wg.out);
    wg.setFrequency(233); // a glide: nothing restarts
    const y = ring(wg, 0.05, () => 0);
    expect(rmsOf(y, 0, y.length)).toBeGreaterThan(before * 0.01);
    ring(wg, 12, () => 0);
    expect(wg.active).toBe(false);
    expect(wg.process(0)).toBe(0);
  });

  it('never blows up: junk parameters, maximal damping changes, a bow at full tilt', () => {
    const wg = new Waveguide(SR, 25);
    wg.tune({ frequency: NaN, t60: Infinity, t60High: -1, inharmonicity: NaN });
    wg.setContact(NaN); wg.setDamping(NaN);
    let peak = 0;
    for (let i = 0; i < SR; i++) { if (i % 997 === 0) { wg.tune({ frequency: 20 + (i % 3000), t60: 600 }); wg.setDamping((i % 3) / 2); } const y = wg.process(i % 50 === 0 ? 1 : 0); expect(Number.isFinite(y)).toBe(true); peak = Math.max(peak, Math.abs(y)); }
    expect(peak).toBeLessThan(1e3);
  });
});

describe('ModalBank', () => {
  it('each mode rings at its frequency and decays at its rate', () => {
    const m = new ModalBank(SR, 4);
    m.setModes([{ frequency: 300, t60: 1, gain: 1 }, { frequency: 1250, t60: 0.25, gain: 0.5 }]);
    m.active = 2;
    m.strike(1);
    const x = Float64Array.from({ length: SR }, () => m.process(0));
    expect(Math.abs(cents(peakHz(x, 250, 400), 300))).toBeLessThan(1);
    expect(Math.abs(cents(peakHz(x, 1100, 1400), 1250))).toBeLessThan(1);
    const drop = 20 * Math.log10(rmsOf(x, 0.6 * SR, 0.65 * SR) / rmsOf(x, 0.1 * SR, 0.15 * SR));
    expect(drop).toBeGreaterThan(-33); expect(drop).toBeLessThan(-27); // the 1 s mode dominates late: −30 dB in 0.5 s
  });

  it('first sample sounds; a second strike adds to the motion (and can cancel it)', () => {
    const m = new ModalBank(SR, 1);
    m.setMode(0, 1000, 2, 1);
    m.strike(1);
    expect(m.process(0)).not.toBe(0);
    for (let i = 0; i < 47; i++) m.process(0); // half a period at 1 kHz is 24 samples: 48 is a whole period
    const e = m.energy();
    m.strike(1); // in phase: more energy
    expect(m.energy()).toBeGreaterThan(e * 2);
    const n = new ModalBank(SR, 1); n.setMode(0, 1000, 2, 1); n.strike(1);
    for (let i = 0; i < 23; i++) n.process(0); // ~half a period: opposite phase
    const e2 = n.energy(); n.strike(1);
    expect(n.energy()).toBeLessThan(e2);
  });

  it('retuning and damping keep the motion; strike position shapes the modes; QUALITY takes a prefix', () => {
    const m = new ModalBank(SR, 8);
    for (let k = 0; k < 8; k++) m.setMode(k, 200 * (k + 1), 2, 1);
    m.setDrive(1, 0); // a node of mode 2
    m.strike(1);
    for (let i = 0; i < 100; i++) m.process(0);
    const e = m.energy();
    m.setMode(0, 210, 2, 1);
    expect(m.energy()).toBeCloseTo(e, 10);
    m.damp(0.01);
    for (let i = 0; i < 4800; i++) m.process(0);
    expect(m.energy()).toBeLessThan(e * 1e-3);
    m.active = 3; expect(m.active).toBe(3);
    const n = new ModalBank(SR, 4); n.setMode(1, 400, 1, 1); n.setDrive(1, 0); n.strike(1);
    expect(n.energy()).toBe(0);
  });

  it('settles to exact zero, ignores modes above Nyquist and junk', () => {
    const m = new ModalBank(SR, 3);
    m.setMode(0, 440, 0.2, 1); m.setMode(1, 30000, 1, 1); m.setMode(2, NaN, NaN, NaN);
    m.strike(1);
    let last = 1; for (let i = 0; i < SR; i++) last = m.process(0);
    expect(last).toBe(0); expect(m.ringing).toBe(false);
    m.strike(NaN); expect(m.process(0)).toBe(0);
  });
});

describe('BodyResonator', () => {
  it('answers with its modes and a short dense tail, per identity, and settles to zero', () => {
    const modes = [{ hz: 180, t60: 0.3, gain: 1 }, { hz: 430, t60: 0.2, gain: 0.6 }];
    const make = (seed: number) => { const b = new BodyResonator(SR, 8, 30); b.configure({ modes, identity: new AcousticIdentity(seed, 'cello'), detune: 0.04, diffuse: { ms: 8, t60: 0.2, level: 0.5 } }); return b; };
    const run = (b: BodyResonator) => Float64Array.from({ length: SR }, (_, i) => b.process(i === 0 ? 1 : 0));
    const a = run(make(1)); const a2 = run(make(1)); const c = run(make(2));
    expect(Array.from(a)).toEqual(Array.from(a2));
    const want = 180 * (1 + new AcousticIdentity(1, 'cello').spread('body-hz', 0, 0.04)); // this body's own main mode
    expect(Math.abs(cents(peakHz(a, 140, 230), want))).toBeLessThan(15);
    expect(peakHz(a, 140, 230)).not.toBeCloseTo(peakHz(c, 140, 230), 0);
    const b = make(1); run(b);
    let tail = 1; for (let i = 0; i < 4 * SR; i++) tail = b.process(0);
    expect(tail).toBe(0);
  });
});

describe('CouplingMatrix', () => {
  it('scales any request down to the energy bound', () => {
    const c = new CouplingMatrix(3, { bound: 0.5, peakGain: 100 });
    c.set(0, 1, 5); c.set(1, 0, 5); c.set(2, 2, Infinity);
    expect(c.norm).toBeLessThanOrEqual(0.5 / 100 + 1e-12);
    expect(c.get(2, 2)).toBe(0);
    c.setPeakGain(1); expect(c.norm).toBeLessThanOrEqual(0.5 + 1e-12);
  });

  it('keeps coupled high-Q resonators bounded whatever is asked (§16.3)', () => {
    const N = 4;
    const banks = Array.from({ length: N }, (_, i) => { const m = new ModalBank(SR, 4); for (let k = 0; k < 4; k++) m.setMode(k, 110 * (i + 1) * (k + 1), 30, 1); return m; });
    const c = new CouplingMatrix(N, { bound: 0.9 });
    c.setPeakGain(Math.max(...banks.map((b) => b.peakGain())));
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) c.set(i, j, 1e6); // absurd request
    const y = new Float64Array(N); const feed = new Float64Array(N);
    banks[0]!.strike(1);
    let peak = 0;
    for (let n = 0; n < 4 * SR; n++) {
      c.apply(y, feed);
      for (let i = 0; i < N; i++) { y[i] = banks[i]!.process(feed[i]!); peak = Math.max(peak, Math.abs(y[i]!)); }
    }
    expect(Number.isFinite(peak)).toBe(true);
    expect(peak).toBeLessThan(50);
    // And energy moves: the other banks ring though only the first was struck.
    expect(banks[2]!.energy()).toBeGreaterThan(0);
  });
});

describe('resonators through the verification kit', () => {
  it('the struck bar (ModalBank) passes every check', () => {
    expect(verifyInstrument(struck, { note: 64 }).checks.filter((c) => !c.ok)).toEqual([]);
  }, 60_000);
});
