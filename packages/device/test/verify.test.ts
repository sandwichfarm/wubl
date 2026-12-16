import { describe, expect, it } from 'vitest';
import type { DeviceDefinition, DeviceProcessor } from '../src/core.ts';
import { midiToHz } from '../src/dsp.ts';
import { ModalBank, Noise } from '../src/index.ts';
import {
  character, characterDistance, checkBlockSizes, checkClockOrigin, checkDeterminism, checkIdleSilence, checkMemory, checkStability,
  checkStableVariation, checkStateRoundTrip, checkVelocityCharacter, renderDevice, verifyInstrument,
} from '../src/verify.ts';
import { struck } from './fixtures/instruments.ts';

/**
 * A small modal instrument with switchable flaws: each check of the kit must fail on exactly the flaw it
 * exists to catch. `flaw` picks one; with none it passes everything.
 */
type Flaw = 'none' | 'random' | 'per-block' | 'clock' | 'volume' | 'reset' | 'hiss' | 'counter' | 'nan' | 'forgets';
function flawed(flaw: Flaw): DeviceDefinition {
  return {
    name: `flawed-${flaw}`, role: 'instrument',
    params: [{ id: 'tone', name: 'TONE', min: 0, max: 1, default: 0.5 }, { id: 'id', name: 'ID', min: 0, max: 99, default: 7, step: 1 }],
    pages: [{ name: 'MAIN', params: ['tone', 'id'] }],
    create({ sampleRate: sr }) {
      const voices = Array.from({ length: 4 }, () => ({ note: -1, bank: new ModalBank(sr, 6), kick: 0 }));
      let count = 0; let frame = 0; let tone = 0.5; let id = 7; let gain = 1;
      const rnd = new Noise(99);
      const proc: DeviceProcessor = {
        at(f) { frame = f; },
        noteOn(n, vel) {
          count++;
          if (id === 7) id = 8 + (n % 5); // the instrument settles on its first note: state the shell must save
          const v = voices.find((x) => x.note === n) ?? voices.reduce((a, b) => (a.bank.energy() <= b.bank.energy() ? a : b));
          if (flaw === 'reset' || v.note !== n) v.bank.clear();
          v.note = n;
          let det = 0;
          if (flaw === 'random') det = Math.random() * 0.01;
          if (flaw === 'counter') det = rnd.next() * 0.01 + count * 0;
          if (flaw === 'clock') det = (frame % 997) * 1e-5;
          const f = midiToHz(n) * (1 + det);
          for (let k = 0; k < 6; k++) v.bank.setMode(k, f * (k + 1) * (1 + 0.002 * k * k), 1.2 / (1 + k), 1 / (k + 1));
          // Velocity as an instruction: brighter when harder. The 'volume' flaw only scales the level.
          for (let k = 0; k < 6; k++) v.bank.setDrive(k, flaw === 'volume' ? 1 : Math.pow(vel, 1 - k / 6) * (0.5 + tone));
          v.kick = flaw === 'volume' ? vel : 1;
          v.bank.strike(v.kick);
        },
        param(pid, val) { if (pid === 'tone') tone = val; if (pid === 'id') id = val; if (flaw === 'per-block') gain = 1; },
        panic() { for (const v of voices) { v.bank.clear(); v.note = -1; } },
        render(out, off, frames) {
          if (flaw === 'per-block') gain = 0.5 + 0.5 * Math.min(1, frames / 512);
          for (let i = 0; i < frames; i++) {
            let y = 0;
            for (const v of voices) y += v.bank.process(0);
            if (flaw === 'hiss') y += 1e-5 * rnd.next();
            if (flaw === 'nan') y = y / (1 - tone); // blows up at TONE's maximum
            y *= gain * (1 + id * 0.001);
            out[(off + i) * 2] = y * 0.2; out[(off + i) * 2 + 1] = y * 0.2;
          }
        },
        getState: () => ({ id }),
        setState(s) { if (flaw !== 'forgets') id = (s as { id: number }).id; },
      };
      return proc;
    },
  };
}

describe('verification kit', () => {
  it('a clean device passes every check', () => {
    const r = verifyInstrument(flawed('none'));
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('determinism catches Math.random', () => { expect(checkDeterminism(flawed('random')).ok).toBe(false); });
  it('block-size independence catches per-render-call control', () => {
    expect(checkBlockSizes(flawed('per-block')).ok).toBe(false);
    expect(checkBlockSizes(flawed('none')).ok).toBe(true);
  });
  it('clock-origin independence catches a device keyed to the absolute frame', () => {
    expect(checkClockOrigin(flawed('clock')).ok).toBe(false);
    expect(checkClockOrigin(flawed('none')).ok).toBe(true);
  });
  it('velocity character catches velocity as a volume control', () => {
    const bad = checkVelocityCharacter(flawed('volume'));
    expect(bad.ok).toBe(false);
    expect(bad.metrics!['total 0.2-0.9']).toBeLessThan(0.2);
    expect(checkVelocityCharacter(flawed('none')).ok).toBe(true);
  });
  it('memory catches a note that restarts from an initial condition', () => {
    expect(checkMemory(flawed('reset')).ok).toBe(false);
    expect(checkMemory(flawed('none')).ok).toBe(true);
  });
  it('idle silence catches a constant hiss', () => {
    const r = checkIdleSilence(flawed('hiss'));
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/no events/);
  });
  it('stable variation catches variation drawn from a running sequence', () => {
    const r = checkStableVariation(flawed('counter'));
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/removed/);
    expect(checkStableVariation(flawed('none')).ok).toBe(true);
  });
  it('stability catches non-finite output under extreme input', () => {
    const r = checkStability(flawed('nan'), { rounds: 3 });
    expect(r.ok).toBe(false);
  });
  it('state round trip catches a device that forgets its state', () => {
    expect(checkStateRoundTrip(flawed('forgets')).ok).toBe(false);
    expect(checkStateRoundTrip(flawed('none')).ok).toBe(true);
  });

  it('renders the same passage at any block size through the protocol', () => {
    const evs = [{ t: 100, kind: 'on' as const, note: 60, vel: 0.7 }];
    const a = renderDevice(struck, evs, { seconds: 0.5 });
    const b = renderDevice(struck, evs, { seconds: 0.5, blocks: [1, 3, 1000] });
    expect(Array.from(b.L)).toEqual(Array.from(a.L));
    expect(a.L[99]).toBe(0);
    expect(a.L[100]).not.toBe(0);
  });

  it('character distance is zero for one sound and grows with real differences', () => {
    const x = new Float64Array(48000).map((_, i) => Math.sin(i * 0.05) * Math.exp(-i / 9000));
    const y = x.map((v, i) => v + 0.3 * Math.sin(i * 0.6) * Math.exp(-i / 2000));
    const cx = character(x, 48000); const cy = character(y, 48000);
    expect(characterDistance(cx, cx).total).toBe(0);
    expect(characterDistance(cx, character(x.map((v) => v * 0.1), 48000)).total).toBeLessThan(1e-6); // loudness-matched
    expect(characterDistance(cx, cy).spectral).toBeGreaterThan(1);
  });
});
