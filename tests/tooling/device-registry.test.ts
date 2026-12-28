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
  expect(digest(JSON.stringify(pins))).toBe('c35dd6fe8da97f6a5d35717ff3a7309deb07e2f6a9d03567be717a52be4232ce');
  // The preset fix replaces only Torus. Reconstruct the prior release from
  // its archived bytes and the other 49 current documents.
  const torus = digest(Buffer.concat([
    '1c6ce0da1eb29915b2930bc08be61202f31cd3888f03804aebccc6a8bfedfb8e',
    '570383d63de7a10a3da62dc40d53a74ae97a150efe360979f871b8bec93529f5',
    '92375d6c19a1f96e6e8669cda4037ce3c2faa8661eef0397e09bd17fe0fe9438',
  ].map(archivedPiece)));
  expect(digest(JSON.stringify({ ...pins, torus }))).toBe('dc7311c619b84550a3372a983b4c905ac92a95f96423f392d1829405f37a8600');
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
