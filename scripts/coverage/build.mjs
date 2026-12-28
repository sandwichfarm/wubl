// Exercise the actual generators. Staging a fresh resolver fixture prevents
// coverage from updating a developer's linked FLOW or needing a network fetch.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { builtins } from '../device-registry.ts';
import { changedFiles } from './changed-files.mjs';
import { changesSince } from './rust-summary.mjs';
import { root } from './rust-tools.mjs';
import { digest, sourceIdentity, verifyIdentity } from './source-identity.mjs';
import { nodeCoverage } from './web-map.mjs';
import { summary, uncoveredLines } from './web-report.mjs';

const output = join(root, 'test-results/coverage/build');
const production = [
  'scripts/flow-source.mjs',
  'scripts/build-flow-guests.mjs',
  'scripts/build-devices.mjs',
  'scripts/flow/legacy-guest.mjs',
  'scripts/device-registry.ts',
  'flow-guests/build.mjs',
  'apps/studio/vite.config.ts',
  'apps/studio/wasm.ts',
];

// The fixture can be restored by CI on a second machine. A rebuild that
// silently replaced its hashes would invalidate the later Web measurement.
function releases() {
  const files = [
    ...builtins.map(id => 'devices/' + id + '/dist/device.html'),
    ...['acid', 'fx-saturate'].map(id => 'flow-guests/dist/' + id + '.wasm'),
    ...['devices', 'device-pins', 'device-runtime', 'wasm-devices', 'legacy-devices']
      .map(name => 'apps/studio/src/generated/' + name + '.ts'),
    ...['compiled', 'device'].map(name => 'packages/host/src/generated/' + name + '-policies.ts'),
    'packages/host/src/generated/legacy-guest.ts',
    'apps/studio/public/flow-notices.txt',
  ];
  return Object.fromEntries(files.map(path => [path, digest(readFileSync(join(root, path)))]));
}

function inventory(base) {
  const sources = new Set(production.map(file => resolve(root, file)));
  const paths = [...sources].map(path => ({ path }));
  const revision = changesSince(base, paths);
  const changes = new Map([...revision.changes].map(([file, change]) => [resolve(root, file), change]));
  return { ...revision, root, sources, changes, identity: sourceIdentity(root, sources) };
}

function fixture(temp) {
  const fixture = join(temp, 'scripts/flow-source.mjs');
  const vendor = join(temp, 'vendor');
  const source = join(root, 'scripts/flow-source.mjs');
  mkdirSync(dirname(fixture));
  mkdirSync(vendor);
  symlinkSync(dirname(fixture), join(vendor, 'flow'), 'junction');
  copyFileSync(join(root, 'vendor/flow.json'), join(vendor, 'flow.json'));
  copyFileSync(source, fixture);
  assert.equal(digest(readFileSync(fixture)), digest(readFileSync(source)));
  return { fixture, source };
}

async function collect(temp, sources) {
  const directory = join(temp, 'profiles');
  const { source, fixture: copy } = fixture(temp);
  const env = { ...process.env, NODE_V8_COVERAGE: directory };
  const run = (args, options = {}) => execFileSync(process.execPath, args, {
    cwd: root, env, stdio: 'inherit', ...options,
  });
  run(['--test', 'tests/tooling/flow-source.test.mjs']);
  run([copy], { env: { ...env, CI: '', GIT_ALLOW_PROTOCOL: 'file' } });
  run(['scripts/build-flow-guests.mjs']);
  run(['scripts/build-devices.mjs']);
  const vite = dirname(fileURLToPath(import.meta.resolve('vite/package.json')));
  run([join(vite, 'bin/vite.js'), 'build', '--configLoader', 'native', '--outDir', join(temp, 'studio')],
    { cwd: join(root, 'apps/studio') });
  return nodeCoverage(directory, sources, new Map([[copy, source]]));
}

export function requireBuild(report) {
  assert(Object.keys(report.files).length, 'Empty build inventory');
  assert.deepEqual(report.failures, [], 'Failed build measurement');
  assert.deepEqual(report.unmapped, [], 'Missing build maps');
  assert.deepEqual(uncoveredLines(report, 'all', { onlyChanges: true }), [], 'Uncovered build additions');
  for (const [file, row] of Object.entries(report.files)) {
    assert(row.lines.covered > 0, 'No execution evidence for ' + file);
  }
}

// Files from an independent CI job can live under a different checkout path.
// Persist only repository-relative keys and reject unrecognised locations.
export function buildCounters(map) {
  return Object.fromEntries(map.files().map(file => {
    const path = relative(root, file);
    return [path, { ...map.fileCoverageFor(file).toJSON(), path }];
  }));
}

export function replayBuild(counters, current) {
  const entries = Object.entries(counters).map(([file, data]) => {
    const path = resolve(root, file);
    assert(file === relative(root, path) && file === data.path && current.sources.has(path),
      'Unexpected build counter for ' + file);
    return [path, { ...data, path }];
  });
  return summary(current, { node: createCoverageMap(Object.fromEntries(entries)) });
}

// Recompute from the retained map. A stale report or removed counter cannot
// silently produce a clean combined report after another product commit.
export function checkBuild(report) {
  const current = inventory(report.base);
  verifyIdentity(report.identity, root, current.sources);
  assert.deepEqual(releases(), report.assets, 'Different generated assets at publication');
  const counters = JSON.parse(readFileSync(join(output, 'build.json'), 'utf8'));
  const replay = replayBuild(counters, current);
  assert.deepEqual(replay.files, report.files, 'Build evidence differs from counters');
  assert.deepEqual(replay.lines, report.lines, 'Inconsistent build totals');
  requireBuild(report);
}

async function measure(base) {
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  const result = join(output, 'summary.json');
  writeFileSync(result, JSON.stringify({ failures: ['Collection did not complete'] }));
  const initial = inventory(base);
  const assets = releases();
  const temp = mkdtempSync(join(output, 'run-'));
  try {
    const node = await collect(temp, initial.sources);
    verifyIdentity(initial.identity, root, initial.sources);
    const report = { ...summary(initial, { node }), failures: [], node: process.version, assets };
    const current = releases();
    for (const [file, hash] of Object.entries(assets)) {
      if (current[file] !== hash) report.failures.push('Changed release bytes for ' + file);
    }
    writeFileSync(join(output, 'build.json'), JSON.stringify(buildCounters(node)));
    writeFileSync(result, JSON.stringify(report, null, 2) + '\n');
    writeFileSync(join(output, 'changed-files.md'), changedFiles(report));
    console.table(report.lines);
    requireBuild(report);
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    base: { type: 'string', default: process.env.SLOP_BASE ?? 'origin/feat/rust-port' },
  } });
  await measure(values.base);
}
