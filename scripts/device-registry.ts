import { gzipSync, gunzipSync } from 'node:zlib';

// Only the Studio registry is packed. Standalone HTML, hashes, guest source and
// the strings handed to the frame all remain identical. Match the Wasm v1 header
// in canonical base64, skipping small literals and any noncanonical spelling.
function packWasm(value: string): string {
  if (value.length < 65536) return value;
  const bytes = Buffer.from(value, 'base64');
  const gzip = gzipSync(bytes, { level: 9 });
  if (gzip.length >= bytes.length || gunzipSync(gzip).toString('base64') !== value) return value;
  return '" + await embeddedWasm("' + gzip.toString('base64') + '", ' + bytes.length + ') + "';
}

export function deviceRegistry<T extends { html: string }>(entries: readonly T[]) {
  let packed = false;
  const rows = entries.map(({ html, ...meta }) => {
    const literal = JSON.stringify(html);
    const source = literal.replace(/AGFzbQEAAA[A-Za-z0-9+/]*={0,2}/g, packWasm);
    if (source !== literal) packed = true;
    return '  { ...' + JSON.stringify(meta) + ', html: ' + source + ' }';
  });
  const prelude = packed ? "import { embeddedWasm } from '../embedded-wasm.ts';\n" : '';
  return prelude + 'export const BUNDLED_DEVICES: readonly BundledDevice[] = [\n' + rows.join(',\n') + '\n];\n';
}
