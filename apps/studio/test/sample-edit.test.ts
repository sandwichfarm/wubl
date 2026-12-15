import { describe, expect, it } from 'vitest';
import { applyEdits, soundBounds, tidyRegion, zeroCrossing } from '../src/sample-edit.ts';
import { pitch } from '../src/analysis/audio.ts';
import { toMono } from '../src/analysis/dsp.ts';
import { kick, SR, tone } from './fixtures-samples.ts';

const peak = (p: Float32Array) => p.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('sample edits', () => {
  const lead = SR / 10, tail = SR / 5, body = Math.round(SR * 0.45);
  const padded = kick(50, 450, { lead, tail });

  it('soundBounds and tidyRegion find the sound inside padded silence', () => {
    const b = soundBounds(padded);
    expect(b.start).toBeGreaterThanOrEqual(lead);
    expect(b.start).toBeLessThanOrEqual(lead + 5);
    expect(b.end).toBeLessThanOrEqual(lead + body);
    expect(b.end).toBeGreaterThan(lead + body - SR * 0.1);
    const r = tidyRegion(padded, 0, padded.length >> 1, { silence: true });
    expect(r.start).toBeGreaterThan(lead - SR * 0.01);
    expect(r.start).toBeLessThanOrEqual(lead);
    expect(r.start + r.frames).toBeLessThan(lead + body + SR * 0.02);
  });

  it('zeroCrossing lands on a sign change', () => {
    const t = tone(220, 0.2);
    const z = zeroCrossing(t, 3000);
    expect(Math.abs(z - 3000)).toBeLessThanOrEqual(240);
    const m = (i: number) => t[i * 2]! + t[i * 2 + 1]!;
    expect(m(z) === 0 || Math.sign(m(z)) !== Math.sign(m(z - 1))).toBe(true);
  });

  it('fades start at silence; normalise sets the peak; reverse flips', async () => {
    const t = tone(220, 0.5);
    const f = await applyEdits(t, { fade_in_ms: 10, fade_out_ms: 10 });
    expect(f[0]).toBe(0);
    expect(f[1]).toBe(0);
    expect(Math.abs(f[f.length - 2]!)).toBeLessThan(0.01);
    const norm = await applyEdits(t, { normalize_db: -1 });
    expect(peak(norm)).toBeCloseTo(0.891, 3);
    const r = await applyEdits(t, { reverse: true });
    const fr = t.length >> 1;
    expect(r.length).toBe(t.length);
    expect(r[0]).toBe(t[(fr - 1) * 2]);
    expect(r[(fr - 1) * 2]).toBe(t[0]);
  });

  it('pitch_semis 12 keeps the length and doubles the pitch', async () => {
    const t = tone(220, 1, { cut: 3000 });
    const up = await applyEdits(t, { pitch_semis: 12 });
    expect(Math.abs((up.length >> 1) - (t.length >> 1)) / (t.length >> 1)).toBeLessThan(0.01);
    const a = pitch(toMono(t), SR), b = pitch(toMono(up), SR);
    expect(a.hz).toBeCloseTo(220, 0);
    expect(b.hz! / a.hz!).toBeGreaterThan(1.97);
    expect(b.hz! / a.hz!).toBeLessThan(2.03);
  });
});
