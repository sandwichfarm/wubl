import { describe, expect, it } from 'vitest';
import { characterise, distance } from '../src/analysis/sample.ts';
import { tempoEstimate } from '../src/analysis/audio.ts';
import { drumLoop, hat, kick, rng, snare, SR, tone } from './fixtures-samples.ts';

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

  it('a drum loop states how sure its tempo is; loose hits are less sure (#75)', () => {
    const t = characterise(drumLoop(120));
    expect(t.bpm_confidence).not.toBeNull();
    expect(t.bpm_confidence!).toBeGreaterThanOrEqual(0.7);
    // Onsets on a grid against onsets at random: same count, far less agreement.
    const beat = (60 / 120) * SR;
    const even = Array.from({ length: 16 }, (_, i) => ({ frame: Math.round((i * beat) / 2) }));
    const r = rng(7);
    const loose = Array.from({ length: 16 }, () => ({ frame: Math.round(r() * 8 * beat) })).sort((a, b) => a.frame - b.frame);
    const a = tempoEstimate(even, SR)!, b = tempoEstimate(loose, SR)!;
    expect(a.bpm).toBe(120);
    expect(a.confidence).toBeGreaterThanOrEqual(0.9);
    expect(b.confidence).toBeLessThan(a.confidence * 0.6);
    expect(characterise(kick()).bpm_confidence).toBeNull();
  });

  it('a loop\'s attack is its first hit\'s, not the climb to the loudest hit (#75)', () => {
    // A pad under the beat keeps the envelope above −20 dB between hits, and the loudest hit is the last one: the old
    // measure walked back from it across the whole loop.
    const loop = drumLoop(120);
    const pad = tone(110, loop.length / 2 / SR, { amp: 0.6 });
    const n = loop.length;
    const mix = new Float32Array(n);
    for (let i = 0; i < n; i++) mix[i] = loop[i]! + (pad[i] ?? 0);
    const last = Math.round(7 * (60 / 120) * SR) * 2;
    for (let i = last; i < Math.min(n, last + 2 * 4800); i++) mix[i] = mix[i]! * 1.3;
    const t = characterise(mix);
    // The old measure read 3500 ms here.
    expect(t.attack_ms).toBeLessThanOrEqual(40);
    expect(t.peak_ms).toBeGreaterThan(3000);
    // A one-shot: attack and time to peak agree.
    const k = characterise(kick());
    expect(Math.abs(k.peak_ms - k.attack_ms)).toBeLessThanOrEqual(10);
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
