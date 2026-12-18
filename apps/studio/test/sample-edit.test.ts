import { describe, expect, it } from 'vitest';
import { applyEdits, snapTrimEdge, soundBounds, tidyRegion, zeroCrossing } from '../src/sample-edit.ts';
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

  it('snaps a trim edge within its bounds, even if a closer crossing is outside them', () => {
    const pcm = Float32Array.from({ length: 60 }, (_, i) => i >= 20 && i < 40 ? -1 : 1);
    expect(snapTrimEdge(pcm, 12, 0, 30)).toBe(10);
    expect(snapTrimEdge(pcm, 12, 11, 30)).toBe(20);
    expect(snapTrimEdge(pcm, 12, 11, 19)).toBe(12);
    expect(snapTrimEdge(pcm, 10, 0, 30)).toBe(10);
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

  it('pitch-shifts a sustained tone keeping its length and its sustain to the end', async () => {
    // 1.5 s of a steady A3 (220 Hz, a few harmonics), no fades.
    const n = Math.round(SR * 1.5), src = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const s = 0.4 * (Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.sin(2 * Math.PI * 440 * t) + 0.25 * Math.sin(2 * Math.PI * 660 * t));
      src[i * 2] = src[i * 2 + 1] = s;
    }
    const rmsDb = (m: Float32Array, a: number, b: number) => { let e = 0; for (let i = a; i < b; i++) e += m[i]! ** 2; return 10 * Math.log10(e / (b - a)); };
    const last = (m: Float32Array) => rmsDb(m, m.length - Math.round(SR * 0.3), m.length);
    const mono0 = toMono(src), f0 = pitch(mono0, SR).hz!;
    for (const st of [5, -5]) {
      const out = await applyEdits(src, { pitch_semis: st });
      const m = toMono(out);
      expect(Math.abs(m.length - n) / n).toBeLessThan(0.01);
      expect(Math.abs(last(m) - last(mono0))).toBeLessThan(3);
      const f = pitch(m, SR).hz!;
      expect(Math.abs(f / f0 / Math.pow(2, st / 12) - 1)).toBeLessThan(0.01);
    }
  });
});
