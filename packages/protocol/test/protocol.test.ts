import { describe, expect, it } from 'vitest';
import { MAX_REPORT_ENTRIES, MAX_REPORT_TEXT, PROTOCOL_VERSION, checkHello, checkReport, negotiateEncoding } from '../src/index.ts';

const base = {
  type: 'hello',
  protocol: PROTOCOL_VERSION,
  name: 'x',
  role: 'instrument',
  params: [{ id: 'cutoff', name: 'CUTOFF', min: 0, max: 1, default: 0.5 }],
  pages: [{ name: 'MAIN', params: ['cutoff'] }],
  encodings: ['f32'],
};

it('respects shell PCM preference and rejects a connection without a shared encoding', () => {
  const device = ['i16b64', 'f32'] as const;
  expect(negotiateEncoding(device)).toBe('f32');
  expect(negotiateEncoding(device, ['i16b64'])).toBe('i16b64');
  expect(negotiateEncoding(['f32'], ['i16b64'])).toBeNull();
  expect(negotiateEncoding(['i16b64'], ['f32'])).toBeNull();
});

describe('checkHello', () => {
  it('accepts only a literal span capability and sanitizes transport hints independently', () => {
    const direct = Object.freeze({ ...base, transport: 'flow', offlineSpans: true });
    expect(checkHello(direct)).toBe(direct);
    for (const offlineSpans of [false, null, 1, 'true', {}]) {
      const hello = Object.freeze({ ...direct, offlineSpans });
      expect(checkHello(hello)).toEqual({ ...base, transport: 'flow' });
      expect(hello.offlineSpans).toBe(offlineSpans);
      expect(checkHello({ ...hello, transport: 'future' })).toEqual(base);
    }
    expect(checkHello({ ...direct, transport: 'other' })).toEqual({ ...base, offlineSpans: true });
  });

  it('accepts direct, adapted and unmarked guests independently of the protocol version', () => {
    for (const protocol of ['0.1.0', PROTOCOL_VERSION]) {
      for (const hint of [{}, { transport: 'legacy' }, { transport: 'flow' }]) {
        const hello = Object.freeze({ ...base, protocol, ...hint });
        expect(checkHello(hello)).toBe(hello);
        expect(checkHello({ ...hello, role: 'other' })).toBe('bad role');
      }
    }
  });

  it('ignores unrecognised transport hints and keeps other fields intact', () => {
    const original = { ...base, extension: { revision: 3 } };
    for (const transport of ['future', 'FLOW', null, { legacy: true }]) {
      const hello = Object.freeze({ ...original, transport });
      expect(checkHello(hello)).toEqual(original);
      expect(hello.transport).toBe(transport);
    }
  });

  it('is protocol 0.6 and still accepts 0.1–0.5 devices', () => {
    expect(PROTOCOL_VERSION).toBe('0.6.0');
    for (const v of ['0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0']) expect(typeof checkHello({ ...base, protocol: v })).toBe('object');
    expect(checkHello({ ...base, protocol: '2.0' })).toBe('protocol 2.0 unsupported');
  });

  it('accepts noteFx, including ids that are also param ids', () => {
    const h = checkHello({ ...base, noteFx: [{ id: 'cutoff', name: 'CUT', min: 0, max: 1, default: 0 }, { id: 'slide', name: 'SLD', min: 0, max: 1, default: 0, options: ['OFF', 'ON'] }] });
    expect(typeof h).toBe('object');
  });

  it('rejects malformed noteFx', () => {
    const fx = (f: Record<string, unknown>) => checkHello({ ...base, noteFx: [{ id: 'a', name: 'A', min: 0, max: 1, default: 0, ...f }] });
    expect(fx({ id: 'p:cutoff' })).toBe('bad noteFx');
    expect(fx({ name: '' })).toBe('bad noteFx');
    expect(fx({ name: 'SLDE' })).toBe('bad noteFx');
    expect(fx({ default: 2 })).toBe('bad noteFx');
    expect(fx({ options: [1] })).toBe('bad noteFx');
    expect(checkHello({ ...base, noteFx: 'x' })).toBe('bad noteFx');
    expect(checkHello({ ...base, noteFx: [{ id: 'a', name: 'A', min: 0, max: 1, default: 0 }, { id: 'a', name: 'B', min: 0, max: 1, default: 0 }] })).toBe('duplicate noteFx ids');
  });

  it('accepts a sidechain declaration (0.3) on instruments and effects', () => {
    const h = checkHello({ ...base, sidechain: true });
    expect(typeof h === 'object' && h.sidechain).toBe(true);
    expect(typeof checkHello({ ...base, role: 'effect', sidechain: true })).toBe('object');
    // A 0.2 hello without the field is fine and declares none.
    const old = checkHello({ ...base, protocol: '0.2.0' });
    expect(typeof old === 'object' && old.sidechain).toBeUndefined();
  });

  it('rejects a malformed sidechain declaration', () => {
    for (const v of [false, 1, 'yes', {}, null]) expect(checkHello({ ...base, sidechain: v })).toBe('bad sidechain');
  });

  it('accepts optional factory presets (additive: no version bump)', () => {
    const presets = [{ name: 'SOFT', values: { [base.params[0]!.id]: base.params[0]!.default }, note: 'one line' }];
    const h = checkHello({ ...base, presets });
    expect(typeof h === 'object' && h.presets).toEqual(presets);
    const none = checkHello(base);
    expect(typeof none === 'object' && none.presets).toBeUndefined();
  });
  it('rejects malformed presets', () => {
    const p0 = base.params[0]!;
    const bad = (presets: unknown) => checkHello({ ...base, presets });
    expect(bad('x')).toBe('bad presets');
    expect(bad([{ name: 'INIT', values: {} }])).toMatch(/INIT/);
    expect(bad([{ name: 'soft', values: {} }])).toMatch(/bad preset name/);
    expect(bad([{ name: 'A NAME LONGER THAN 16', values: {} }])).toMatch(/bad preset name/);
    expect(bad([{ name: 'A', values: {} }, { name: 'A', values: {} }])).toBe('duplicate preset A');
    expect(bad([{ name: 'A', values: { nope: 1 } }])).toMatch(/unknown param nope/);
    expect(bad([{ name: 'A', values: { [p0.id]: p0.max + 1 } }])).toMatch(/out of range/);
    expect(bad([{ name: 'A', values: { [p0.id]: Number.NaN } }])).toMatch(/out of range/);
    expect(bad(Array.from({ length: 129 }, (_, i) => ({ name: `P${i}`, values: {} })))).toBe('bad presets');
  });
  it('accepts an optional latency in whole frames (additive: no version bump)', () => {
    for (const v of [0, 1, 100, 48000]) {
      const h = checkHello({ ...base, role: 'effect', latency: v });
      expect(typeof h === 'object' && h.latency).toBe(v);
    }
    const none = checkHello(base);
    expect(typeof none === 'object' && none.latency).toBeUndefined();
  });

  it('rejects a malformed latency', () => {
    for (const v of [-1, 1.5, '10', 48001, Number.NaN, Infinity, null, true]) expect(checkHello({ ...base, latency: v })).toBe('bad latency');
  });
});

describe('protocol 0.6: performance and reports', () => {
  const inst = {
    ...base,
    params: [
      { id: 'model', name: 'MODEL', min: 0, max: 1, default: 0, options: ['Solo Cello', 'Double Bass'] },
      { id: 'identity', name: 'ID', min: 0, max: 999, default: 42 },
      { id: 'perf', name: 'PERF', min: 0, max: 2, default: 0, options: ['FREE', 'ASSIST', 'HUMAN'] },
    ],
    pages: [{ name: 'MAIN', params: ['model', 'identity', 'perf'] }],
    noteFx: [{ id: 'art', name: 'ART', min: 0, max: 2, default: 0, options: ['arco', 'legato', 'pizzicato'] }],
  };
  const perf = {
    range: { lowest: 36, highest: 81, comfortable: [36, 72] },
    articulations: ['arco', 'legato', 'pizzicato'],
    expression: ['expression', 'pressure'],
    performer: { modes: ['FREE', 'ASSIST', 'HUMAN'], param: 'perf', constraints: ['bowTravel'] },
    polyphony: { physical: 4, unconstrained: false },
    model: 'model', identity: 'identity', articulationFx: 'art',
    models: { 'Double Bass': { range: { lowest: 28, highest: 67 }, polyphony: { physical: 2 } } },
  };

  it('a hello that declares neither field is a 0.4 hello: nothing new appears', () => {
    const h = checkHello({ ...base, protocol: '0.4.0' });
    expect(typeof h === 'object' && h.performance).toBeUndefined();
    expect(typeof h === 'object' && h.reports).toBeUndefined();
  });

  it('accepts a §13.1 performance section and reports: true', () => {
    const h = checkHello({ ...inst, performance: perf, reports: true });
    expect(typeof h).toBe('object');
    expect(typeof h === 'object' && h.performance?.models?.['Double Bass']?.range?.lowest).toBe(28);
    expect(typeof h === 'object' && h.reports).toBe(true);
  });

  it('rejects malformed performance sections and reports flags', () => {
    const bad = (p: Record<string, unknown>) => checkHello({ ...inst, performance: { ...perf, ...p } });
    expect(checkHello({ ...inst, reports: 1 })).toBe('bad reports');
    expect(checkHello({ ...inst, reports: false })).toBe('bad reports');
    expect(checkHello({ ...inst, performance: 'cello' })).toMatch(/^bad performance/);
    expect(bad({ range: { lowest: 90, highest: 30 } })).toMatch(/range/);
    expect(bad({ range: { lowest: 36, highest: 81, comfortable: [20, 72] } })).toMatch(/comfortable/);
    expect(bad({ range: { lowest: 36.5, highest: 81 } })).toMatch(/range/);
    expect(bad({ articulations: Array.from({ length: 65 }, (_, i) => `a${i}`) })).toMatch(/articulations/);
    expect(bad({ articulations: [''] })).toMatch(/articulations/);
    expect(bad({ polyphony: { physical: 0 } })).toMatch(/polyphony/);
    expect(bad({ model: 'identity' })).toMatch(/model/);
    expect(bad({ models: { Viola: {} } })).toMatch(/Viola/);
    expect(bad({ models: { 'Double Bass': { range: { lowest: 1, highest: 0 } } } })).toMatch(/Double Bass/);
    expect(bad({ identity: 'nope' })).toMatch(/identity/);
    expect(bad({ articulationFx: 'nope' })).toMatch(/articulationFx/);
    expect(bad({ performer: { modes: ['WILD'] } })).toMatch(/performer/);
    expect(bad({ performer: { modes: ['FREE'], param: 'identity' } })).toMatch(/performer.param/);
  });

  it('checkReport keeps good entries, drops bad ones and bounds text and length', () => {
    const r = checkReport({
      type: 'report', t0: 512, frames: 512,
      entries: [
        { kind: 'infeasible', detail: 'right hand cannot reach floor tom and ride within 40 ms', suggestion: 'play ride on beat 1.25', frame: 600, note: 41 },
        { kind: 'adjusted', detail: 'ride stroke moved to left hand', mode: 'ASSIST', frame: 700 },
        { kind: 'adjusted', detail: 'no mode is fine', mode: 'SILLY' },
        { kind: 'nonsense', detail: 'x' },
        { kind: 'limited' },
        { kind: 'inferred', detail: 'y'.repeat(1000), frame: Number.NaN },
      ],
      summary: { inferred: 1, adjusted: 2, infeasible: 1, limited: 0 },
      dropped: 0,
    });
    if (typeof r === 'string') throw new Error(r);
    expect(r.entries.map((e) => e.kind)).toEqual(['infeasible', 'adjusted', 'adjusted', 'inferred']);
    expect(r.entries[0]).toMatchObject({ suggestion: 'play ride on beat 1.25', frame: 600, note: 41 });
    expect(r.entries[1]!.mode).toBe('ASSIST');
    expect(r.entries[2]!.mode).toBeUndefined();
    expect(r.entries[3]!.detail.length).toBe(MAX_REPORT_TEXT);
    expect(r.entries[3]!.frame).toBeUndefined();
    expect(r.dropped).toBe(2);
    expect(r.summary).toEqual({ inferred: 1, adjusted: 2, infeasible: 1, limited: 0 });
  });

  it('checkReport cuts a long list and counts the cut', () => {
    const entries = Array.from({ length: MAX_REPORT_ENTRIES + 10 }, (_, i) => ({ kind: 'limited', detail: `voice ${i} stolen` }));
    const r = checkReport({ type: 'report', t0: 0, frames: 512, entries, summary: {}, dropped: 3 });
    if (typeof r === 'string') throw new Error(r);
    expect(r.entries.length).toBe(MAX_REPORT_ENTRIES);
    expect(r.dropped).toBe(13);
    expect(r.summary.limited).toBe(MAX_REPORT_ENTRIES + 10);
  });

  it('checkReport refuses what is not a report', () => {
    expect(checkReport({ type: 'block' })).toBe('not a report');
    expect(checkReport({ type: 'report', t0: 0.5, frames: 512, entries: [] })).toBe('bad t0 or frames');
    expect(checkReport({ type: 'report', t0: 0, frames: 512, entries: 'x' })).toBe('entries is not a list');
  });
});
