import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, checkHello } from '../src/index.ts';

const base = {
  type: 'hello',
  protocol: PROTOCOL_VERSION,
  name: 'x',
  role: 'instrument',
  params: [{ id: 'cutoff', name: 'CUTOFF', min: 0, max: 1, default: 0.5 }],
  pages: [{ name: 'MAIN', params: ['cutoff'] }],
  encodings: ['f32'],
};

describe('checkHello', () => {
  it('is protocol 0.3 and still accepts 0.1 and 0.2 devices', () => {
    expect(PROTOCOL_VERSION).toBe('0.5.0');
    expect(typeof checkHello({ ...base, protocol: '0.1.0' })).toBe('object');
    expect(typeof checkHello({ ...base, protocol: '0.2.0' })).toBe('object');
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
    expect(PROTOCOL_VERSION).toBe('0.5.0');
  });

  it('rejects a malformed latency', () => {
    for (const v of [-1, 1.5, '10', 48001, Number.NaN, Infinity, null, true]) expect(checkHello({ ...base, latency: v })).toBe('bad latency');
  });
});
