import { describe, expect, it } from 'vitest';
import { checkHello, PROTOCOL_VERSION } from '@wubl/device';
import { DESTS, PARAM_INDEX, pages, params } from '../src/params.ts';

describe('prism params', () => {
  it('fit the protocol: at most 256 params, 64 pages of 4', () => {
    console.log(`prism: ${params.length} params, ${pages.length} pages`);
    expect(params.length).toBeLessThanOrEqual(256);
    expect(pages.length).toBeLessThanOrEqual(64);
    const h = checkHello({ type: 'hello', protocol: PROTOCOL_VERSION, name: 'prism', role: 'instrument', params, pages, encodings: ['f32'] });
    expect(typeof h).not.toBe('string');
  });
  it('every mod destination names a real param', () => {
    for (const d of DESTS) if (d.param) expect(PARAM_INDEX.has(d.param), d.name).toBe(true);
  });
});
