// Native unit tests and the public Wasm ABI run in private target directories.
// The ordinary release and its admission tests never load the profiling export.
import assert from 'node:assert/strict';
import { copyFileSync, globSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { guestLink, guestModules } from '../../flow-guests/build.mjs';
import { changedFiles } from './changed-files.mjs';
import { checkFunctionMaps, checkLines, checkTarget } from './rust-gate.mjs';
import { changedFunctions } from './rust-audit.mjs';
import { sourceCoverage, unmappedSources } from './rust-lines.mjs';
import { nativeReport, readScopes } from './rust-native.mjs';
import { describe, inventoryFiles } from './rust-report.mjs';
import { changesSince, markdown } from './rust-summary.mjs';
import { cargo, inventory, output, root, toolchain } from './rust-tools.mjs';
import { exportProfiles, runtime } from './rust-wasm.mjs';
import { sourceIdentity, verifyIdentity } from './source-identity.mjs';

const directory = 'flow-guests';
const cwd = join(root, directory);
const target = 'wasm32-unknown-unknown';
const out = join(root, 'test-results/coverage/guests');

function buildGuests({ env, temp }) {
  // Keep the conformance suite's render budget intact under LLVM probes.
  // Native builds independently report the unoptimized debug mappings.
  const flags = runtime({ ...env, CARGO_PROFILE_DEV_OPT_LEVEL: '1' });
  return guestModules.map(([name, filename]) => {
    cargo(['rustc', '--locked', '--lib', '--target', target, '-p', 'wubl-flow-' + name, '--', ...guestLink],
      { cwd, env: flags });
    const file = join(temp, filename);
    copyFileSync(join(env.CARGO_TARGET_DIR, target, 'debug', 'wubl_flow_' + name + '.wasm'), file);
    return file;
  });
}

function wasmGuests(options) {
  const modules = buildGuests(options);
  const profiles = join(options.temp, 'profiles');
  mkdirSync(profiles);
  const hook = import.meta.resolve('../../tests/coverage/rust-standalone.mjs');
  const tests = globSync('tests/*.test.mjs', { cwd }).sort();
  assert(tests.length, 'Missing Wasm ABI tests');
  output(process.execPath, ['--import', hook, '--test', '--test-concurrency=1', ...tests], {
    cwd, inherit: true, env: { WUBL_PROFILES: profiles, WUBL_FLOW_GUEST_DIR: options.temp },
  });
  const snapshots = globSync('*.profraw', { cwd: profiles }).length;
  assert(snapshots > 0, 'No Wasm guest reported counters');
  const result = exportProfiles(options, 'wasm', modules, profiles);
  return { ...result, snapshots, tests, scopes: options.scopes };
}

function collect({ temp, suites, files, scopes }) {
  const failures = [];
  const results = [];
  for (const [mode, run] of suites) {
    const env = { CARGO_TARGET_DIR: join(temp, mode), CARGO_INCREMENTAL: '0', CARGO_PROFILE_DEV_DEBUG: '0' };
    try {
      const measurement = run({ temp, env, out, scopes });
      results.push(describe(measurement, files));
    } catch (error) {
      failures.push({ mode, message: error.message });
      console.error(error);
    }
  }
  return { complete: !failures.length, failures, results };
}

export function guestInventory(crates) {
  const manifests = globSync('*/Cargo.toml', { cwd }).sort();
  const owners = crates.map(crate => relative(cwd, join(crate.directory, 'Cargo.toml'))).sort();
  assert.deepEqual(owners, manifests, 'Missing FLOW guest workspace member');
  const sources = globSync('flow-guests/*/src/**/*.rs', { cwd: root });
  const packages = crates.map(({ directory, name }) => {
    const path = relative(root, directory);
    const files = sources.filter(file => file.startsWith(path + '/src/'));
    assert(files.length, 'No Rust sources for ' + name);
    return { name, files };
  });
  assert.equal(packages.flatMap(p => p.files).length, sources.length, 'Unowned guest source');
  return packages;
}

export function requireGuests(report, packages, expectedModules) {
  assert(report.complete && !report.failures.length, 'Incomplete guest coverage run');
  const { results, sourceLines } = report;
  assert.deepEqual(results.map(r => r.mode).sort(), ['native-flow-guests', 'wasm'], 'Missing guest target');
  for (const result of results) checkTarget(result, packages);
  const wasm = results.find(r => r.mode === 'wasm');
  assert(wasm.snapshots > 0 && wasm.tests.length, 'Missing Wasm guest tests or profiles');
  assert.deepEqual(wasm.modules.map(file => basename(file)).sort(), [...expectedModules].sort(), 'Missing guest binary');
  checkLines('guest union', sourceLines, results);
  checkLines('guest native', sourceLines.native, results.filter(r => r !== wasm));
  checkLines('guest Wasm', sourceLines.wasm, [wasm]);
  checkFunctionMaps(report, packages);
}

function runCoverage(temp, revision) {
  const crates = inventory(directory);
  const files = inventoryFiles(crates);
  const paths = files.map(f => f.path);
  const identity = sourceIdentity(root, paths);
  const { base, head, changes } = changesSince(revision, files);
  const scopes = readScopes(paths, { CARGO_TARGET_DIR: join(temp, 'scopes') });
  const suites = [
    ['native', options => nativeReport({ ...options, directory, crates })],
    ['wasm', wasmGuests],
  ];
  const report = collect({ temp, suites, files, scopes: scopes.tests });
  verifyIdentity(identity, root, inventoryFiles(inventory(directory)).map(f => f.path));
  const sourceLines = sourceCoverage(report.results, changes);
  const compiler = output('rustc', ['+' + toolchain, '-vV']).trim();
  const evidence = { ...report, base, head, identity, compiler, toolchain, sourceLines, wasmOptLevel: 1 };
  evidence.functions = changedFunctions(scopes, changes);
  evidence.unmappedChanges = unmappedSources(report.results, identity, changes);
  writeFileSync(join(out, 'summary.json'), JSON.stringify(evidence, null, 2) + '\n');
  writeFileSync(join(out, 'summary.md'), markdown(evidence));
  writeFileSync(join(out, 'changed-files.md'), changedFiles(evidence));
  const rows = { union: sourceLines, native: sourceLines.native, wasm: sourceLines.wasm };
  console.table(Object.entries(rows).map(([target, row]) => ({ target, covered: row?.covered, count: row?.count })));
  console.log(join(out, 'summary.json'));
  requireGuests(evidence, guestInventory(crates), guestModules.map(([, file]) => file));
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    base: { type: 'string', default: process.env.SLOP_BASE ?? 'origin/feat/rust-port' },
  } });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const temp = mkdtempSync(join(root, 'test-results/guest-coverage-'));
  try {
    runCoverage(temp, values.base);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
