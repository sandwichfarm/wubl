import { describe, expect, it } from 'vitest';
import { checkHello, checkReport, createDeviceCore, type DeviceEvent, type DeviceToShell, type ReportMessage } from '@wubl/device';
import { definition, type PianoProcessor } from '../src/device.ts';
import { DEFAULTS, NOT_IN_PRESETS } from '../src/params.ts';
import { PRESETS, matchPreset } from '../src/presets.ts';
import { SR, at, dB, play, rms } from './util.ts';

/** LI-001 chapter 07 and §5, §13, §16 on the piano: QUALITY, AGE, reports and the FELT models. */

const on = (t: number, note: number, vel: number): DeviceEvent => ({ t: at(t), kind: 'on', note, vel });
const off = (t: number, note: number): DeviceEvent => ({ t: at(t), kind: 'off', note });
const param = (t: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'param', id, value } as unknown as DeviceEvent);

/** The processor itself, driven directly (to read its report). */
function processor(set: Record<string, number> = {}): { proc: PianoProcessor; run: (seconds: number) => void } {
  const proc = definition.create({ sampleRate: SR, blockFrames: 512, samples: new Map() }) as PianoProcessor;
  for (const [id, v] of Object.entries(set)) proc.param!(id, v);
  const out = new Float32Array(1024);
  const ctx = { frame: 0 } as unknown as Parameters<PianoProcessor['render']>[3];
  return { proc, run: (seconds) => { for (let b = 0; b < Math.ceil((seconds * SR) / 512); b++) { out.fill(0); proc.render(out, 0, 512, ctx); } } };
}

/** Magnitude of the windowed DFT of x[from, from+n) at f Hz. */
function mag(x: Float64Array, from: number, n: number, f: number): number {
  let re = 0; let im = 0; const w = (2 * Math.PI * f) / SR;
  for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); const v = x[from + i]! * h; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); }
  return Math.hypot(re, im);
}
/** The strongest frequency within ±tol (relative) of f. */
function pitch(x: Float64Array, f: number, tol = 0.01): number {
  const from = at(0.25); const n = at(0.75);
  let lo = f * (1 - tol); let hi = f * (1 + tol);
  let best = f; let bm = -1;
  for (let k = 0; k <= 80; k++) { const g = lo + ((hi - lo) * k) / 80; const m = mag(x, from, n, g); if (m > bm) { bm = m; best = g; } }
  lo = best - (hi - lo) / 80; hi = best + (hi - lo) / 80;
  for (let i = 0; i < 30; i++) { const a = lo + (hi - lo) / 3; const b = hi - (hi - lo) / 3; if (mag(x, from, n, a) > mag(x, from, n, b)) hi = b; else lo = a; }
  return (lo + hi) / 2;
}
const cents = (a: number, b: number): number => 1200 * Math.log2(a / b);
const std = (xs: number[]): number => { const m = xs.reduce((s, x) => s + x, 0) / xs.length; return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length); };
const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

describe('piano: QUALITY (LI-001 §16.1)', () => {
  it('is a stepped SKETCH / PLAY / RENDER parameter on an existing page, default PLAY', () => {
    const q = definition.params.find((p) => p.id === 'quality')!;
    expect(q).toMatchObject({ name: 'QUALITY', min: 0, max: 2, step: 1, default: 1, options: ['SKETCH', 'PLAY', 'RENDER'] });
    expect(definition.pages.find((p) => p.name === 'OUTPUT')!.params).toContain('quality');
  });

  it('changes detail, not the music: the same onset, pitch and level at every tier', () => {
    const ev = [on(0, 43, 0.6), on(0, 60, 0.6), off(0.9, 43), off(0.9, 60)];
    const r = [0, 1, 2].map((quality) => play(ev, 1.1, { quality }).mono);
    const want = pitch(r[1]!, 261.6, 0.01);
    for (const x of r) {
      const first = x.findIndex((v) => v !== 0);
      expect(first).toBe(r[1]!.findIndex((v) => v !== 0));
      expect(Math.abs(cents(pitch(x, want, 0.004), want))).toBeLessThan(0.5);
      expect(Math.abs(dB(rms(x, 0, at(0.9))) - dB(rms(r[1]!, 0, at(0.9))))).toBeLessThan(1);
    }
    // …but it does compute something different.
    expect(r[0]!.some((v, i) => v !== r[1]![i])).toBe(true);
    expect(r[2]!.some((v, i) => v !== r[1]![i])).toBe(true);
  });

  it('reports `limited` when SKETCH reduces detail, and nothing at PLAY or RENDER', () => {
    const play = processor({ quality: 1 }); expect(play.proc.report().entries).toEqual([]);
    const render = processor({ quality: 2 }); expect(render.proc.report().entries).toEqual([]);
    const sketch = processor({ quality: 0 });
    const e = sketch.proc.report().entries;
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ kind: 'limited' });
    expect(e[0]!.detail).toMatch(/SKETCH/);
  });
});

describe('piano: reports (LI-001 §13.2, §16.2)', () => {
  it('every stolen voice is reported `limited`, naming the note it made room for', () => {
    const { proc, run } = processor({ poly: 8 });
    for (let i = 0; i < 11; i++) proc.noteOn!(48 + i, 0.6);
    run(0.1);
    const e = proc.report().entries.filter((x) => x.kind === 'limited');
    expect(e).toHaveLength(3);
    expect(e.map((x) => x.note)).toEqual([56, 57, 58]);
    expect(e[0]!.detail).toMatch(/VOICES 8/);
  });
  it('over protocol 0.5: hello declares performance and reports, and a steal arrives as a `report` message', () => {
    const out: DeviceToShell[] = [];
    const core = createDeviceCore(definition, (m) => out.push(m));
    core.start();
    core.handle({ type: 'configure', protocol: '0.5.0', sampleRate: SR, blockFrames: 512, channels: 2, encoding: 'f32' });
    const hello = checkHello(out[0]);
    expect(hello).toMatchObject({ reports: true, performance: { identity: 'serial', range: { lowest: 21, highest: 108 } } });
    core.handle({ type: 'param', id: 'poly', value: 8 } as never);
    const events = Array.from({ length: 10 }, (_, i) => ({ t: 100 + i, kind: 'on', note: 48 + i, vel: 0.6 }));
    const before = out.length;
    core.handle({ type: 'render', t0: 0, frames: 512, events: [{ t: 0, kind: 'param', id: 'poly', value: 8 }, ...events], bpm: 120, playing: true });
    const r = out.slice(before).filter((m) => m.type === 'report') as ReportMessage[];
    expect(r).toHaveLength(1);
    checkReport(r[0]);
    expect(r[0]!.entries.map((e) => [e.kind, e.note, e.frame])).toEqual([['limited', 56, 108], ['limited', 57, 109]]);
    // Drained: the next quiet block sends no report.
    const next = out.length;
    core.handle({ type: 'render', t0: 512, frames: 512, events: [], bpm: 120, playing: true });
    expect(out.slice(next).map((m) => m.type)).toEqual(['block']);
  });
  it('plays within the voice limit without a report', () => {
    const { proc, run } = processor({ poly: 8 });
    for (let i = 0; i < 8; i++) proc.noteOn!(48 + i, 0.6);
    run(0.1);
    expect(proc.report().entries).toEqual([]);
  });
});

describe('piano: AGE (LI-001 §5.3): uneven, softer, noisier, more resonant', () => {
  const octave = Array.from({ length: 12 }, (_, i) => 60 + i);
  const levels = (age: number, vel: number): number[] => octave.map((n) => dB(rms(play([on(0, n, vel), off(0.35, n)], 0.4, { age, serial: 4 }).mono, 0, at(0.35))));

  it('uneven: key-to-key level differs more on an old piano (an octave, mf)', () => {
    const young = levels(0, 0.6); const old = levels(100, 0.6);
    const spread = std(old.map((x, i) => x - young[i]!));
    console.log(`AGE 100 level spread across an octave ${spread.toFixed(2)} dB`);
    expect(spread).toBeGreaterThan(1);
  });

  it('uneven: an old piano has drifted out of tune key by key (a few cents)', () => {
    const notes = [57, 60, 64, 67, 72];
    const dev = notes.map((n) => {
      const f = 440 * 2 ** ((n - 69) / 12);
      const y = pitch(play([on(0, n, 0.6)], 1.05, { age: 0, serial: 4 }).mono, f, 0.02);
      const o = pitch(play([on(0, n, 0.6)], 1.05, { age: 100, serial: 4 }).mono, f, 0.02);
      return cents(o, y);
    });
    console.log(`AGE 100 tuning drift (cents) ${dev.map((d) => d.toFixed(1)).join(' ')}`);
    expect(std(dev)).toBeGreaterThan(1);
    expect(Math.max(...dev.map(Math.abs))).toBeLessThan(12);
  });

  it('softer: the hardest blows come out quieter (−1.5 dB or more across an octave)', () => {
    const d = mean(levels(100, 1)) - mean(levels(0, 1));
    console.log(`AGE 100 ff level ${d.toFixed(2)} dB`);
    expect(d).toBeLessThan(-1.5);
  });

  it('noisier: the action (hammer knock, key, damper) is louder', () => {
    const ev = [on(0, 60, 0.8), off(0.4, 60)];
    const mech = (age: number): number => {
      const withNoise = play(ev, 0.7, { age, hnoise: 100, knoise: 100, rnoise: 100 }).mono;
      const tone = play(ev, 0.7, { age, hnoise: 0, knoise: 0, rnoise: 0 }).mono;
      return rms(withNoise.map((v, i) => v - tone[i]!), 0, at(0.7));
    };
    const r = dB(mech(100)) - dB(mech(0));
    console.log(`AGE 100 mechanical noise +${r.toFixed(1)} dB`);
    expect(r).toBeGreaterThan(3);
  });

  it('more resonant: with the dampers up the open strings and soundboard ring on louder', () => {
    const ev = [on(0, 55, 0.7), off(0.15, 55)];
    const ring = (age: number): number => { const x = play(ev, 2.5, { age, pedal: 100 }).mono; return dB(rms(x, at(1.5), at(2.5))) - dB(rms(x, 0, at(0.15))); };
    const r = ring(100) - ring(0);
    console.log(`AGE 100 pedalled ring-on +${r.toFixed(1)} dB`);
    expect(r).toBeGreaterThan(1.5);
  });

  it('more resonant: worn dampers let a released note ring a little longer', () => {
    const ev = [on(0, 48, 0.7), off(0.5, 48)];
    const tail = (age: number): number => { const x = play(ev, 0.9, { age }).mono; return dB(rms(x, at(0.6), at(0.8))) - dB(rms(x, at(0.3), at(0.5))); };
    console.log(`AGE 100 damped tail +${(tail(100) - tail(0)).toFixed(1)} dB`);
    expect(tail(100)).toBeGreaterThan(tail(0) + 3);
  });

  it('not a filter: an old piano is not simply darker (spectral centroid within 25%)', () => {
    const c = (age: number): number => {
      const x = play([on(0, 60, 0.7)], 0.4, { age, serial: 4 }).mono;
      let s = 0; let w = 0;
      for (let f = 60; f < 10000; f += 40) { const m = mag(x, at(0.03), at(0.2), f); s += m * f; w += m; }
      return s / w;
    };
    expect(c(100) / c(0)).toBeGreaterThan(0.75);
    expect(c(100) / c(0)).toBeLessThan(1.25);
  });
});

describe('piano: the FELT models (LI-001 §7.9)', () => {
  const felt = ['MIDNIGHT UPRIGHT', 'FELT STUDIO', 'CHAMBER GRAND', 'CONCERT GRAND II', 'OLD IVORY', 'NORDIC GRAND', 'DARK WALNUT', 'PREPARED FELT'];
  const existing = ['CONCERT GRAND', 'STUDIO POP', 'JAZZ CLUB', 'BALLAD HALL', 'FELT UPRIGHT', 'OLD UPRIGHT', 'HONKY TONK', 'BAROQUE SALON', 'INTIMATE CLOSE', 'BRIGHT ROCK', 'NOCTURNE', 'JUST CHORALE'];
  it('the twelve factory pianos stay first and unchanged in name; the eight models follow', () => {
    expect(PRESETS.map((p) => p.name)).toEqual([...existing, ...felt]);
  });
  it('each is a complete instrument over real params, its own SERIAL NO, without QUALITY', () => {
    const ids = new Set(definition.params.map((p) => p.id));
    const serials = new Set<number>();
    for (const p of PRESETS) {
      for (const id of Object.keys(p.values)) expect(ids.has(id), `${p.name}: ${id}`).toBe(true);
      for (const id of ids) expect(id in p.values).toBe(!NOT_IN_PRESETS.has(id));
      serials.add(p.values.serial!);
      for (const s of definition.params) { const v = p.values[s.id]; if (v !== undefined) { expect(v).toBeGreaterThanOrEqual(s.min); expect(v).toBeLessThanOrEqual(s.max); } }
    }
    expect(serials.size).toBe(PRESETS.length);
  });
  it('a preset still matches at any QUALITY', () => {
    for (const p of PRESETS) for (const quality of [0, 1, 2]) expect(matchPreset({ ...p.values, quality })?.name).toBe(p.name);
    expect(matchPreset({ ...DEFAULTS })?.name).toBe('CONCERT GRAND');
  });
  it('every model sounds, finite and bounded, and is quiet at pp (the low-velocity test of §7.10)', () => {
    for (const name of felt) {
      const set = PRESETS.find((p) => p.name === name)!.values;
      const x = play([on(0, 38, 0.25), on(1, 69, 0.25), off(0.9, 38), off(1.9, 69)], 2, set).mono;
      expect(x.every((v) => Number.isFinite(v) && Math.abs(v) < 1), name).toBe(true);
      expect(dB(rms(x, at(1), at(1.5))), name).toBeGreaterThan(-70);
    }
  });
  it('the models differ: DARK WALNUT is darker than CONCERT GRAND II, PREPARED FELT dies fastest', () => {
    const c = (name: string): number => {
      const x = play([on(0, 60, 0.7)], 0.4, PRESETS.find((p) => p.name === name)!.values).mono;
      let s = 0; let w = 0;
      for (let f = 60; f < 10000; f += 40) { const m = mag(x, at(0.03), at(0.2), f); s += m * f; w += m; }
      return s / w;
    };
    expect(c('DARK WALNUT')).toBeLessThan(c('CONCERT GRAND II') * 0.85);
    const tail = (name: string): number => { const x = play([on(0, 60, 0.7)], 2, PRESETS.find((p) => p.name === name)!.values).mono; return dB(rms(x, at(1.5), at(2))) - dB(rms(x, 0, at(0.2))); };
    const t = felt.map((n) => tail(n));
    expect(t.indexOf(Math.min(...t))).toBe(felt.indexOf('PREPARED FELT'));
  });
});

describe('piano: stepped parameters take whole steps', () => {
  it('a fractional TEMPER KEY or TEMPERAMENT is rounded, not a fault', () => {
    const x = play([param(0, 'root', 3.4), param(0, 'temper', 1.6), on(0.01, 60, 0.7)], 0.5).mono;
    expect(x.every((v) => Number.isFinite(v))).toBe(true);
    expect(rms(x, 0, at(0.4))).toBeGreaterThan(1e-3);
  });
});
