import { describe, expect, it } from 'vitest';
import { characterise, distance } from '../src/analysis/sample.ts';
import { drumLoop, hat, kick, snare, SR, tone } from './fixtures-samples.ts';

describe('characterise (synthetic samples with known answers)', () => {
  it('a 50 Hz kick is a dark, punchy kick near 50 Hz', () => {
    const t = characterise(kick(50));
    expect(t.category).toBe('kick');
    expect(t.kind).toBe('one-shot');
    expect(t.fundamental_hz).toBeGreaterThanOrEqual(45);
    expect(t.fundamental_hz).toBeLessThanOrEqual(65);
    expect(t.character).toEqual(expect.arrayContaining(['punchy', 'dark']));
  });

  it('noise hits: a hat and a snare', () => {
    expect(characterise(hat()).category).toBe('hat');
    expect(characterise(snare()).category).toBe('snare');
  });

  it('a 55 Hz saw is a bass on A1, in tune', () => {
    const t = characterise(tone(55, 1.5));
    expect(t.category).toBe('bass');
    expect(t.root).toBe(33);
    expect(t.root_note).toBe('A1');
    expect(Math.abs(t.cents!)).toBeLessThanOrEqual(5);
    expect(t.pitch_source).toBe('yin');
  });

  it('a 440 Hz tone is A4 (69)', () => {
    const t = characterise(tone(440, 0.8));
    expect(t.root).toBe(69);
    expect(Math.abs(t.cents!)).toBeLessThanOrEqual(5);
  });

  it('a slow swell is a soft pad (or at least sustained)', () => {
    const t = characterise(tone(220, 4, { attack: 800 }));
    expect(t.category === 'pad' || t.kind === 'sustained').toBe(true);
    expect(t.character).toContain('soft');
    expect(t.transient).toBeLessThan(0.3);
  });

  it('a 120 BPM drum loop is a loop at 120', () => {
    const t = characterise(drumLoop(120));
    expect(t.kind).toBe('loop');
    expect(t.bpm).toBeGreaterThanOrEqual(119);
    expect(t.bpm).toBeLessThanOrEqual(121);
    expect(t.category).toBe('drum-loop');
  });

  it('hiss under a tone reads as dusty; the same tone without it does not', () => {
    const dusty = characterise(tone(220, 2, { noise: 0.03, cut: 3000 }));
    const clean = characterise(tone(220, 2, { cut: 3000 }));
    expect(dusty.character).toContain('dusty');
    expect(dusty.noise_floor).toBeGreaterThan(0.35);
    expect(clean.character).not.toContain('dusty');
    expect(clean.noise_floor).toBeLessThan(0.1);
  });

  it('measures lead and tail silence', () => {
    const t = characterise(kick(50, 450, { lead: SR / 10, tail: SR / 5 }));
    expect(t.lead_silence_ms).toBeGreaterThanOrEqual(95);
    expect(t.lead_silence_ms).toBeLessThanOrEqual(105);
    expect(t.tail_silence_ms).toBeGreaterThanOrEqual(190);
    expect(t.tail_silence_ms).toBeLessThanOrEqual(260);
    expect(characterise(kick(50)).lead_silence_ms).toBe(0);
  });

  it('two kicks are closer to each other than a kick is to a hat', () => {
    const k50 = characterise(kick(50)).vector, k60 = characterise(kick(60)).vector, h = characterise(hat()).vector;
    expect(distance(k50, k50)).toBe(0);
    expect(distance(k50, k60)).toBeLessThan(distance(k50, h));
  });
});
