import { describe, expect, it } from 'vitest';
import { B, SR, checkDevice, harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

function play(events: DeviceEvent[], blocks: number, set: Record<string, number> = {}, sampleRate: number = SR) {
  const h = harness(definition);
  if (sampleRate !== SR) h.core.handle({ type: 'configure', sampleRate, blockFrames: B, encoding: 'f32' });
  if (Object.keys(set).length) h.core.handle({ type: 'state.set', state: { params: set } });
  const L: number[] = []; const R: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const pcm = h.render(events.filter((e) => e.t >= b * B && e.t < (b + 1) * B));
    for (let i = 0; i < B; i++) { L.push(pcm[i * 2]!); R.push(pcm[i * 2 + 1]!); }
  }
  return { L, R };
}
const rms = (a: number[], from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += a[i]! * a[i]!; return Math.sqrt(s / (to - from)); };
/** Mean zero-crossing rate → rough pitch in Hz (for a bright tone, use a sine patch). */
const pitch = (a: number[], from: number, to: number) => { let c = 0; for (let i = from; i < to - 1; i++) if ((a[i]! < 0) !== (a[i + 1]! < 0)) c++; return (c / 2) * (48000 / (to - from)); };
const SINE = { wave1: 3, wave2: 3, detune: 0, sub: 0, noise: 0, osc2: 0, cutoff: 18000, envamt: 0, keytrk: 0, drive: 0, spread: 0, rel: 5 };

describe('poly', () => {
  it('passes conformance (default patch)', () => {
    const r = checkDevice(definition);
    console.log(`poly ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it.each([44100, SR, 96000])('resumes the sub oscillator in phase when its level rises at %i Hz', sampleRate => {
    const mute = 1103;
    const from = 2371;
    const gain = (value: number): DeviceEvent[] => [
      { t: 13, kind: 'on', note: 53, vel: 1 },
      { t: mute, kind: 'param', id: 'sub', value },
      { t: from, kind: 'param', id: 'sub', value: 80 },
    ];
    const patch = { ...SINE, osc1: 0, sub: 25 };
    const silent = play(gain(0), 8, patch, sampleRate);
    // Nonzero gain below Float32 range still computes every square wave sample.
    const running = play(gain(1e-60), 8, patch, sampleRate);
    expect(rms(silent.L, 0, mute)).toBeGreaterThan(0.01);
    expect(rms(silent.L, mute + B, from)).toBe(0);
    expect(rms(silent.L, from, from + 512)).toBeGreaterThan(0.01);
    expect(silent.L.slice(from)).toEqual(running.L.slice(from));
    expect(silent.R.slice(from)).toEqual(running.R.slice(from));
  });

  it.each([
    { id: 'detune', value: 37, osc1: 100, osc2: 0 },
    { id: 'detune', value: 37, osc1: 0, osc2: 100 },
    { id: 'tune2', value: 12, osc1: 0, osc2: 100 },
  ])('applies $id to both unison voices at the next control tick with OSC1 at $osc1 and OSC2 at $osc2', ({ id, value, osc1, osc2 }) => {
    // At full spread, each stereo channel hears one oscillator from the pair.
    const patch = { unison:1, wave1:0, wave2:2, spread:100, osc1, osc2, sub:0, noise:0 };
    for (const sampleRate of [44100, SR, 96000]) {
      const changeAt = (t: number) => play([
        { t:0, kind:'on', note:50, vel:0.8 },
        { t, kind:'param', id, value },
      ], 1, patch, sampleRate);
      const onTick = changeAt(128);
      expect(changeAt(125)).toEqual(onTick);
      const later = changeAt(129);
      for (const side of ['L','R'] as const) {
        expect(later[side].slice(0,128)).toEqual(onTick[side].slice(0,128));
        // The phase step at 128 affects the waveform by sample 129.
        expect(later[side][129]).not.toBe(onTick[side][129]);
      }
    }
  });

  it('passes conformance with unison on (worst case)', () => {
    const worst: Record<string, number> = { unison: 1, noise: 50, res: 90 };
    const uni = { ...definition, params: definition.params.map((p) => (p.id in worst ? { ...p, default: worst[p.id]! } : p)) };
    const r = checkDevice(uni);
    console.log(`poly+unison ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('hello hygiene: OSC/MIX/FILTER/ENV/AMP/MOD pages, short uppercase names, all params paged', () => {
    expect(definition.pages.map((p) => p.name)).toEqual(['OSC', 'MIX', 'FILTER', 'ENV', 'AMP', 'MOD']);
    const paged = new Set(definition.pages.flatMap((p) => p.params));
    for (const p of definition.params) { expect(p.name.length).toBeLessThanOrEqual(8); expect(p.name).toBe(p.name.toUpperCase()); expect(paged.has(p.id)).toBe(true); }
    expect(definition.pages[2]!.params[0]).toBe('cutoff');
  });

  it('plays the right pitch', () => {
    const { L } = play([{ t: 0, kind: 'on', note: 69, vel: 1 }], 40, SINE);
    expect(pitch(L, 4800, 19200)).toBeCloseTo(440, -1);
  });

  it('bends one held note, shapes the filter and amplitude, and resets expression on a new strike', () => {
    const on = { t: 0, kind: 'on', note: 69, vel: 0.6 } as const;
    const expression = (bend: number, slide = 0, pressure = 0, note = 69): DeviceEvent =>
      ({ t: 4800, kind: 'data', data: { action: 'expression', note, bend, slide, pressure } });
    const bent = play([on, expression(12), { t: 19200, kind: 'off', note: 69 }, { ...on, t: 21000 }], 80, SINE);
    expect(pitch(bent.L, 9600, 19200)).toBeCloseTo(880, -1);
    expect(pitch(bent.L, 28800, 38400)).toBeCloseTo(440, -1);
    const level = (e: DeviceEvent) => rms(play([on, e], 40, { ...SINE, cutoff: 440 }).L, 9600, 19200);
    const plain = level(expression(0));
    expect(level(expression(0, 0, 1))).toBeGreaterThan(plain * 1.3);
    expect(level(expression(0, -1))).toBeLessThan(plain / 2);
    expect(level(expression(12, 1, 1, 68))).toBe(plain);
    expect(level(expression(NaN, 1, 1))).toBe(plain);
  });

  it('note-off releases to silence; sustain holds while gated', () => {
    const { L } = play([{ t: 0, kind: 'on', note: 60, vel: 1 }, { t: 24000, kind: 'off', note: 60 }], 120, { rel: 100 });
    expect(rms(L, 19200, 24000)).toBeGreaterThan(0.02);
    expect(rms(L, L.length - B, L.length)).toBe(0);
  });

  it('cutoff darkens; velocity is louder', () => {
    const bright = play([{ t: 0, kind: 'on', note: 48, vel: 1 }], 20, { cutoff: 12000, envamt: 0 });
    const dark = play([{ t: 0, kind: 'on', note: 48, vel: 1 }], 20, { cutoff: 200, envamt: 0 });
    // Brightness: energy of the first difference (a crude high-pass) relative to the signal.
    const hf = (a: number[]) => { let d = 0; let e = 0; for (let i = 4800; i < 9600; i++) { d += (a[i + 1]! - a[i]!) ** 2; e += a[i]! ** 2; } return d / e; };
    expect(hf(bright.L)).toBeGreaterThan(hf(dark.L) * 10);
    const soft = play([{ t: 0, kind: 'on', note: 60, vel: 0.2 }], 20);
    const hard = play([{ t: 0, kind: 'on', note: 60, vel: 1 }], 20);
    expect(rms(hard.L, 4800, 9600)).toBeGreaterThan(rms(soft.L, 4800, 9600) * 1.8);
  });

  it('glide slides from the last note', () => {
    const evs: DeviceEvent[] = [{ t: 0, kind: 'on', note: 57, vel: 1 }, { t: 9600, kind: 'off', note: 57 }, { t: 9600, kind: 'on', note: 69, vel: 1 }];
    const { L } = play(evs, 80, { ...SINE, glide: 400 });
    expect(pitch(L, 9600, 10600)).toBeLessThan(330);
    expect(pitch(L, 31200, 40800)).toBeCloseTo(440, -1);
    const snap = play(evs, 30, { ...SINE, glide: 1 });
    expect(pitch(snap.L, 9800, 12200)).toBeCloseTo(440, -1);
  });

  it('spread widens; spread 0 is mono', () => {
    const wide = play([{ t: 0, kind: 'on', note: 60, vel: 1 }], 10, { spread: 100, unison: 1 });
    const mono = play([{ t: 0, kind: 'on', note: 60, vel: 1 }], 10, { spread: 0, unison: 1 });
    expect(mono.L).toEqual(mono.R);
    expect(wide.L.some((v, i) => Math.abs(v - wide.R[i]!) > 1e-2)).toBe(true);
  });

  it('every waveform plays, and steals a voice when more than 8 notes are held', () => {
    for (const w of [0, 1, 2, 3]) {
      const { L } = play([{ t: 0, kind: 'on', note: 60, vel: 1 }], 8, { wave1: w, wave2: w });
      expect(rms(L, 2400, 4000)).toBeGreaterThan(0.01);
    }
    const many: DeviceEvent[] = Array.from({ length: 12 }, (_, i) => ({ t: i, kind: 'on' as const, note: 48 + i, vel: 1 }));
    const { L } = play(many, 20);
    for (const v of L) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });
});
