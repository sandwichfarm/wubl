import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const { values } = parseArgs({ options: {
  reference: { type: 'string' }, rows: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
} });
if (!values.reference || values.help) {
  console.error('Usage: node tests/parity/devices/compare.mjs --reference=<checkout or device-runtime.ts> [--rows]');
  process.exit(values.help ? 0 : 1);
}

function generatedSdk(path) {
  const resolved = resolve(path);
  const sdk = statSync(resolved).isDirectory() ? join(resolved, 'apps/studio/src/generated/device-runtime.ts') : resolved;
  assert.ok(existsSync(sdk), 'Run pnpm devices in the reference checkout to generate ' + sdk);
  return sdk;
}

// Follow the production entry inventory. An entry without a definition must
// fail to bundle, so adding a device cannot silently reduce parity coverage.
async function bundle(reference) {
  const ids = readdirSync(join(root, 'devices'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(entry.parentPath, entry.name, 'src/main.ts')))
    .map(entry => entry.name).sort();
  assert.ok(ids.length, 'No bundled devices found');
  const contents = [
    "import { run } from './tests/parity/devices/session.mjs';",
    "import { standalone } from './tests/parity/devices/standalone.mjs';",
    `import { DEVICE_RUNTIME } from ${JSON.stringify(reference)};`,
    ...ids.map((id, i) => `import { definition as d${i} } from ${JSON.stringify('./devices/' + id + '/src/device.ts')};`),
    `const devices = [${ids.map((id, i) => `[${JSON.stringify(id)}, d${i}]`).join(',')}];`,
    "if (process.argv[2] === 'standalone') await standalone(devices); else run(DEVICE_RUNTIME, devices);",
  ].join('\n');
  const result = await build({ stdin: { contents, resolveDir: root }, write: false, bundle: true, platform: 'node', format: 'esm' });
  return result.outputFiles[0].contents;
}

// Separate processes give each SDK its own device globals. Feed the bundle
// through stdin so neither checkout needs generated comparison artifacts.
function measure(input, transport) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-', transport], {
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024,
  });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, transport + ' device run failed');
  return JSON.parse(child.stdout);
}

const source = await bundle(generatedSdk(values.reference));
const legacy = measure(source, 'legacy');
const flow = measure(source, 'flow');
const direct = measure(source, 'standalone');
assert.deepEqual(flow.common, legacy.common);
assert.equal(direct.rows.length, legacy.common.length);
for (const [i, row] of direct.rows.entries()) assert.deepEqual(row, legacy.common[i], 'Standalone parity for ' + row.id);
assert.equal(flow.rows.length, legacy.rows.length);
for (const [index, row] of flow.rows.entries()) {
  const label = [row.id, row.offline ? 'offline' : 'live', row.encoding].join(' ');
  assert.deepEqual(row, legacy.rows[index], 'Device parity mismatch for ' + label);
}
const sum = key => flow.rows.reduce((total, row) => total + row[key], 0);
const digest = key => createHash('sha256').update(flow.rows.map(row => row[key]).join('\n')).digest('hex');
console.log(JSON.stringify({
  referenceSDK: legacy.referenceSDK, devices: new Set(flow.rows.map(row => row.id)).size, cases: flow.rows.length,
  framesPerTransport: sum('frames'), pullsPerTransport: sum('pulls'), packetsPerTransport: sum('packets'),
  reportsPerTransport: sum('reports'), transfers: { legacy: legacy.transfers, flow: flow.transfers },
  pcmDigest: digest('pcm'), controlDigest: digest('controls'),
  standalone: { cases: direct.rows.length, transfers: direct.transfers, ...(values.rows ? { rows: direct.rows } : {}) },
  ...(values.rows ? { rows: flow.rows } : {}),
}, null, 2));
