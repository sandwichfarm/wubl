// An inline NIP-5D script has no asset URL. Match the exact bytes V8 saw
// to the published Web payload, then independently verify its esbuild map.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { build } from 'esbuild';
import { normalizePath } from 'vite';
import { buildModule } from '../../packages/cli/src/build.ts';
import { sourceCoverage } from './web-map.mjs';

export const digest = code => createHash('sha256').update(code).digest('hex');

// A minifier can map a comma expression to only its first source line. A second
// run keeps the statements separate. Supply the registry in memory, leaving
// every generated release file and the original guest measurement untouched.
export async function unminifiedGuests(root, released) {
  const devices = [];
  for (const { id, hash } of released) {
    const device = await buildModule(join(root, 'devices', id), { id, minify: false });
    assert.notEqual(device.hash, hash, 'Unexpected identical release and diagnostic bytes for ' + id);
    devices.push(device);
  }
  const registry = normalizePath(join(root, 'apps/studio/src/generated/devices.ts'));
  const plugin = {
    name: 'unminified-guests', enforce: 'pre',
    load(id) {
      if (normalizePath(id) === registry) return 'export const BUNDLED_DEVICES = ' + JSON.stringify(devices) + ';';
    },
  };
  return { devices, plugin };
}

async function scriptMap(root, device, minify) {
  const dir = join(root, 'devices', device.id);
  const plugin = join(dir, 'build.mjs');
  const { outputFiles } = await build({
    // esbuild prints source filenames relative to its working directory
    // in the unminified IIFE. Use the same paths and cwd as buildModule.
    entryPoints: [join(dir, 'src/main.ts')], outdir: join(dir, 'dist'), write: false,
    bundle: true, format: 'iife', minify, target: 'es2022', legalComments: 'none',
    sourcemap: 'external', loader: { '.woff': 'dataurl', '.woff2': 'dataurl' },
    plugins: existsSync(plugin) ? [(await import(pathToFileURL(plugin))).default] : [],
  });
  const script = outputFiles.find(file => file.path.endsWith('.js'));
  const sourceMap = JSON.parse(outputFiles.find(file => file.path.endsWith('.js.map')).text);
  const embedded = device.html.match(/<script>([\s\S]*)<\/script>/)?.[1];
  assert(script?.text === embedded, 'Cannot attribute changed device bytes for ' + device.id);
  // esbuild resolves symlinks in the output path (e.g. /var on macOS).
  // Keep the source map relative to the root used by the source inventory.
  return { path: join(dir, 'dist/main.js'), code: script.text, sourceMap };
}

async function mergeGuest(map, { root, sources, id }, { path, code, sourceMap, profile }) {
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
