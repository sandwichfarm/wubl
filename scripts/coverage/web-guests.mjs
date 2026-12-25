// An inline NIP-5D script has no asset URL. Match the exact bytes V8 saw
// to the published Web payload, then independently verify its esbuild map.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { build } from 'esbuild';
import { normalizePath } from 'vite';
import { buildModule, bundleOptions } from '../../packages/cli/src/build.ts';
import { builtins, devicePins } from '../device-registry.ts';
import { sourceCoverage, verifyEmbeddedMap } from './web-map.mjs';
import { digest } from './source-identity.mjs';

export { digest };

// Report only build-time identities. Both projections can share a device id
// while the bound bytes (and thus the two approved digests) are different.
export function verifyRegistries({ devices, pins, wasm, wasmPins, root }) {
  const keys = entries => Object.keys(entries).sort();
  assert.deepEqual(devices.map(d => d.id).sort(), [...builtins].sort(), 'Unexpected bundled devices');
  assert.deepEqual(keys(pins), [...builtins].sort(), 'Missing or unexpected iframe pins');
  assert.deepEqual(keys(wasm), keys(wasmPins), 'Inconsistent Wasm registries');
  assert.deepEqual(keys(wasm), ['acid', 'fx-saturate'], 'Missing compiled guests');
  for (const { id, protocol, projection, html, hash } of devices) {
    assert.equal(protocol, 'flow', id);
    assert.equal(projection, 'iframe', id);
    assert.equal(hash, digest(html), 'Stale iframe bytes for ' + id);
    assert.equal(pins[id], hash, 'Stale iframe pin for ' + id);
    const release = readFileSync(join(root, 'devices', id, 'dist/device.html'));
    assert.equal(digest(release), hash, 'Stale iframe artifact for ' + id);
  }
  for (const [id, guest] of Object.entries(wasm)) {
    assert(WebAssembly.validate(guest.wasm), 'Invalid Wasm for ' + id);
    assert.equal(guest.hash, digest(guest.wasm), 'Stale Wasm bytes for ' + id);
    assert.equal(wasmPins[id], guest.hash, 'Stale Wasm pin for ' + id);
    const release = readFileSync(join(root, 'flow-guests/dist', id + '.wasm'));
    assert.equal(digest(release), guest.hash, 'Stale Wasm artifact for ' + id);
  }
  return { iframe: pins, wasm: wasmPins };
}

// A minifier can map a comma expression to only its first source line. A second
// run keeps the statements separate. Supply the registry in memory, leaving
// every generated release file and the original guest measurement untouched.
export async function unminifiedGuests(root, released) {
  const devices = [];
  for (const { id, hash, protocol, projection } of released) {
    const device = await buildModule(join(root, 'devices', id), { id, minify: false });
    assert.notEqual(device.hash, hash, 'Unexpected identical release and diagnostic bytes for ' + id);
    devices.push({ ...device, protocol, projection });
  }
  const generated = normalizePath(join(root, 'apps/studio/src/generated'));
  const plugin = {
    name: 'unminified-guests', enforce: 'pre',
    load(id) {
      const path = normalizePath(id);
      if (path === generated + '/devices.ts') return 'export const BUNDLED_DEVICES = ' + JSON.stringify(devices) + ';';
      if (path === generated + '/device-pins.ts') return devicePins(devices);
    },
  };
  return { devices, plugin };
}

async function scriptMap(root, device, minify) {
  const dir = join(root, 'devices', device.id);
  const { outputFiles } = await build({ ...await bundleOptions(dir, minify), sourcemap: 'external' });
  const script = outputFiles.find(file => file.path.endsWith('.js'));
  const sourceMap = JSON.parse(outputFiles.find(file => file.path.endsWith('.js.map')).text);
  const embedded = device.html.match(/<script>([\s\S]*)<\/script>/)?.[1];
  assert(script?.text === embedded, 'Cannot attribute changed device bytes for ' + device.id);
  // esbuild resolves symlinks in the output path (e.g. /var on macOS).
  // Keep the source map relative to the root used by the source inventory.
  return { path: join(dir, 'dist/main.js'), code: script.text, sourceMap };
}

async function mergeGuest(map, { root, sources, id }, { path, code, sourceMap, profile }) {
  verifyEmbeddedMap({ root, sources }, { path, sourceMap });
  const data = await sourceCoverage(path, profile ? [profile] : [], sourceMap, code);
  const mapped = Object.entries(data).filter(([file]) => sources.has(file));
  const deviceRoot = join(root, 'devices', id, 'src') + sep;
  const local = mapped.filter(([file]) => file.startsWith(deviceRoot));
  assert(local.length > 0, 'Missing source map for ' + id);
  for (const [, counters] of mapped) map.addFileCoverage(counters);
  // Executing the shared SDK alone cannot establish that the module ran.
  return local.some(([, counters]) => Object.values(counters.s).some(count => count > 0));
}

export async function componentCoverage(device, trace) {
  const map = createCoverageMap();
  assert(await mergeGuest(map, device, trace), 'No executed component code for ' + device.id);
  return map;
}

export async function guestCoverage({ root, sources, devices, profiles, minify = true }) {
  const map = createCoverageMap();
  const measured = [], unmeasured = [];
  for (const device of devices) {
    const script = await scriptMap(root, device, minify);
    const profile = profiles.get(digest(script.code));
    const hit = await mergeGuest(map, { root, sources, id: device.id }, { ...script, profile });
    if (hit) measured.push(device.id);
    else unmeasured.push(device.id);
  }
  return { map, measured, unmeasured };
}
