import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { devicePolicies, processorOptions } from '../src/build-devices.ts';

function digest(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

const code = 'const counter = 2;';
const asset = { text: code, contents: new TextEncoder().encode(code) };
const ids = ['torus', 'fx-saturate', 'acid'];
const entries = ids.map(id => ({
  id, html: id, hash: digest(id), interactive: id === 'torus',
  role: id === 'fx-saturate' ? 'effect' as const : 'instrument' as const,
}));

it('builds a separate reviewed entry with production and diagnostic settings', () => {
  const dir = join('devices', 'fx-saturate');
  expect(processorOptions('devices')).toEqual({
    entryPoints: [join(dir, 'src/processor.ts')], outdir: join(dir, 'dist'),
    format: 'iife', bundle: true, minify: true, write: false, target: 'es2022', legalComments: 'none',
  });
  expect(processorOptions('devices', false).minify).toBe(false);
});

it('emits frozen current HTML dispatch choices and separate exact worker authority', () => {
  const source = devicePolicies(entries, ids, asset);
  expect(source).toContain(JSON.stringify({
    [digest('torus')]: 'deferred', [digest('fx-saturate')]: 'guarded', [digest('acid')]: 'guarded',
  }, null, 2));
  expect(source).toContain('REVIEWED_EFFECT = Object.freeze(' + JSON.stringify({
    source: code, applicationPin: digest(code), documentPin: digest('fx-saturate'), digest: digest(code),
  }) + ');');
  expect(source.match(/Object.freeze/g)).toHaveLength(2);
});

it('refuses mismatched HTML, duplicate entries or pins, unreviewed and absent effects', () => {
  const [torus, effect, acid] = entries;
  const policy = (candidate: typeof entries) => () => devicePolicies(candidate, ids, asset);
  expect(policy([{ ...torus!, html: 'new' }, effect!, acid!])).toThrow(/inconsistent/);
  expect(policy([...entries, acid!])).toThrow(/inconsistent/);
  expect(policy([...entries, { ...acid!, id: 'guest' }])).toThrow(/Unreviewed/);
  expect(policy([torus!, effect!, { ...torus!, id: 'acid' }])).toThrow(/inconsistent/);
  expect(policy([torus!, effect!])).toThrow(/Incomplete/);
  expect(policy([torus!, { ...effect!, interactive: true }, acid!])).toThrow(/Incomplete/);
  expect(policy([torus!, { ...effect!, role: 'instrument' }, acid!])).toThrow(/Incomplete/);
});

it('checks the exact decoded program and both sides of the launch size bound', () => {
  const bundle = (text: string) => () => devicePolicies(entries, ids, { text, contents: new TextEncoder().encode(text) });
  expect(bundle('')).toThrow(/Invalid/);
  expect(bundle('9'.repeat(512 * 1024))).not.toThrow();
  expect(bundle('é'.repeat(256 * 1024) + '.')).toThrow(/Invalid/);
  expect(() => devicePolicies(entries, ids, { ...asset, text: code + ' ' })).toThrow(/Invalid/);
});
