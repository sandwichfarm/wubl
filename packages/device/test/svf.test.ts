import { expect, it } from 'vitest';
import { Svf } from '../src/dsp.ts';

it.each([44100, 48000, 96000])('matches full SVF low-pass samples at %d Hz', rate => {
  const full = new Svf(rate), lowpass = new Svf(rate);
  for (let i = 0; i < 1024; i++) {
    if (i % 16 === 0) {
      const cutoff = 30 + (i * 2031) % 50000;
      const resonance = (i * 17 % 100) / 100;
      full.set(cutoff, resonance);
      lowpass.set(cutoff, resonance);
    }
    if (i === 731) {
      full.reset();
      lowpass.reset();
    }
    const input = i === 0 ? -0 : i < 384 ? Math.sin(i * 0.17) : 0;
    full.process(input);
    expect(lowpass.processLowpass(input)).toBe(full.lp);
  }

  // Both entry points advance the same state, including when a caller switches to all outputs.
  full.process(0.25);
  lowpass.process(0.25);
  expect([lowpass.lp, lowpass.bp, lowpass.hp]).toEqual([full.lp, full.bp, full.hp]);
});
