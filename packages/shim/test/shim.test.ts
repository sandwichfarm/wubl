import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { createWublNapplet, wublDomains } from '../src/index.ts';

describe('@wubl/shim', () => {
  it('allowlists only inc, theme and resource, in that order', () => {
    expect(wublDomains()).toEqual(['inc', 'theme', 'resource']);
    expect(wublDomains(['relay', 'theme', 'inc', 'outbox'])).toEqual(['inc', 'theme']);
  });

  it('builds the same domain objects as upstream for the chosen domains', () => {
    const n = createWublNapplet(['inc', 'theme', 'resource']);
    expect(Object.keys(n)).toEqual(['inc', 'theme', 'resource']);
    expect(typeof n.inc?.channel.onOpened).toBe('function');
    expect(typeof n.theme?.get).toBe('function');
    expect(typeof n.resource?.bytes).toBe('function');
    expect(Object.keys(createWublNapplet(['inc']))).toEqual(['inc']);
  });

  it('the browser prelude bundles no other NAP domain', async () => {
    const r = await build({ entryPoints: ['packages/shim/src/prelude.ts'], bundle: true, write: false, format: 'iife', minify: true });
    const js = r.outputFiles[0]!.text;
    for (const other of ['relay.subscribe', 'identity.', 'outbox.', 'storage.', 'keys.', 'dm.', 'llm.', 'gamepad.']) expect(js).not.toContain(`"${other}`);
    expect(js).toContain('inc.');
    expect(js.length).toBeLessThan(40_000);
  });
});
