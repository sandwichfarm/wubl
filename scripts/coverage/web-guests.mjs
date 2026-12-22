// An inline NIP-5D script has no asset URL. Match the exact bytes V8 saw
// to the published Web payload, then independently verify its esbuild map.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { build } from 'esbuild';
import { sourceCoverage } from './web-map.mjs';

export const digest = code => createHash('sha256').update(code).digest('hex');

async function scriptMap(root, device) {
  const dir = join(root, 'devices', device.id);
  const plugin = join(dir, 'build.mjs');
  const { outputFiles } = await build({
    absWorkingDir: dir, entryPoints: ['src/main.ts'], outdir: 'dist', write: false,
    bundle: true, format: 'iife', minify: true, target: 'es2022', legalComments: 'none',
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

export async function guestCoverage({ root, sources, devices, profiles }) {
  const map = createCoverageMap();
  const measured = [], unmeasured = [];
  for (const device of devices) {
    const { path, code, sourceMap } = await scriptMap(root, device);
    const profile = profiles.get(digest(code));
    const data = await sourceCoverage(path, profile ? [profile] : [], sourceMap, code);
    const mapped = Object.entries(data).filter(([file]) => sources.has(file));
    const deviceRoot = join(root, 'devices', device.id, 'src') + sep;
    const local = mapped.filter(([file]) => file.startsWith(deviceRoot));
    assert(local.length > 0, 'Missing source map for ' + device.id);
    // Executing the shared SDK alone cannot establish that the module ran.
    const hit = local.some(([, counters]) => Object.values(counters.s).some(count => count > 0));
    if (hit) measured.push(device.id);
    else unmeasured.push(device.id);
    for (const [, counters] of mapped) map.addFileCoverage(counters);
  }
  return { map, measured, unmeasured };
}
