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
  it('is protocol 0.2 and still accepts 0.1 devices', () => {
    expect(PROTOCOL_VERSION).toBe('0.2.0');
    expect(typeof checkHello({ ...base, protocol: '0.1.0' })).toBe('object');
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
});
