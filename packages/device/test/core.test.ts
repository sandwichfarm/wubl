import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '../src/conformance.ts';
import { createDeviceCore } from '../src/core.ts';
import { checkHello, decodePcm, encodePcm } from '@wubl/protocol';
import type { DeviceDefinition } from '../src/core.ts';
import type { DeviceToShell } from '@wubl/protocol';
import { Adsr, Osc, midiToHz } from '../src/dsp.ts';

const edge = (phase: number, step: number) => {
  if (phase < step) { const x = phase / step; return x + x - x * x - 1; }
  if (phase > 1 - step) { const x = (phase - 1) / step; return x * x + x + x + 1; }
  return 0;
};

it('preserves phase and waveform samples with a precomputed phase increment', () => {
  const hz = new Osc(), step = new Osc(), lead = new Osc();
  for (const rate of [44100,48000,96000]) for (const start of [-0.125,0,0.499,0.99,1.25]) {
    hz.phase = step.phase = lead.phase = start;
    for (let i=0; i<128; i++) {
      const pitch = [440,221.397,11944,51000][(i >> 3) % 4]!;
      const cycles = pitch / rate, shape = (i >> 1) % 4;
      const t = hz.phase;
      const value = hz.next(pitch, rate, shape);
      const stepped = step.nextStep(cycles, shape);
      if (shape === 0) {
        expect(lead.nextSaw(cycles)).toBe(2 * t - 1 - edge(t, cycles));
        expect(stepped).toBe(2 * t - 1 - edge(t, cycles));
      } else lead.advance(cycles);
      expect(stepped).toBe(value);
      expect(step.phase).toBe(t + cycles >= 1 ? t + cycles - 1 : t + cycles);
      expect(lead.phase).toBe(hz.phase);
    }
  }
});

it('keeps square-wave edge correction identical at wraps, extreme pitches and nonstandard phases', () => {
  const osc = new Osc();
  for (const hz of [20, 440, 15999, 51000]) for (const t of [-1.25, 0, .49, .5, .99, 1, 1.1, 1.5, 2.6]) {
    osc.phase = t;
    const dt = hz / 48000;
    const expected = (t < .5 ? 1 : -1) + edge(t, dt) - edge((t + .5) % 1, dt);
    expect(osc.next(hz, 48000, 1)).toBe(expected);
  }
});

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

describe('envelope automation', () => {
  it.each([44100, 48000, 96000])('uses each new coefficient on the first affected sample at %i Hz', (sr) => {
    const env = new Adsr(sr);
    env.gate(true);
    const step = 1 / Math.max(1, 0.005 * sr);
    expect(env.next()).toBe(step);
    env.attack = 0.001;
    expect(env.next()).toBe(step + 1 / Math.max(1, 0.001 * sr));
    env.attack = 0;
    expect(env.next()).toBe(1);
    expect(env.stage).toBe(2);
    const multiplier = (t: number) => Math.exp(-6.9 / Math.max(1, t * sr));
    let value = 1;
    for (const t of [0.2, 0.4, 0.001, 0.8]) {
      env.decay = t;
      value = env.sustain + (value - env.sustain) * multiplier(t);
      expect(env.next()).toBe(value);
    }
    env.gate(false);
    for (const t of [0.3, 0.01, 0.5, 0.25]) {
      env.release = t;
      value *= multiplier(t);
      expect(env.next()).toBe(value);
    }
    env.kill();
    expect(env.next()).toBe(0);
    expect([env.attack, env.decay, env.release]).toEqual([0, 0.8, 0.25]);
  });
});

describe('device core', () => {
  it('sends fresh zeroed f32 blocks, retains earlier blocks, and falls back to f32 for unknown encodings', () => {
    const sent: DeviceToShell[] = [];
    const def: DeviceDefinition = {
      name: 'ownership', role: 'instrument', params: [], pages: [],
      create: () => ({ render(out, off) { out[off * 2] = 0.75; } }),
    };
    const core = createDeviceCore(def, (m) => sent.push(m));
    core.handle({ type: 'configure', sampleRate: 48000, blockFrames: 4, encoding: 'unknown' });
    core.handle({ type: 'render', t0: 0, frames: 4, events: [], bpm: 120, playing: true });
    core.handle({ type: 'render', t0: 4, frames: 2, events: [], bpm: 120, playing: true });

    const blocks = sent.filter((m) => m.type === 'block');
    expect(blocks).toHaveLength(2);
    const first = blocks[0]!.pcm as Float32Array;
    const second = blocks[1]!.pcm as Float32Array;
    expect(first).toBeInstanceOf(Float32Array);
    expect(second).toBeInstanceOf(Float32Array);
    expect(first).not.toBe(second);
    expect(Array.from(first)).toEqual([0.75, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(second)).toEqual([0.75, 0, 0, 0]);
    expect(blocks.map((m) => m.frames)).toEqual([4, 2]);
  });

  it('reuses zeroed scratch only for synchronous frame clones and replaces detached storage', () => {
    const rendered: Float32Array[] = [];
    const snapshots: Float32Array[] = [];
    const core = createDeviceCore({
      name:'frame', role:'instrument', params:[], pages:[],
      create: () => ({ render(out) {
        expect(out.every(x => x === 0)).toBe(true);
        rendered.push(out);
        out[0] = rendered.length / 8;
      } }),
    }, m => {
      if (m.type !== 'block') return;
      const pcm = m.pcm as Float32Array<ArrayBuffer>;
      snapshots.push(structuredClone(pcm, { transfer:snapshots.length === 1 ? [pcm.buffer] : [] }));
    }, () => 0, 'cloned-on-send');
    core.handle({ type:'configure', sampleRate:48000, blockFrames:4, encoding:'f32' });
    for (const t0 of [0,4,8,12]) {
      core.handle({ type:'render', t0, frames:t0 === 12 ? 2 : 4, events:[], bpm:120, playing:true });
    }
    expect(rendered[1]).toBe(rendered[0]);
    expect(rendered[2]).not.toBe(rendered[1]);
    expect(snapshots.map(p => [p.length, p[0]])).toEqual([[8,0.125],[8,0.25],[8,0.375],[4,0.5]]);
  });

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

/** A sidechain test instrument: a gated DC level multiplied by the sidechain's left channel (a ring modulator). */
const ring: DeviceDefinition = {
  name: 'ring', role: 'instrument', sidechain: true,
  params: [], pages: [],
  create() {
    let on = false;
    return {
      noteOn() { on = true; },
      noteOff() { on = false; },
      panic() { on = false; },
      render(out, off, frames, ctx) {
        if (!on) return;
        for (let i = 0; i < frames; i++) {
          const m = ctx.sidechain ? ctx.sidechain[(off + i) * 2]! : 0;
          // A small floor keeps a note audible without a sidechain (as a vocoder's MIX does).
          out[(off + i) * 2] = 0.1 + m * 0.5; out[(off + i) * 2 + 1] = 0.1 + m * 0.5;
        }
      },
    };
  },
};

describe('sidechain (protocol 0.3)', () => {
  const ramp = () => Float32Array.from({ length: 1024 }, (_, i) => (i >> 1) / 512);

  it('declares sidechain in hello only when the definition asks', () => {
    expect((harness(ring).out[0] as { sidechain?: boolean }).sidechain).toBe(true);
    expect('sidechain' in (harness(sine).out[0] as object)).toBe(false);
  });

  it('declares latency in hello only when the definition has some, and the hello checks', () => {
    const h = harness({ ...ring, latency: 64 }).out[0] as { latency?: number };
    expect(h.latency).toBe(64);
    expect(typeof checkHello(h)).toBe('object');
    expect('latency' in (harness(sine).out[0] as object)).toBe(false);
    expect('latency' in (harness({ ...sine, latency: 0 }).out[0] as object)).toBe(false);
  });

  it('delivers the sidechain to the processor, indexed like out, across split spans', () => {
    const h = harness(ring);
    // The note-on at frame 100 splits the block into two spans: the sidechain must stay aligned in both.
    const pcm = h.render([{ t: 100, kind: 'on', note: 60, vel: 1 }], undefined, true, ramp());
    expect(pcm[99 * 2]).toBe(0);
    for (const i of [100, 101, 300, 511]) expect(pcm[i * 2]).toBeCloseTo(0.1 + (i / 512) * 0.5, 6);
  });

  it('treats a missing sidechain as silence', () => {
    const h = harness(ring);
    const pcm = h.render([{ t: 0, kind: 'on', note: 60, vel: 1 }]);
    expect(pcm[200]).toBeCloseTo(0.1, 6);
  });

  it('decodes an i16b64 sidechain', () => {
    const out: unknown[] = [];
    const core = createDeviceCore(ring, (m) => out.push(m));
    core.handle({ type: 'configure', protocol: '0.3.0', sampleRate: 48000, blockFrames: 512, channels: 2, encoding: 'i16b64' });
    core.handle({ type: 'render', t0: 0, frames: 512, events: [{ t: 0, kind: 'on', note: 60, vel: 1 }], bpm: 120, playing: true, sidechain: encodePcm(ramp(), 'i16b64') });
    const blk = out.find((m) => (m as { type: string }).type === 'block') as { pcm: string };
    const pcm = decodePcm(blk.pcm, 512)!;
    expect(pcm[256 * 2]).toBeCloseTo(0.1 + 0.25, 3);
  });

  it('ignores a malformed sidechain (wrong length, wrong type) as silence', () => {
    for (const bad of [new Float32Array(10), 'not base64!', 42]) {
      const h = harness(ring);
      h.render([{ t: 0, kind: 'on', note: 60, vel: 1 }]);
      const before = h.out.length;
      h.core.handle({ type: 'render', t0: h.t, frames: 512, events: [], bpm: 120, playing: true, sidechain: bad });
      const r = h.out.slice(before) as { type: string; pcm: Float32Array }[];
      expect(r.map((m) => m.type)).toEqual(['block']);
      expect(r[0]!.pcm[100]).toBeCloseTo(0.1, 6);
    }
  });

  it('never gives a sidechain to a device that did not declare one', () => {
    let seen: Float32Array | null | undefined;
    const spy: DeviceDefinition = { ...sine, name: 'spy', create(env) { const p = sine.create(env); return { ...p, render(o, off, f, ctx) { seen = ctx.sidechain; p.render(o, off, f, ctx); } }; } };
    harness(spy).render([], undefined, true, ramp());
    expect(seen).toBeNull();
  });

  it('a sidechain device passes the sidechain conformance checks', () => {
    const r = checkDevice(ring);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.checks.filter((c) => c.name.startsWith('sidechain:')).length).toBe(5);
  });

  it('conformance catches a sidechain instrument that leaks the sidechain without a note', () => {
    const leaky: DeviceDefinition = { ...ring, name: 'leaky', create() { return { render(out, off, frames, ctx) { for (let i = 0; i < frames * 2; i++) out[off * 2 + i] = ctx.sidechain?.[off * 2 + i] ?? 0; } }; } };
    const failed = checkDevice(leaky).checks.filter((c) => !c.ok).map((c) => c.name);
    expect(failed).toContain('sidechain: silent before any note, even with a sidechain');
  });

  it('tells the processor the absolute frame of each event before applying it (at)', () => {
    const seen: string[] = [];
    const def: DeviceDefinition = {
      name: 'at', role: 'instrument', params: [{ id: 'p', name: 'P', min: 0, max: 1, default: 0 }], pages: [],
      create: () => ({
        at(f) { seen.push(`at ${f}`); },
        noteOn(n) { seen.push(`on ${n}`); },
        noteOff(n) { seen.push(`off ${n}`); },
        param(id) { if (seen.length) seen.push(`param ${id}`); },
        render(out, off, frames, ctx) { seen.push(`render ${ctx.frame}+${frames}`); },
      }),
    };
    const out: unknown[] = [];
    const core = createDeviceCore(def, (m) => out.push(m));
    core.start();
    core.handle({ type: 'configure', protocol: '0.4', sampleRate: 48000, blockFrames: 512, channels: 2, encoding: 'f32' });
    seen.length = 0;
    core.handle({ type: 'render', t0: 1000, frames: 512, bpm: 120, playing: true, events: [
      { t: 1000, kind: 'on', note: 60, vel: 1 }, { t: 1100, kind: 'param', id: 'p', value: 1 }, { t: 1100, kind: 'off', note: 60 },
    ] });
    expect(seen).toEqual(['at 1000', 'on 60', 'render 1000+100', 'at 1100', 'param p', 'at 1100', 'off 60', 'render 1100+412']);
  });
});
