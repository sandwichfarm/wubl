import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { builtins, deviceRegistry } from '../../scripts/device-registry.ts';

const header = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const large = Buffer.concat([header, Buffer.alloc(65537, 255)]).toString('base64');

it('preserves the reviewed HTML identities across host-only changes', () => {
  // The generated registry alone cannot catch a pin changing along with its file.
  // When intentionally replacing a device, review its archive and update this census.
  const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
  const pins = Object.fromEntries(builtins.map(id => [id, digest(readFileSync(`devices/${id}/dist/device.html`))]));
  expect(digest(JSON.stringify(pins))).toBe('c192f1a4501cb34d4a0b8b15f12f9ac486b194e1776ced004e1bf7bf358ff86a');
});

it('packs each large Wasm literal in the registry without touching guest syntax or metadata', () => {
  const title = 'quoted "title"';
  const html = '<script>f("' + large + '","' + large + '")</script>\n';
  const source = deviceRegistry([{ title, html }]);
  const blocks = [...source.matchAll(/await embeddedWasm\("([^"]+)", (\d+)\)/g)];
  expect(blocks).toHaveLength(2);
  expect(source).toContain(JSON.stringify(title));
  expect(source.length).toBeLessThan(html.length);
  for (const [, gzip, length] of blocks) {
    expect(Number(length)).toBe(Buffer.from(large, 'base64').length);
    expect(gunzipSync(Buffer.from(gzip!, 'base64')).toString('base64')).toBe(large);
  }
  expect(source).toContain('import { embeddedWasm }');
});

it('leaves short and unpadded literals alone and omits the loader when there is nothing to restore', () => {
  const html = header.toString('base64') + '\n' + large.replace(/=+$/, '') + '\n';
  const source = deviceRegistry([{ html }]);
  expect(source).toContain(JSON.stringify(html));
  expect(source).not.toContain('embeddedWasm');
});
