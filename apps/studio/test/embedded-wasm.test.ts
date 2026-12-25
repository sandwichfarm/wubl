import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { embeddedWasm } from '../src/embedded-wasm.ts';
import { BUNDLED_DEVICES } from '../src/generated/devices.ts';

const bytes = Buffer.from(Array.from({ length: 1025 }, (_, i) => i % 256));
const encoded = gzipSync(bytes).toString('base64');

afterEach(() => vi.unstubAllGlobals());

it('hands the frame the exact standalone HTML for every built-in', async () => {
  expect(BUNDLED_DEVICES.some(d => d.id === 'torus')).toBe(true);
  for (const { id, hash, html } of BUNDLED_DEVICES) {
    const file = new URL('../../../devices/' + id + '/dist/device.html', import.meta.url);
    const digest = createHash('sha256').update(await readFile(file)).digest('hex');
    expect(createHash('sha256').update(html).digest('hex'), id).toBe(digest);
    expect(hash, id).toBe(digest);
  }
});

it('retains the original base64 padding with or without a native decompressor', async () => {
  expect(await embeddedWasm(encoded, bytes.length)).toBe(bytes.toString('base64'));
  vi.stubGlobal('DecompressionStream', undefined);
  expect(await embeddedWasm(encoded, bytes.length)).toBe(bytes.toString('base64'));
});

it('rejects broken compressed data before a frame can open', async () => {
  await expect(embeddedWasm(btoa('broken'), bytes.length)).rejects.toThrow();
});

it('also rejects damaged gzip trailers on the legacy path', async () => {
  vi.stubGlobal('DecompressionStream', undefined);
  const corrupted = Buffer.from(encoded, 'base64');
  corrupted[corrupted.length - 8] = corrupted[corrupted.length - 8]! ^ 1;
  await expect(embeddedWasm(corrupted.toString('base64'), bytes.length)).rejects.toThrow('checksum');
  await expect(embeddedWasm(encoded, bytes.length + 1)).rejects.toThrow('length');
});

function olderBrowser(error?: Error) {
  class LegacyBytes extends Uint8Array {}
  Object.defineProperty(LegacyBytes, 'fromBase64', { value: undefined });
  Object.defineProperty(LegacyBytes.prototype, 'toBase64', { value: undefined });
  vi.stubGlobal('Uint8Array', LegacyBytes);
  vi.stubGlobal('FileReader', class {
    result = '';
    error = error;
    onload!: () => void;
    onerror!: () => void;
    async readAsDataURL(blob: Blob) {
      if (this.error) return this.onerror();
      this.result = 'data:application/octet-stream;base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  });
}

it('restores a binary using the browser file reader when typed arrays lack base64 methods', async () => {
  olderBrowser();
  expect(await embeddedWasm(encoded, bytes.length)).toBe(bytes.toString('base64'));
});

it('forwards errors from the browser file reader', async () => {
  const error = new Error('read failed');
  olderBrowser(error);
  await expect(embeddedWasm(encoded, bytes.length)).rejects.toBe(error);
});
