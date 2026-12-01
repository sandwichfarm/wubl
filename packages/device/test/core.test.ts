import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '../src/conformance.ts';
import type { DeviceDefinition } from '../src/core.ts';
import { Adsr, Osc, midiToHz } from '../src/dsp.ts';

/** A minimal mono sine instrument: the smallest device that passes conformance. */
const sine: DeviceDefinition = {
  name: 'sine',
  role: 'instrument',
  params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.5 }],
  pages: [{ name: 'MAIN', params: ['level'] }],
  create({ sampleRate }) {
    const osc = new Osc();
    const env = new Adsr(sampleRate);
    env.attack = 0;
    let freq = 440; let level = 0.5; let vel = 0;
    return {
      noteOn(n, v) { freq = midiToHz(n); vel = v; osc.phase = 0.25; env.gate(true); },
      noteOff() { env.gate(false); },
      panic() { env.kill(); },
      param(id, v) { if (id === 'level') level = v; },
      render(out, off, frames) {
        for (let i = 0; i < frames; i++) {
          if (!env.active) continue;
          const s = osc.next(freq, sampleRate, 3) * env.next() * vel * level;
          out[(off + i) * 2] = s; out[(off + i) * 2 + 1] = s;
        }
      },
    };
  },
};

const gain: DeviceDefinition = {
  name: 'gain', role: 'effect',
  params: [{ id: 'g', name: 'GAIN', min: 0, max: 2, default: 0.5 }],
  pages: [{ name: 'MAIN', params: ['g'] }],
  create() {
    let g = 0.5;
    return {
      param(id, v) { if (id === 'g') g = v; },
      render(out, off, frames, ctx) {
        for (let i = 0; i < frames * 2; i++) out[off * 2 + i] = (ctx.input?.[off * 2 + i] ?? 0) * g;
      },
    };
  },
};

describe('device core', () => {
  it('a minimal instrument passes conformance', () => {
    const r = checkDevice(sine);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('a minimal effect passes conformance', () => {
    const r = checkDevice(gain);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('applies a param event at its exact sample', () => {
    const h = harness(gain);
    const x = new Float32Array(1024).fill(1);
    const pcm = h.render([{ t: 100, kind: 'param', id: 'g', value: 2 }], x);
    expect(pcm[99 * 2]).toBe(0.5);
    expect(pcm[100 * 2]).toBe(2);
  });

  it('round-trips state', () => {
    const h = harness(sine);
    h.core.handle({ type: 'state.set', state: { params: { level: 0.9 } } });
    h.core.handle({ type: 'state.get', id: 's1' });
    const st = h.out[h.out.length - 1];
    expect(st).toMatchObject({ type: 'state', id: 's1', state: { params: { level: 0.9 } } });
  });
});
