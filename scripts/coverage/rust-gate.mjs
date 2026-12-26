// Validate the full report without altering any of the recorded measurements.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { hit, lineUnion } from './rust-lines.mjs';
import { root } from './rust-tools.mjs';
import { wasmTests } from '../rust/modules.mjs';

export function requireFullSelection(selection) {
  assert.deepEqual(selection, { full: true, target: 'both', crates: null, testFilters: [] },
    '--require-full needs both targets, every crate and no test filters');
}

function sameMembers(actual, expected, label) {
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'Incomplete ' + label);
}

// Cross-check Cargo's workspace membership against the source tree. Discover
// files independently of the exported maps, including those with no counters.
export function coverageInventory(crates) {
  const manifests = globSync(['rust/*/Cargo.toml', 'apps/desktop/*/Cargo.toml'], { cwd: root });
  const sources = globSync(['rust/*/src/**/*.rs', 'apps/desktop/*/src/**/*.rs'], { cwd: root });
  const owners = crates.map(c => relative(root, c.directory));
  sameMembers(owners, manifests.map(dirname), 'Rust package inventory');
  sameMembers(owners, new Set(sources.map(file => file.split('/src/')[0])), 'Rust source directories');
  return crates.map(({ directory, name, wasm }) => {
    const path = relative(root, directory);
    const mode = path.startsWith('rust/') ? 'native-rust' : 'native-' + basename(path);
    const files = sources.filter(file => file.startsWith(path + '/src/'));
    return { name, mode, files, module: wasm.length ? name.replaceAll('-', '_') + '.wasm' : undefined };
  });
}

// These files must still appear in the inventory. Only require an LLVM map
// where a file defines executable Rust for the selected target. Any counters
// LLVM does emit always participate, including for these files.
const declarations = new Set(['community', 'edits', 'project', 'routing', 'signal'].map(c => 'rust/' + c + '/src/lib.rs'));
const wasmOnly = new Set([
  'rust/arrangement/src/bindings.rs', 'rust/arrangement/src/browser.rs', 'rust/edits/src/web.rs',
  'rust/engine/src/lib.rs', 'rust/export/src/web.rs', 'rust/planner/src/bindings.rs',
  'rust/signal/src/web.rs', 'rust/verification/src/wasm.rs',
]);
const nativeOnly = new Set([
  'rust/arrangement/src/native.rs', 'rust/signal/src/math.rs',
  'rust/verification/src/bin/wubl-verify.rs', 'rust/verification/src/stdio.rs',
]);

function testModule(file, scopes) {
  if (!scopes?.length) return false;
  // Nested modules inherit #[cfg(test)] from the enclosing mod tests.
  if (['rust/planner/src/tests', 'apps/desktop/audio/src/mixer/tests'].includes(dirname(file))) return true;
  const whole = scopes.find(([first]) => first === 1);
  if (!whole) return false;
  const source = readFileSync(join(root, file), 'utf8');
  return whole[1] === source.split('\n').length - Number(source.endsWith('\n'));
}

function needsMapping({ file, testScopes }, mode) {
  if (declarations.has(file) || testModule(file, testScopes)) return false;
  return !(mode.startsWith('native-') ? wasmOnly : nativeOnly).has(file);
}

export function checkTarget(result, crates) {
  const { mode, files } = result;
  assert(crates.length && hit(result.raw?.lines.count) && hit(result.production?.lines.count), 'Empty ' + mode);
  sameMembers(Object.keys(result.crates), crates.map(c => c.name), mode + ' crate list');
  const expected = crates.flatMap(c => c.files.map(file => c.name + ':' + file));
  sameMembers(files.map(f => f.crate + ':' + f.file), expected, mode + ' source inventory');
  for (const row of files) {
    if (!row.production?.lines.count && !needsMapping(row, mode)) continue;
    assert(row.status === 'mapped' && hit(row.production?.lines.count) && row.sourceLines?.mapped.length,
      mode + ' has no production mapping for ' + row.file);
  }
  for (const { name, files: sources } of crates) {
    const entry = result.crates[name];
    const rows = files.filter(f => f.crate === name);
    assert.equal(entry.files.inventory, sources.length, mode + ' inventory for ' + name);
    assert.equal(entry.files.mapped, rows.filter(f => f.status === 'mapped').length, mode + ' maps for ' + name);
    const total = rows.reduce((n, row) => n + (row.production?.lines.count ?? 0), 0);
    assert.equal(entry.production.lines.count, total, mode + ' production counts for ' + name);
    if (total) assert(hit(entry.production.lines.covered), mode + ' never executed ' + name);
  }
}

function checkStandalone(supplemental, inventory) {
  const runs = supplemental?.results ?? [];
  sameMembers(runs.map(r => r.mode), ['wasm-mixer', 'wasm-planner'], 'standalone Wasm profiles');
  for (const run of runs) {
    const spec = wasmTests.find(test => test.mode === run.mode);
    assert(spec && run.snapshots === 1 && run.modules.length === 1 && hit(run.tests), 'Missing tests for ' + run.mode);
    const [binary] = run.modules;
    assert(binary.endsWith('.wasm') && basename(binary, '.wasm').split('-')[0] === spec.test,
      'Wrong standalone binary for ' + run.mode);
    const owner = inventory.find(c => c.name === spec.crate);
    assert(owner && hit(run.crates[owner.name]?.production.lines.covered), 'No direct hits for ' + spec.crate);
    // The test crate needs its full inventory. Also check every linked source
    // that Cargo emitted for this binary's dependency features.
    const mapped = new Set(run.files.filter(f => f.status === 'mapped').map(f => f.file));
    const linked = inventory.filter(c => c.mode === 'native-rust' && c !== owner)
      .map(c => ({ ...c, files: c.files.filter(file => mapped.has(file)) })).filter(c => c.files.length);
    checkTarget(run, [owner, ...linked]);
    checkLines(run.mode, run.sourceLines, [run], false);
  }
  checkLines('standalone Wasm', supplemental.sourceLines, runs, false);
}

function checkMeasurements({ results, supplemental }, inventory) {
  sameMembers(new Set(inventory.map(c => c.mode)), ['native-rust', 'native-audio', 'native-social'], 'native package groups');
  sameMembers(results.map(r => r.mode), ['native-rust', 'native-audio', 'native-social', 'wasm'], 'target list');
  for (const run of results) {
    const scope = run.mode === 'wasm' ? 'native-rust' : run.mode;
    const crates = inventory.filter(c => c.mode === scope);
    checkTarget(run, crates);
    if (run.mode === 'wasm') {
      const expected = crates.map(c => c.module).filter(Boolean);
      assert(expected.length && hit(run.snapshots), 'Missing studio Wasm profiles');
      sameMembers(run.modules.map(file => basename(file)), expected, 'studio Wasm modules');
    }
    if (run.mode === 'native-audio') assert(hit(run.independentUnits?.lines.covered), 'Missing audio unit profile');
  }
  checkStandalone(supplemental, inventory);
}

function totals({ count, covered, crates, files }) {
  return { count, covered, crates, files: files.map(({ file, crate, count, covered, missing }) =>
    ({ file, crate, count, covered, missing })) };
}

// LLVM may drop unreferenced generic functions without leaving a zero counter.
// Check every added or modified function against the union of real mappings.
export function checkFunctionMaps({ functions, results, supplemental }, packages) {
  const files = packages.flatMap(pkg => pkg.files);
  sameMembers(Object.keys(functions ?? {}), files, 'Rust syntax inventory');
  const rows = [...results, ...(supplemental?.results ?? [])].flatMap(run => run.files);
  const missing = [];
  for (const file of files) {
    const records = rows.filter(row => row.file === file);
    if (testModule(file, records[0]?.testScopes)) continue;
    const spans = records.flatMap(row => row.sourceLines?.mapped ?? []);
    for (const [start, end] of functions[file]) {
      assert(hit(start) && hit(end) && end >= start, 'Invalid function span for ' + file);
      if (!spans.some(([a, b]) => a <= end && b >= start)) missing.push([file, start, end]);
    }
  }
  assert.deepEqual(missing, [], 'New Rust functions without LLVM mapping');
}

export function checkLines(label, summary, runs, requireAll = true) {
  assert(hit(summary?.count) && hit(summary.covered), 'No production lines measured for ' + label);
  const measured = lineUnion(runs);
  assert.deepEqual(totals(summary), totals(measured), 'Inconsistent source inventory or counts for ' + label);
  if (!requireAll || summary.covered === summary.count) return;
  const gaps = summary.files.filter(row => row.missing.length).map(row => row.file + ' ' + JSON.stringify(row.missing));
  assert.fail(label + ' covered ' + summary.covered + '/' + summary.count + ' production lines. ' + gaps.join(', '));
}

export function requireCoverage(report, inventory) {
  requireFullSelection(report.selection);
  assert(report.complete === true && report.failures.length === 0, 'Incomplete Rust coverage run');
  checkMeasurements(report, inventory);
  const { results, sourceLines, supplemental } = report;
  const native = results.filter(r => r.mode.startsWith('native-'));
  const studio = results.filter(r => r.mode === 'wasm');
  checkLines('union', sourceLines, results);
  for (const { name } of inventory) assert(hit(sourceLines.crates[name]?.count), 'No production lines for ' + name);
  checkLines('native', sourceLines.native, native);
  checkLines('studio and worklet Wasm', sourceLines.wasm, studio, false);
  checkLines('Wasm including standalone tests', supplemental.withStudio, [...studio, ...supplemental.results]);
  checkFunctionMaps(report, inventory);
}
