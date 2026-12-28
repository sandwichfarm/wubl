import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { assert, expect, it } from 'vitest';
import draft from '../../docs/performance/flow/compatibility.json' with { type: 'json' };
import { builtins, deviceRegistry } from '../../scripts/device-registry.ts';

const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const header = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const large = Buffer.concat([header, Buffer.alloc(65537, 255)]).toString('base64');

it('preserves the reviewed HTML identities across host-only changes', () => {
  // The generated registry alone cannot catch a pin changing along with its file.
  // When intentionally replacing a device, review its archive and update this census.
  const pins = Object.fromEntries(builtins.map(id => [id, digest(readFileSync(`devices/${id}/dist/device.html`))]));
  expect(digest(JSON.stringify(pins))).toBe('5532f8c0e8e3878a44fa9a225537388d02e43d0a625231b98aa8fefe72e40d07');
});

// Torus shares its large embedded Wasm payload with other releases.
const torusPieces = [
  '8809172138f26f1061b804dff1fdefed1e67ce2934598a62188d4b3a20b143df',
  '570383d63de7a10a3da62dc40d53a74ae97a150efe360979f871b8bec93529f5',
  '3093fcb6f39296d9f010ab3db3c08f40bbdd8cb0ec906c7ce4ad5a2df9cce67c',
];

function archivedPiece(hash: string) {
  const data: unknown = JSON.parse(readFileSync(`packages/host/history/history-${hash}.json`, 'utf8'));
  assert(typeof data === 'string');
  const bytes = gunzipSync(Buffer.from(data, 'base64'));
  expect(digest(bytes)).toBe(hash);
  return bytes;
}

it('preserves the archived 74a7b53c HTML reviewed before the Unicode state SDK update', () => {
  const pins: Record<string, string> = {};
  for (const [id, { sha256: hash, bytes }] of Object.entries(draft.current.iframe)) {
    const pieces = id === 'torus' ? torusPieces : [hash];
    const html = Buffer.concat(pieces.map(archivedPiece));
    expect(html.length, id).toBe(bytes);
    pins[id] = digest(html);
    expect(pins[id], id).toBe(hash);
  }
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
