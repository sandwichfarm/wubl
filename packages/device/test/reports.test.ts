// Protocol 0.6 in the device core: `hello.performance`, `hello.reports` and the `report` message (LI-001 §13).
import { describe, expect, it } from 'vitest';
import { checkDevice, harness, onlyBlock } from '../src/conformance.ts';
import { createDeviceCore, type DeviceDefinition } from '../src/core.ts';
import { PlayerModel, ReportCollector } from '../src/acoustic/index.ts';
import { checkHello, checkReport, type DeviceToShell, type ReportMessage } from '@wubl/protocol';
import { wind, section } from './fixtures/instruments.ts';

/** A sine instrument whose player reports: inferred on every note, infeasible above C6, limited past 2 voices. */
function reporter(declare: boolean): DeviceDefinition {
  return {
    name: 'reporter', role: 'instrument',
    params: [{ id: 'performer', name: 'PLAYER', min: 0, max: 2, default: 0, options: ['FREE', 'ASSIST', 'HUMAN'] }],
    pages: [{ name: 'MAIN', params: ['performer'] }],
    noteFx: [{ id: 'art', name: 'ART', min: 0, max: 1, default: 0, options: ['normal', 'legato'] }],
    ...(declare ? {
      reports: true,
      performance: { range: { lowest: 48, highest: 84 }, articulations: ['normal', 'legato'], articulationFx: 'art', performer: { modes: ['FREE', 'ASSIST', 'HUMAN'], param: 'performer' }, polyphony: { physical: 2 } },
    } : {}),
    create({ sampleRate }) {
      const player = new PlayerModel('reporter');
      const held: { note: number; ph: number }[] = [];
      return {
        reports: player.report,
        param(id, v) { if (id === 'performer') player.mode = (['FREE', 'ASSIST', 'HUMAN'] as const)[Math.round(v)]!; },
        noteOn(note) {
          player.infer('a normal stroke', { note });
          if (note > 84) player.resolve({ note, detail: 'above the range', adjustment: 'an octave lower', severity: 'major', suggestion: 'write it lower' });
          if (held.length >= 2) { held.shift(); player.limited('polyphony 2', { note }); }
          held.push({ note, ph: 0 });
        },
        noteOff(note) { const i = held.findIndex((h) => h.note === note); if (i >= 0) held.splice(i, 1); },
        panic() { held.length = 0; },
        render(out, off, frames) {
          for (const h of held) for (let i = 0; i < frames; i++) { const s = 0.1 * Math.cos(h.ph); h.ph += (2 * Math.PI * 440) / sampleRate; out[(off + i) * 2]! += s; out[(off + i) * 2 + 1]! += s; }
        },
      };
    },
  };
}

function drive(def: DeviceDefinition) {
  const out: DeviceToShell[] = [];
  const core = createDeviceCore(def, (m) => out.push(m));
  core.start();
  core.handle({ type: 'configure', protocol: '0.6.0', sampleRate: 48000, blockFrames: 512, channels: 2, encoding: 'f32' });
  const render = (t0: number, events: unknown[]) => { const before = out.length; core.handle({ type: 'render', t0, frames: 512, events, bpm: 120, playing: true }); return out.slice(before); };
  return { out, render };
}

describe('protocol 0.6 in the device core', () => {
  it('a device that declares neither sends what it always did, even with a collector full of entries', () => {
    const d = drive(reporter(false));
    const hello = d.out[0]!;
    expect(hello.type).toBe('hello');
    expect('performance' in hello || 'reports' in hello).toBe(false);
    for (let b = 0; b < 4; b++) {
      const r = d.render(b * 512, [{ t: b * 512 + 10, kind: 'on', note: 90 + b, vel: 0.8 }]);
      expect(r.map((m) => m.type)).toEqual(['block']);
    }
    expect(checkDevice(reporter(false)).ok).toBe(true);
  });

  it('0a fixtures that keep a PlayerModel but declare nothing stay one block per render', () => {
    for (const def of [wind, section]) {
      const h = harness(def);
      expect((h.out[0] as { reports?: unknown }).reports).toBeUndefined();
      for (let b = 0; b < 3; b++) h.render(b === 0 ? [{ t: 5, kind: 'on', note: 60, vel: 0.9 }] : []);
    }
  });

  it('a declaring device says so in hello, and its hello is valid', () => {
    const d = drive(reporter(true));
    const h = checkHello(d.out[0]);
    if (typeof h === 'string') throw new Error(h);
    expect(h.reports).toBe(true);
    expect(h.performance?.polyphony?.physical).toBe(2);
  });

  it('sends one report before the block, stamped at each event frame, then clears', () => {
    const d = drive(reporter(true));
    const r = d.render(512, [{ t: 600, kind: 'on', note: 60, vel: 0.8 }, { t: 700, kind: 'on', note: 64, vel: 0.8 }, { t: 800, kind: 'on', note: 96, vel: 0.8 }]);
    expect(r.map((m) => m.type)).toEqual(['report', 'block']);
    const rep = r[0] as ReportMessage;
    expect(typeof checkReport(rep)).toBe('object');
    expect(rep.t0).toBe(512);
    expect(rep.summary).toEqual({ inferred: 3, adjusted: 0, infeasible: 1, limited: 1 });
    expect(rep.entries.map((e) => [e.kind, e.frame])).toEqual([['inferred', 600], ['inferred', 700], ['inferred', 800], ['infeasible', 800], ['limited', 800]]);
    expect(rep.entries.find((e) => e.kind === 'infeasible')?.suggestion).toBe('write it lower');
    // Nothing new: no report, just the block.
    expect(d.render(1024, []).map((m) => m.type)).toEqual(['block']);
  });

  it('in HUMAN the same passage is adjusted, and says which mode decided', () => {
    const d = drive(reporter(true));
    const r = d.render(0, [{ t: 0, kind: 'param', id: 'performer', value: 2 }, { t: 3, kind: 'on', note: 96, vel: 0.8 }]);
    const rep = r[0] as ReportMessage;
    expect(rep.entries.find((e) => e.kind === 'adjusted')).toMatchObject({ mode: 'HUMAN', frame: 3 });
    expect(rep.summary.infeasible).toBe(0);
  });

  it('keeps an entry\'s own frame when it gives one', () => {
    const c = new ReportCollector('x');
    c.stamp(100);
    c.limited('a', { frame: 7 });
    c.limited('b');
    c.stamp(undefined);
    c.limited('c');
    expect(c.report().entries.map((e) => e.frame)).toEqual([7, 100, undefined]);
  });

  it('passes conformance, including the report checks', () => {
    const r = checkDevice(reporter(true));
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.checks.some((c) => c.name.startsWith('reports:'))).toBe(true);
  });

  it('onlyBlock: one block, last; reports before it only when declared', () => {
    const block = { type: 'block' } as DeviceToShell;
    const report = { type: 'report' } as DeviceToShell;
    expect(onlyBlock([block], false)).toBe(true);
    expect(onlyBlock([report, block], true)).toBe(true);
    expect(onlyBlock([report, block], false)).toBe(false);
    expect(onlyBlock([block, report], true)).toBe(false);
    expect(onlyBlock([block, block], true)).toBe(false);
    expect(onlyBlock([], true)).toBe(false);
  });
});
