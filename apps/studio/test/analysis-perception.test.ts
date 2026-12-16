import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from '@wubl/engine';
import { maskingInTime, stereo, stereoBands, stereoByStem, widthStory } from '../src/analysis/audio.ts';
import { readSilence } from '../src/agent/tools-health.ts';

const SR = SAMPLE_RATE;
const sine = (hz: number, amp: number) => (i: number) => amp * Math.sin((2 * Math.PI * hz * i) / SR);
/** Interleaved stereo of a mono source through the mixer's balance pan law (L = min(1, 1 − p), R = min(1, 1 + p)). */
function panned(seconds: number, f: (i: number) => number, p = 0): Float32Array {
  const n = Math.round(seconds * SR), out = new Float32Array(n * 2), gl = Math.min(1, 1 - p), gr = Math.min(1, 1 + p);
  for (let i = 0; i < n; i++) { const x = f(i); out[i * 2] = x * gl; out[i * 2 + 1] = x * gr; }
  return out;
}
const mix = (...xs: Float32Array[]) => { const o = new Float32Array(xs[0]!.length); for (const x of xs) for (let i = 0; i < o.length; i++) o[i] = o[i]! + x[i]!; return o; };

describe('stereo by band and by track', () => {
  // The case from a session: two melodic tracks moved from ±15 % to ±65 % under a loud mono kick and bass.
  const low = panned(4, (i) => sine(55, 0.5)(i) + sine(110, 0.25)(i));
  const song = (p: number) => {
    const a = panned(4, (i) => sine(880, 0.06)(i) + sine(1320, 0.03)(i), -p), b = panned(4, (i) => sine(1046, 0.06)(i) + sine(1568, 0.03)(i), p);
    return { master: mix(low, a, b), stems: [{ name: '1 BASS', pcm: low }, { name: '2 KEYS', pcm: a }, { name: '3 LEAD', pcm: b }] };
  };
  const narrow = song(0.15), wide = song(0.65);

  it('full-band width barely moves, but the mid band shows the pan change', () => {
    const w0 = stereo(narrow.master).width!, w1 = stereo(wide.master).width!;
    expect(w1 - w0).toBeLessThan(0.03);
    const mid = (pcm: Float32Array) => stereoBands(pcm, SR).find((b) => b.band === 'mid')!.width!;
    expect(mid(wide.master) - mid(narrow.master)).toBeGreaterThan(0.15);
    expect(stereoBands(wide.master, SR).find((b) => b.band === 'bass')!.width).toBeLessThan(0.01);
  });

  it('says which tracks make the side energy and which hold the centre', () => {
    const img = stereoByStem(wide.stems);
    expect(img.find((i) => i.name === '1 BASS')!.side_share).toBe(0);
    expect(img.find((i) => i.name === '1 BASS')!.mid_share).toBeGreaterThan(0.8);
    expect(img[0]!.side_share + img[1]!.side_share).toBeCloseTo(1, 1);
    const story = widthStory(stereo(wide.master).width, stereoBands(wide.master, SR), img);
    expect(story).toMatch(/low end carries most of the energy/);
    expect(story).toMatch(/the centre held by 1 BASS/);
  });

  it('per-band correlation finds a band that cancels in mono', () => {
    const n = 2 * SR, out = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { const lo = sine(80, 0.3)(i), hi = sine(3000, 0.3)(i); out[i * 2] = lo + hi; out[i * 2 + 1] = lo - hi; }
    const bs = stereoBands(out, SR);
    expect(bs.find((b) => b.band === 'bass')!.correlation).toBeGreaterThan(0.95);
    expect(bs.find((b) => b.band === 'high_mid')!.correlation).toBeLessThan(-0.95);
    expect(bs.find((b) => b.band === 'high_mid')!.mono_loss_db).toBeLessThan(-40);
  });
});

describe('masking in time', () => {
  const beat = Math.round(SR / 2); // 120 BPM
  const kick = (i: number) => { const t = (i % beat) / SR; return 0.8 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * 55 * t); };
  // A bass at the kick's pitch, gated to 1/8 notes: on the beat (with the kick) or off it (between kicks).
  const bass = (offbeat: boolean) => (i: number) => { const ph = ((i + (offbeat ? beat / 2 : 0)) % beat) / beat; return ph < 0.45 ? 0.35 * Math.sin((2 * Math.PI * 58 * i) / SR) * Math.min(1, ph * 200) : 0; };
  const bounds = Array.from({ length: 5 }, (_, b) => b * beat * 4);
  const run = (offbeat: boolean) => maskingInTime([{ name: 'KICK', pcm: panned(8, kick) }, { name: 'BASS', pcm: panned(8, bass(offbeat)) }], SR, bounds, 8);

  it('a bass that starts with every kick masks more than one that plays between them', () => {
    const on = run(false).find((m) => m.band === 'bass' || m.band === 'sub');
    const off = run(true).find((m) => m.band === 'bass' || m.band === 'sub');
    expect(on).toBeDefined();
    expect(on!.attacks_together!).toBeGreaterThan(0.6);
    expect(on!.simultaneous).toBeGreaterThan(off?.simultaneous ?? 0);
    expect(on!.perceptual).toBeGreaterThan(off?.perceptual ?? 0);
  });

  it('a track well under another in its own main band is read as buried, not competing', () => {
    const lead = panned(6, (i) => sine(1000, 0.4)(i) + sine(1500, 0.2)(i));
    const pad = panned(6, (i) => sine(1200, 0.06)(i) + sine(800, 0.04)(i));
    const out = maskingInTime([{ name: 'LEAD', pcm: lead }, { name: 'PAD', pcm: pad }], SR, [0, 3 * SR, 6 * SR], 6);
    const m = out.find((x) => x.band === 'mid')!;
    expect(m.kind).toBe('buries');
    expect(m.louder).toBe('LEAD');
    expect(m.quieter).toBe('PAD');
    expect(m.why).toMatch(/PAD sits .* dB under LEAD/);
  });

  it('tracks that never sound at the same time do not mask', () => {
    const half = 2 * SR;
    const a = panned(4, (i) => (i < half ? sine(1000, 0.4)(i) : 0)), b = panned(4, (i) => (i >= half ? sine(1100, 0.4)(i) : 0));
    expect(maskingInTime([{ name: 'A', pcm: a }, { name: 'B', pcm: b }], SR, [0, half, 2 * half], 4)).toEqual([]);
  });
});

describe('module health: silence', () => {
  it('tells silent music from a silent renderer', () => {
    expect(readSilence(true, 0, 0, true).verdict).toBe('silent music');
    expect(readSilence(true, 12, 0, true).verdict).toBe('renderer silent');
    expect(readSilence(true, 12, 0.3, true).verdict).toBe('sounding');
    expect(readSilence(false, 12, 0, true).verdict).toBe('not running');
    expect(readSilence(true, 12, 0, false).verdict).toBe('cannot tell');
  });
});
