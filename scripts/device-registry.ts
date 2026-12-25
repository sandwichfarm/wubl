import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

// Only reviewed application assets belong here. A local scaffold in devices/
// must never acquire direct script execution by being present at build time.
export const builtins = [
  'acid', 'bow', 'brass', 'breath', 'drums',
  'dust', 'fx-comp', 'fx-convolve', 'fx-delay', 'fx-eq',
  'fx-filter', 'fx-imager', 'fx-limit', 'fx-reverb', 'fx-saturate',
  'fx-squash', 'fx-tape', 'fx-transient', 'gut', 'keys',
  'op1-amp', 'op1-cluster', 'op1-cwo', 'op1-dbox', 'op1-delay',
  'op1-digital', 'op1-dimension', 'op1-dna', 'op1-drwave', 'op1-dsynth',
  'op1-fazer', 'op1-fm', 'op1-grid', 'op1-mother', 'op1-nitro',
  'op1-phase', 'op1-phone', 'op1-pulse', 'op1-punch', 'op1-spring',
  'op1-string', 'op1-terminal', 'op1-vocoder', 'op1-voltage', 'piano',
  'poly', 'prism', 'sampler', 'skin', 'torus',
] as const;

/** Keep the host's immutable lookup independent of mutable module and project metadata. */
export function devicePins(entries: readonly { id: string; html: string }[]) {
  const pins = Object.fromEntries(entries.map(({ id, html }) => [id, createHash('sha256').update(html).digest('hex')]));
  return 'export const BUNDLED_DEVICE_PINS: Readonly<Record<string, string>> = Object.freeze(' + JSON.stringify(pins, null, 2) + ');\n';
}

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
