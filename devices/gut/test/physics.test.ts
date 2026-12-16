import { describe, expect, it, vi } from 'vitest';

// Spectral analysis over whole renders: generous time on a slow CI runner.
vi.setConfig({ testTimeout: 60_000 });
import { MODELS } from '../src/models.ts';
import { at, band, dB, fx, harmonic, lastReport, off, on, peakHz, play, rms } from './util.ts';

/** Quiet everything that is not the string itself, so a measurement sees one mechanism. */
const Q = { life: 0, sympathy: 0, squeak: 0, fret: 0, release: 0, contact: 0 };
const idx = (title: string): number => MODELS.findIndex((m) => m.title === title);
const STUDIO = idx('STUDIO FINGER');
const FOLK = idx('STEEL FOLK');
const hz = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);
const report = () => lastReport;

/** Harmonic levels (dB) 1..k of f in a window. */
const harmonics = (x: Float64Array, f: number, k = 12, from = at(0.05), n = at(0.4)): number[] => Array.from({ length: k }, (_, i) => harmonic(x, from, n, f, i + 1));
/** Upper harmonics (5..12) against the lowest two, in dB: brightness. */
function brightness(h: number[]): number {
  let lo = 0; let hi = 0;
  h.forEach((d, i) => { const p = Math.pow(10, d / 10); if (i < 2) lo += p; else if (i >= 4) hi += p; });
  return 10 * Math.log10(hi / lo);
}

describe('gut: the bass midrange (§10.14)', () => {
  // A 55 Hz note must say which note it is above 110 Hz: on a laptop speaker or through a high-pass the
  // harmonics carry the pitch. Measured as the share of energy between 110 and 550 Hz.
  for (const m of MODELS.filter((x) => x.family !== 'guitar')) {
    it(`A1 on ${m.title} carries its pitch above 110 Hz`, () => {
      const x = play([on(0, 33, 0.7), off(1.5, 33)], 1.2, { model: MODELS.indexOf(m) });
      const total = band(x, at(0.05), at(1), 20, 8000);
      const mid = band(x, at(0.05), at(1), 110, 550);
      expect(10 * Math.log10(mid / total)).toBeGreaterThan(-10);
      // And what is there is a 55 Hz series: the harmonics stand well clear of the spectrum between them.
      let at_ = 0; let between = 0;
      for (let k = 2; k <= 10; k++) { at_ += Math.pow(10, harmonic(x, at(0.1), at(0.6), 55, k) / 10); between += Math.pow(10, harmonic(x, at(0.1), at(0.6), 55, k + 0.5) / 10); }
      expect(10 * Math.log10(at_ / between)).toBeGreaterThan(15);
    });
  }
});

describe('gut: strings', () => {
  it('plays in tune on every string and position', () => {
    for (const [model, n] of [[STUDIO, 28], [STUDIO, 35], [STUDIO, 45], [idx('OLD UPRIGHT'), 33], [FOLK, 52], [FOLK, 64], [idx('CEDAR NYLON'), 76]] as const) {
      const x = play([on(0, n, 0.5)], 1.6, { ...Q, model });
      const f = peakHz(x, at(0.6), at(0.9), hz(n), 0.05);
      expect(Math.abs(1200 * Math.log2(f / hz(n)))).toBeLessThan(6);
    }
  });

  it('the plucking point notches the harmonics it sits on: nearer the neck, a lower harmonic', () => {
    // The deepest notch among harmonics 2–10 of an open A string, through the acoustic path.
    const notch = (pluck: number): number => {
      const h = harmonics(play([on(0, 33, 0.7)], 0.6, { ...Q, model: STUDIO, blend: -100, pluck }), 55, 11);
      for (let k = 2; k <= 10; k++) if (h[k - 1]! < h[k - 2]! - 8 && h[k - 1]! < h[k]! - 4) return k;
      return 99;
    };
    const bridge = notch(-100); const neck = notch(100);
    expect(neck).toBeLessThan(bridge);
    expect(neck).toBeLessThanOrEqual(4);
  });

  it('the same pitch on a thicker string, higher up the neck, is darker (string override, STR fx)', () => {
    const on1 = play([fx(0, 45, 'str', 1), on(0, 45, 0.7)], 0.6, { ...Q, model: STUDIO }); // G string, 2nd fret
    const on4 = play([fx(0, 45, 'str', 4), on(0, 45, 0.7)], 0.6, { ...Q, model: STUDIO }); // E string, 17th fret
    expect(brightness(harmonics(on1, 110))).toBeGreaterThan(brightness(harmonics(on4, 110)) + 6);
  });

  it('velocity changes the sound, not only the level: a harder pluck is brighter', () => {
    for (const [model, n] of [[FOLK, 45], [STUDIO, 33]] as const) {
      const soft = harmonics(play([on(0, n, 0.2)], 0.6, { ...Q, model }), hz(n));
      const hard = harmonics(play([on(0, n, 0.9)], 0.6, { ...Q, model }), hz(n));
      expect(brightness(hard)).toBeGreaterThan(brightness(soft) + 1.5);
    }
  });

  it('flatwounds and old strings lose their highs; rounds and steel keep them', () => {
    const late = (s: Record<string, number>) => brightness(harmonics(play([on(0, 45, 0.7)], 1.6, { ...Q, model: STUDIO, ...s }), 110, 12, at(1.2), at(0.3)));
    const flat = late({ material: 3 }); const round = late({ material: 4 }); const steel = late({ material: 5 }); const old = late({ material: 4, strage: 100 });
    expect(round).toBeGreaterThan(flat + 10);
    expect(steel).toBeGreaterThan(flat + 10);
    expect(round).toBeGreaterThan(old + 10);
  });

  it('a pickup hears where it sits: nearer the bridge, more upper harmonics', () => {
    const b = (pupos: number) => brightness(harmonics(play([on(0, 45, 0.7)], 0.6, { ...Q, model: STUDIO, pickup: 3, blend: 100, pupos }), 110));
    expect(b(100)).toBeGreaterThan(b(-100) + 2);
  });
});

describe('gut: technique (§10.10)', () => {
  it('reads an overlap within reach as a slide, and the pitch travels between the notes', () => {
    const x = play([on(0, 35, 0.7), on(0.5, 40, 0.7), off(0.52, 35), off(1.4, 40)], 1.5, { ...Q, model: STUDIO });
    expect(report()).toContainEqual(expect.objectContaining({ kind: 'inferred', detail: expect.stringMatching(/slide to E2/) }));
    const before = peakHz(x, at(0.1), at(0.35), hz(35), 0.05);
    const during = peakHz(x, at(0.52), 1536, 72, 0.15);
    const after = peakHz(x, at(0.8), at(0.5), hz(40), 0.05);
    expect(Math.abs(1200 * Math.log2(before / hz(35)))).toBeLessThan(10);
    expect(Math.abs(1200 * Math.log2(after / hz(40)))).toBeLessThan(10);
    expect(during).toBeGreaterThan(hz(35) * 1.04);
    expect(during).toBeLessThan(hz(40) * 0.99);
  });

  it('reads a close overlap as a hammer-on, without a new pluck (no attack)', () => {
    const ham = play([on(0, 35, 0.7), on(0.5, 37, 0.7), off(0.52, 35)], 0.8, { ...Q, model: STUDIO });
    expect(report()).toContainEqual(expect.objectContaining({ detail: expect.stringMatching(/hammer-on to C#2/) }));
    const pluck = play([on(0, 35, 0.7), off(0.45, 35), on(0.5, 37, 0.7)], 0.8, { ...Q, model: STUDIO, legato: 0 });
    // The hammered note is quieter than the plucked one right after it starts.
    expect(dB(rms(ham, at(0.5), at(0.56)))).toBeLessThan(dB(rms(pluck, at(0.5), at(0.56))) - 2);
    expect(peakHz(ham, at(0.55), at(0.25), hz(37), 0.05)).toBeCloseTo(hz(37), 0);
  });

  it('plays an explicit hammer-on (ART HAM) without overlap while the string still rings', () => {
    play([on(0, 35, 0.7), off(0.3, 35), fx(0.35, 37, 'art', 10), on(0.35, 37, 0.7)], 0.6, { ...Q, model: STUDIO });
    expect(report().some((e) => e.kind === 'inferred' && /overlap/.test(e.detail))).toBe(false);
    expect(report().some((e) => /no ringing string/.test(e.detail))).toBe(false);
  });

  it('a release mutes the string over milliseconds (no click), and MUTE shortens a held note', () => {
    const x = play([on(0, 33, 0.7), off(0.5, 33)], 1, { ...Q, model: STUDIO });
    const before = dB(rms(x, at(0.45), at(0.5)));
    expect(dB(rms(x, at(0.5), at(0.505)))).toBeGreaterThan(before - 10);
    expect(dB(rms(x, at(0.65), at(0.7)))).toBeLessThan(before - 25);
    const open = play([on(0, 33, 0.7)], 1.5, { ...Q, model: STUDIO });
    const muted = play([on(0, 33, 0.7)], 1.5, { ...Q, model: STUDIO, mute: 100 });
    const decay = (y: Float64Array) => dB(rms(y, at(0.05), at(0.15))) - dB(rms(y, at(1), at(1.4)));
    expect(decay(muted)).toBeGreaterThan(decay(open) + 30);
  });

  it('palm and dead notes are shorter than a finger pluck', () => {
    const tail = (art: number) => dB(rms(play([fx(0, 33, 'art', art), on(0, 33, 0.7)], 1, { ...Q, model: STUDIO }), at(0.6), at(0.9)));
    expect(tail(8)).toBeLessThan(tail(1) - 10); // PLM
    expect(tail(13)).toBeLessThan(tail(8)); // DED
  });

  it('slap and pop are brighter than a finger pluck', () => {
    // The highs of a slap are the string striking the frets: FRET on.
    const b = (art: number) => {
      const x = play([fx(0, 33, 'art', art), on(0, 33, 0.7)], 0.6, { ...Q, fret: 50, model: STUDIO });
      return 10 * Math.log10(band(x, 0, at(0.3), 1000, 5000) / band(x, 0, at(0.3), 30, 5000));
    };
    expect(b(6)).toBeGreaterThan(b(1) + 3);
    expect(b(7)).toBeGreaterThan(b(1) + 3);
  });
});

describe('gut: the hand (§10.4, §10.11)', () => {
  it('strums: a down-strum reaches the high string last, an up-strum first', () => {
    // E2 on the low string and A#4 on the high one (not a harmonic of E2), STRUM 100 ms.
    const hi = (dir: number) => {
      const x = play([on(0, 40, 0.7), on(0, 70, 0.7)], 0.3, { ...Q, model: FOLK, strum: 100, dir });
      return 10 * Math.log10(band(x, 0, at(0.06), 455, 480));
    };
    const down = hi(1);
    expect(hi(2)).toBeGreaterThan(down + 15);
    expect(report()).toContainEqual(expect.objectContaining({ detail: expect.stringMatching(/up-strum over 2 strings in 100 ms/) }));
  });

  it('a four-string bass has four strings: FREE plays a fifth note as written and reports it; HUMAN fixes it', () => {
    play([28, 33, 38, 43, 45].map((n) => on(0, n, 0.6)), 0.3, { ...Q, model: STUDIO });
    expect(report()).toContainEqual(expect.objectContaining({ kind: 'infeasible', detail: expect.stringMatching(/no free string/) }));
    play([28, 33, 38, 43, 45].map((n) => on(0, n, 0.6)), 0.3, { ...Q, model: STUDIO, performer: 2 });
    expect(report()).toContainEqual(expect.objectContaining({ kind: 'adjusted', mode: 'HUMAN' }));
    play([28, 33, 38, 43, 45].map((n) => on(0, n, 0.6)), 0.3, { ...Q, model: STUDIO, strings: 1 });
    expect(report().filter((e) => e.kind !== 'inferred')).toEqual([]);
  });

  it('reports an impossible guitar voicing instead of rewriting it (FREE), and revoices it as a player would (HUMAN)', () => {
    // E2 and F2 together: only the low E string reaches either.
    const free = play([on(0, 40, 0.6), on(0, 41, 0.6)], 0.5, { ...Q, model: FOLK });
    expect(report()).toContainEqual(expect.objectContaining({ kind: 'infeasible', detail: expect.stringMatching(/no free string for/) }));
    // As written: both pitches sound.
    expect(harmonic(free, at(0.1), at(0.35), hz(40), 1)).toBeGreaterThan(harmonic(free, at(0.1), at(0.35), hz(41), 1) - 20);
    play([on(0, 40, 0.6), on(0, 41, 0.6)], 0.5, { ...Q, model: FOLK, performer: 2 });
    expect(report()).toContainEqual(expect.objectContaining({ kind: 'adjusted', detail: expect.stringMatching(/octave up/) }));
  });

  it('a hand shift squeaks on a wound string; a string change in place does not', () => {
    const noise = (a: number, b: number) => {
      const ev = [on(0, a, 0.6), off(0.3, a), fx(0.4, b, 'str', 4), on(0.4, b, 0.6), off(0.6, b)];
      const x = play(ev, 0.8, { ...Q, model: STUDIO, squeak: 100 });
      const y = play(ev, 0.8, { ...Q, model: STUDIO });
      let d = 0; for (let i = at(0.38); i < at(0.45); i++) d += (x[i]! - y[i]!) ** 2;
      return d;
    };
    expect(noise(29, 41)).toBeGreaterThan(0); // 1st fret to 13th on the E string
    expect(noise(29, 41)).toBeGreaterThan(noise(29, 31) * 100); // 1st to 3rd: no shift
  });
});
