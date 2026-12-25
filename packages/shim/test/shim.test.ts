import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { createWublNapplet, wublDomains } from '../src/index.ts';

describe('@wubl/shim', () => {
  it('allowlists only flow, theme and resource, in that order', () => {
    expect(wublDomains()).toEqual(['flow', 'theme', 'resource']);
    expect(wublDomains(['relay', 'theme', 'flow', 'outbox'])).toEqual(['flow', 'theme']);
  });

  it('builds the same domain objects as upstream for the chosen domains', () => {
    const n = createWublNapplet(['flow', 'theme', 'resource']);
    expect(Object.keys(n)).toEqual(['flow', 'theme', 'resource']);
    expect(typeof n.flow?.onOpened).toBe('function');
    expect(typeof n.theme?.get).toBe('function');
    expect(typeof n.resource?.bytes).toBe('function');
    expect(Object.keys(createWublNapplet(['flow']))).toEqual(['flow']);
  });

  it('supports old property checks without listing or granting INC', () => {
    const n = createWublNapplet(['flow']);
    expect('inc' in n).toBe(true);
    expect(Object.getOwnPropertyDescriptor(n, 'inc')).toEqual({
      get: expect.any(Function), set: undefined, configurable: false, enumerable: false,
    });
    expect(n.inc).toBe(n.inc);
    expect(Object.keys(n.inc!)).toEqual(['channel']);
    expect(Reflect.set(n, 'inc', {})).toBe(false);
    expect(Reflect.defineProperty(n, 'inc', { value: {} })).toBe(false);
    expect(Reflect.deleteProperty(n, 'inc')).toBe(false);
    expect(Object.keys(n)).toEqual(['flow']);
    expect(Reflect.set(n, 'note', 42)).toBe(true);
    expect(Reflect.defineProperty(n, 'other', { value: {} })).toBe(true);
    expect('inc' in createWublNapplet(['theme'])).toBe(false);
    expect(wublDomains(['inc'])).toEqual([]);
  });

  it('the browser prelude bundles no other NAP domain', async () => {
    const r = await build({ entryPoints: ['packages/shim/src/prelude.ts'], bundle: true, write: false, format: 'iife', minify: true });
    const js = r.outputFiles[0]!.text;
    for (const other of ['relay.subscribe', 'identity.', 'outbox.', 'storage.', 'keys.', 'dm.', 'llm.', 'gamepad.']) expect(js).not.toContain(`"${other}`);
    expect(js).toContain('flow.pull');
    expect(js).not.toContain('inc.channel.');
    expect(js).not.toContain('flow.json');
    expect(js.length).toBeLessThan(40_000);
  });
});
