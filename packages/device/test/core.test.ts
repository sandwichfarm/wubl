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

  it('sends noteFx in hello and calls noteFx before noteOn at the same sample', () => {
    const calls: string[] = [];
    const def: DeviceDefinition = {
      ...sine,
      noteFx: [{ id: 'slide', name: 'SLD', min: 0, max: 1, default: 0 }],
      create(env) {
        const p = sine.create(env);
        return {
          ...p,
          noteFx(note, id, v) { calls.push(`fx ${note} ${id} ${v}`); },
          noteOn(note, vel) { calls.push(`on ${note}`); p.noteOn?.(note, vel); },
          param(id, v) { if (id === 'level' && v !== 0.5) calls.push(`param ${id} ${v}`); p.param?.(id, v); },
        };
      },
    };
    const h = harness(def);
    expect(h.out[0]).toMatchObject({ noteFx: [{ id: 'slide' }] });
    h.render([
      { t: 10, kind: 'param', id: 'level', value: 0.8 },
      { t: 10, kind: 'fx', note: 60, id: 'slide', value: 1 },
      { t: 10, kind: 'fx', note: 60, id: 'undeclared', value: 1 },
      { t: 10, kind: 'on', note: 60, vel: 1 },
    ]);
    expect(calls).toEqual(['param level 0.8', 'fx 60 slide 1', 'on 60']);
    expect(checkDevice(def).checks.filter((c) => !c.ok)).toEqual([]);
    expect(checkDevice(def).checks.some((c) => c.name.includes('note fx'))).toBe(true);
  });

  it('omits noteFx from hello when none are declared', () => {
    expect('noteFx' in (harness(sine).out[0] as object)).toBe(false);
  });
});
