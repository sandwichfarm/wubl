import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { T1, bandCount, bandHz, definition, formantRatio } from '../src/device.ts';

const B = 512;
const SR = 48000;
type Sc = (frame: number) => number;

/**
 * Hold a chord for `blocks` blocks with `set` params applied first, feeding the
 * sidechain `sc(frame)` (mono, both sides) or none. Returns the left channel.
 */
function play(set: Record<string, number>, sc: Sc | null, blocks = 40, notes = [48, 55, 60]): Float32Array {
  const h = harness(definition);
  const out = new Float32Array(blocks * B);
  for (let b = 0; b < blocks; b++) {
    const evs: DeviceEvent[] = b === 0 ? [...Object.entries(set).map(([id, value]) => ({ t: 0, kind: 'param' as const, id, value })), ...notes.map((note) => ({ t: 0, kind: 'on' as const, note, vel: 0.9 }))] : [];
    const s = sc ? Float32Array.from({ length: B * 2 }, (_, i) => sc(b * B + (i >> 1))) : undefined;
    const pcm = h.render(evs, undefined, true, s);
    for (let i = 0; i < B; i++) out[b * B + i] = pcm[i * 2]!;
  }
  return out;
}
const rms = (x: ArrayLike<number>, from = 0, to = x.length): number => { let e = 0; for (let i = from; i < to; i++) e += x[i]! ** 2; return Math.sqrt(e / Math.max(1, to - from)); };
/** Deterministic white noise, a pure function of the frame (so both sides get the same sample), uniform in ±amp·√3 (rms `amp`). */
const white = (amp: number): Sc => (f) => { let x = (f + 1) * 374761393; x = Math.imul(x ^ (x >>> 13), 1274126177); x ^= x >>> 16; return ((x >>> 0) / 4294967296 - 0.5) * 2 * amp * Math.sqrt(3); };
const noise = (): Sc => white(0.23);
const sine = (hz: number, amp = 0.5): Sc => (f) => Math.sin((2 * Math.PI * hz * f) / SR) * amp;
/** Fraction of the signal's energy above `hz` (a one-pole split). */
function highShare(x: Float32Array, hz: number): number {
  const a = 1 - Math.exp((-2 * Math.PI * hz) / SR);
  let lp = 0; let hi = 0; let all = 0;
  for (const v of x) { lp += (v - lp) * a; hi += (v - lp) ** 2; all += v * v; }
  return hi / all;
}
function change(a: Float32Array, b: Float32Array): number {
  let d = 0; let e = 0;
  for (let i = 0; i < a.length; i++) { d += (a[i]! - b[i]!) ** 2; e += a[i]! ** 2 + b[i]! ** 2; }
  return d / e;
}

describe('vocoder mappings', () => {
  it('BANDS spans 4..32 bands, log-spaced 100 Hz..8 kHz', () => {
    expect(bandCount(0)).toBe(4);
    expect(bandCount(99)).toBe(32);
    expect(bandHz(0, 4)).toBeGreaterThan(100);
    expect(bandHz(31, 32)).toBeLessThan(8000);
    for (let k = 1; k < 16; k++) expect(bandHz(k, 16)).toBeGreaterThan(bandHz(k - 1, 16));
  });
  it('FORMANT is one octave either way, centred at 50', () => {
    expect(formantRatio(0)).toBeCloseTo(0.5, 6);
    expect(formantRatio(99)).toBeCloseTo(2, 6);
    expect(formantRatio(49.5)).toBeCloseTo(1, 6);
  });
});

describe('vocoder behaviour', () => {
  it('declares a sidechain', () => {
    expect(definition.sidechain).toBe(true);
    expect((harness(definition).out[0] as { sidechain?: boolean }).sidechain).toBe(true);
  });

  it('at MIX 99 it needs a modulator: silent keys without a sidechain, sound with one', () => {
    expect(rms(play({ mix: 99 }, null))).toBe(0);
    expect(rms(play({ mix: 99 }, noise()))).toBeGreaterThan(0.02);
  });

  it('below MIX 99 the keys sound without a sidechain (the carrier)', () => {
    expect(rms(play({}, null))).toBeGreaterThan(0.005);
  });

  it('never outputs the modulator on its own: no note, no sound, whatever the sidechain', () => {
    expect(rms(play({ mix: 99 }, noise(), 20, []))).toBe(0);
    expect(rms(play({ mix: 0 }, sine(300), 20, []))).toBe(0);
  });

  it('follows the modulator in time: loud bursts in, loud bursts out', () => {
    // 100 ms on, 100 ms off.
    const n = noise();
    const gated: Sc = (f) => (Math.floor(f / 4800) % 2 === 0 ? n(f) : 0);
    const x = play({ mix: 99 }, gated, 60);
    // On: from 20 ms in (the 2 ms attack has settled). Off: 60–100 ms after the modulator stops (a 30 ms release is −26 dB by 60 ms).
    const on = rms(x, 4800 * 2 + 960, 4800 * 3);
    const off = rms(x, 4800 * 3 + 2880, 4800 * 4);
    expect(on).toBeGreaterThan(0.05);
    expect(off).toBeLessThan(on * 0.15);
    // And it comes back with the next burst.
    expect(rms(x, 4800 * 4 + 960, 4800 * 5)).toBeGreaterThan(on * 0.7);
  });

  it('follows the modulator in frequency: a low modulator gives a darker output than a high one', () => {
    const lo = play({ mix: 99, wave: 0 }, sine(220));
    const hi = play({ mix: 99, wave: 0 }, sine(3500));
    expect(rms(lo)).toBeGreaterThan(0.005);
    expect(rms(hi)).toBeGreaterThan(0.005);
    expect(highShare(hi, 1500)).toBeGreaterThan(highShare(lo, 1500) + 0.3);
  });

  it('FORMANT shifts the output spectrum up and down', () => {
    const down = play({ mix: 99, wave: 40, formant: 0 }, noise());
    const up = play({ mix: 99, wave: 40, formant: 99 }, noise());
    expect(highShare(up, 1500)).toBeGreaterThan(highShare(down, 1500) * 1.3);
  });

  for (const id of T1) {
    it(`${id} audibly changes a held chord (with a modulator)`, () => {
      const lo = play({ [id]: 5 }, noise());
      const hi = play({ [id]: 95 }, noise());
      expect(rms(lo)).toBeGreaterThan(0.005);
      expect(rms(hi)).toBeGreaterThan(0.005);
      expect(change(lo, hi)).toBeGreaterThan(0.05);
    });
  }

  it('a speech-level modulator (rms 0.1) vocodes to about the carrier level, at any band count', () => {
    const carrierRms = rms(play({ mix: 0 }, null).subarray(6 * B));
    for (const bands of [0, 65, 99]) {
      const voc = rms(play({ mix: 99, bands }, white(0.1)).subarray(6 * B));
      expect(voc / carrierRms).toBeGreaterThan(0.6);
      expect(voc / carrierRms).toBeLessThan(1.4);
    }
  });

  it('stays bounded with a full-scale modulator and every band', () => {
    const x = play({ mix: 99, bands: 99, wave: 99 }, (f) => (f % 37 < 18 ? 1 : -1), 30, [36, 48, 55, 60, 64, 67]);
    for (const v of x) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('panic clears the analysis too: no leftover envelope on the next note', () => {
    const h = harness(definition);
    const loud = Float32Array.from({ length: B * 2 }, (_, i) => Math.sin(i * 0.2) * 0.8);
    h.render([{ t: 0, kind: 'param', id: 'mix', value: 99 }, { t: 0, kind: 'on', note: 60, vel: 1 }], undefined, true, loud);
    h.render([], undefined, true, loud);
    h.render([{ t: h.t, kind: 'panic' }]);
    // A note right after, with the sidechain gone: only stale follower state could make sound.
    const pcm = h.render([{ t: h.t, kind: 'on', note: 60, vel: 1 }]);
    expect(rms(pcm)).toBe(0);
  });

  it('changing BANDS mid-note is safe (finite, keeps sounding)', () => {
    const h = harness(definition);
    const n = noise();
    let last = new Float32Array(0);
    for (let b = 0; b < 30; b++) {
      const evs: DeviceEvent[] = b === 0 ? [{ t: 0, kind: 'on', note: 57, vel: 1 }] : b % 5 === 0 ? [{ t: h.t + 100, kind: 'param', id: 'bands', value: (b * 17) % 100 }] : [];
      last = h.render(evs, undefined, true, Float32Array.from({ length: B * 2 }, (_, i) => n(b * B + (i >> 1))));
      for (const v of last) expect(Number.isFinite(v)).toBe(true);
    }
    expect(rms(last)).toBeGreaterThan(0.005);
  });
});
