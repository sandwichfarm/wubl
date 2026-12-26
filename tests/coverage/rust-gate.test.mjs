import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { coverageInventory, requireCoverage, requireFullSelection } from '../../scripts/coverage/rust-gate.mjs';
import { sourceCoverage, supplementalCoverage } from '../../scripts/coverage/rust-lines.mjs';
import { requireGuests } from '../../scripts/coverage/rust-guests.mjs';
import { changedFiles } from '../../scripts/coverage/changed-files.mjs';

const selection = { full: true, target: 'both', crates: null, testFilters: [] };
const mixer = { mode: 'native-rust', name: 'wubl-mixer', files: ['rust/mixer/src/lib.rs'] };
const planner = { mode: 'native-rust', name: 'wubl-planner', files: ['rust/planner/src/window.rs'] };
const time = { mode: 'native-rust', name: 'wubl-time', files: ['rust/time/src/lib.rs'] };
const engine = { mode: 'native-rust', name: 'wubl-engine', files: ['rust/engine/src/lib.rs'], module: 'wubl_engine.wasm' };
const audio = { mode: 'native-audio', name: 'wubl-audio', files: ['apps/desktop/audio/src/system.rs'] };
const relay = { mode: 'native-social', name: 'wubl-relay', files: ['apps/desktop/social/src/main.rs'] };
const workspace = [mixer, engine, planner, time];
const inventory = [...workspace, audio, relay];
const metrics = (count, covered = count) => ({ lines: { count, covered } });

function profile(mode, packages, { gaps = [], audioLines = 2 }) {
  const crates = {};
  const files = [];
  let total = 0;
  let hits = 0;
  for (const { name: crate, files: [file] } of packages) {
    // The engine entry point has no native functions. Its library re-exports
    // are measured in the owning crates.
    const unmapped = crate === engine.name && mode === 'native-rust';
    const count = unmapped ? 0 : crate === audio.name ? audioLines : 2;
    const miss = gaps.includes(mode) || ([mixer.name, planner.name].includes(crate) && mode === 'wasm');
    const covered = count && miss ? count - 1 : count;
    const production = metrics(count, covered);
    crates[crate] = { files: { inventory: 1, mapped: Number(!unmapped) }, production };
    const sourceLines = { mapped: [[1, count]], covered: [[1, covered]] };
    files.push(unmapped ? { file, crate, status: 'no LLVM mapping' } : { file, crate, status: 'mapped', production, sourceLines });
    total += count;
    hits += covered;
  }
  return { mode, files, crates, raw: metrics(total, hits), production: metrics(total, hits) };
}

function report(options = {}) {
  const studio = { ...profile('wasm', workspace, options), snapshots: 3, modules: ['target/' + engine.module] };
  const supplemental = [
    { ...profile('wasm-mixer', [mixer], options), snapshots: 1, modules: ['mix.wasm'], tests: 6 },
    { ...profile('wasm-planner', [planner, time], options), snapshots: 1, modules: ['parameters.wasm'], tests: 2 },
  ];
  const results = [
    studio,
    profile('native-rust', workspace, options),
    { ...profile('native-audio', [audio], options), independentUnits: metrics(1) },
    profile('native-social', [relay], options),
  ];
  return {
    selection, complete: true, failures: [], results, sourceLines: sourceCoverage(results),
    functions: Object.fromEntries(inventory.flatMap(pkg => pkg.files).map(file => [file, [[1, 2]]])),
    supplemental: supplementalCoverage(results, supplemental),
  };
}

test('Rust tables preserve changed-line denominators, missing probes and physical additions', () => {
  const file = 'rust/time/src/lib.rs';
  const sourceLines = sourceCoverage([profile('native-rust', [time], { gaps: ['native-rust'] })],
    new Map([[file, new Set([2, 3, 4, 5])]]));
  const table = changedFiles({ sourceLines, identity: { sha256: 'fixture' }, unmappedChanges: { [file]: [3, 4, 5] } });
  assert.ok(table.includes('| modified | 1/2 | 0/1 | 2 | 3–5 |'));
});

test('guest gates require complete native and Wasm counts independently', () => {
  const files = ['flow-guests/acid/src/lib.rs'];
  const packages = [{ name: 'wubl-flow-acid', files }];
  const modules = ['acid.wasm'];
  const native = profile('native-flow-guests', packages, {});
  const wasm = { ...profile('wasm', packages, {}), snapshots: 1, tests: ['abi.test.mjs'], modules };
  const verify = (results, status = {}) => requireGuests({
    complete: true, failures: [], sourceLines: sourceCoverage(results), results, functions: { [files[0]]: [[1, 1]] }, ...status,
  }, packages, modules);
  verify([native, wasm]);
  assert.throws(() => verify([native, wasm], { functions: { [files[0]]: [[4, 5]] } }), /without LLVM mapping/);
  assert.throws(() => verify([native]), /guest target/);
  assert.throws(() => verify([native, wasm], { complete: false }), /Incomplete/);
  assert.throws(() => verify([native, { ...wasm, snapshots: 0 }]), /profiles/);
  assert.throws(() => verify([native, { ...wasm, modules: [] }]), /binary/);
  assert.throws(() => verify([native, { ...wasm, files: [] }]), /inventory/);
  native.files[0].sourceLines.covered = [[1, 1]];
  wasm.files[0].sourceLines.covered = [[2, 2]];
  assert.throws(() => verify([native, wasm]), /guest native covered 1\/2/);
  wasm.files[0].sourceLines.covered = [[1, 1]];
  assert.throws(() => verify([native, wasm]), /guest union covered 1\/2/);
  native.files[0].sourceLines.covered = [[1, 2]];
  assert.throws(() => verify([native, wasm]), /guest Wasm covered 1\/2/);
});
test('accepts per-platform audio mappings and keeps primary Wasm misses visible', () => {
  for (const audioLines of [2, 300]) {
    const data = report({ audioLines });
    const before = structuredClone(data);
    requireCoverage(data, inventory);
    assert.deepEqual(data, before);
    assert.equal(data.sourceLines.native.count, 8 + audioLines);
    assert.equal(data.sourceLines.wasm.covered, 6);
    assert.equal(data.supplemental.withStudio.covered, 8);
  }
});

test('rejects scoped selections before collecting any profiles, even if marked full', () => {
  for (const filter of [{ full: false }, { target: 'native' }, { target: 'wasm' }, { crates: [mixer.name] },
    { testFilters: ['clock.test.ts'] }]) {
    assert.throws(() => requireFullSelection({ ...selection, ...filter }), /--require-full/);
  }
  const cli = spawnSync(process.execPath, ['scripts/coverage/rust.mjs', '--require-full', '--only=mixer'],
    { env: { ...process.env, PATH: '' }, encoding: 'utf8' });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /--require-full needs both targets/);
});

test('rejects incomplete collections and missing probe evidence', () => {
  const cases = [
    [r => { r.complete = false; }, /Incomplete Rust/],
    [r => r.failures.push({ name: 'wasm' }), /Incomplete Rust/],
    [r => r.results.pop(), /target list/],
    [r => { r.results[3] = r.results[2]; }, /target list/],
    [r => { r.results[0].snapshots = 0; }, /Wasm profiles/],
    [r => r.results[0].modules.pop(), /Wasm modules/],
    [r => { delete r.results[2].independentUnits; }, /audio unit/],
    [r => { delete r.supplemental; }, /standalone Wasm profiles/],
    [r => r.supplemental.results.pop(), /standalone Wasm profiles/],
    [r => { r.supplemental.results[0].tests = 0; }, /Missing tests for wasm-mixer/],
    [r => { r.supplemental.results[1].snapshots = 0; }, /Missing tests for wasm-planner/],
    [r => { r.supplemental.results[1].modules[0] = 'mix.wasm'; }, /Wrong standalone binary for wasm-planner/],
    [r => { r.supplemental.results[1].crates[planner.name].production.lines.covered = 0; }, /No direct hits/],
    [r => { r.supplemental.results[1].files.shift(); }, /wasm-planner source inventory/],
    [r => { r.supplemental.results[1].sourceLines.covered = 0; }, /No production lines measured for wasm-planner/],
    [r => { r.results[3].raw = metrics(0); }, /Empty native-social/],
  ];
  for (const [damage, reason] of cases) {
    const data = report();
    damage(data);
    assert.throws(() => requireCoverage(data, inventory), reason);
  }
});

test('rejects missing crates, sources and mappings even when remaining lines are covered', () => {
  assert.throws(() => coverageInventory([]), /package inventory/);
  const missingCrate = report();
  delete missingCrate.results[1].crates[engine.name];
  assert.throws(() => requireCoverage(missingCrate, inventory), /crate list/);
  const missingFile = report();
  missingFile.results[0].files.pop();
  assert.throws(() => requireCoverage(missingFile, inventory), /source inventory/);
  const unmapped = report();
  unmapped.results[0].files[1].status = 'no LLVM mapping';
  assert.throws(() => requireCoverage(unmapped, inventory), /no production mapping for rust\/engine/);
  const stale = report();
  stale.sourceLines.native.files.pop();
  assert.throws(() => requireCoverage(stale, inventory), /Inconsistent source inventory/);
});

test('requires a native mapping for the desktop verifier and counts any Wasm lines it emits', () => {
  const data = report();
  const file = 'rust/verification/src/stdio.rs';
  const verifier = { mode: 'native-rust', name: 'wubl-verification', files: [file] };
  data.functions[file] = [[1, 2]];
  const scope = [...inventory, verifier];
  const [studio, native] = data.results;
  const absent = { crate: verifier.name, file, status: 'no LLVM mapping' };
  studio.files.push(absent);
  studio.crates[verifier.name] = { files: { inventory: 1, mapped: 0 }, production: metrics(0) };
  const measured = profile('native-rust', [verifier], { gaps: [] });
  native.files.push(...measured.files);
  Object.assign(native.crates, measured.crates);
  data.sourceLines = sourceCoverage(data.results);
  data.supplemental = supplementalCoverage(data.results, data.supplemental.results);
  requireCoverage(data, scope);
  const untested = profile('wasm', [verifier], { gaps: ['wasm'] });
  studio.files.pop();
  studio.files.push(...untested.files);
  Object.assign(studio.crates, untested.crates);
  data.sourceLines = sourceCoverage(data.results);
  data.supplemental = supplementalCoverage(data.results, data.supplemental.results);
  assert.throws(() => requireCoverage(data, scope), /Wasm including standalone tests covered .*stdio.rs/);
  native.files.pop();
  native.files.push(absent);
  assert.throws(() => requireCoverage(data, scope), /native-rust has no production mapping.*stdio.rs/);
});

test('rejects zero counts and misses within each independent production denominator', () => {
  for (const select of [r => r.sourceLines, r => r.sourceLines.native, r => r.sourceLines.wasm,
    r => r.supplemental.sourceLines, r => r.supplemental.withStudio]) {
    const data = report();
    Object.assign(select(data), { count: 0, covered: 0 });
    assert.throws(() => requireCoverage(data, inventory), /No production lines/);
  }
  const fails = (gaps, message) => assert.throws(() => requireCoverage(report({ gaps }), inventory), message);
  fails(['native-social'], /union covered .*social\/src\/main.rs/);
  fails(['native-rust'], /union covered .*mixer\/src\/lib.rs/);
  fails(['wasm-mixer'], /Wasm including standalone tests covered .*mixer\/src\/lib.rs/);
  fails(['wasm-planner'], /Wasm including standalone tests covered .*planner\/src\/window.rs/);
  const nativeMiss = report();
  // Studio hits line 1. Native hits only line 2. Their union remains complete.
  nativeMiss.results[1].files[0].sourceLines.covered = [[2, 2]];
  nativeMiss.sourceLines = sourceCoverage(nativeMiss.results);
  assert.throws(() => requireCoverage(nativeMiss, inventory), /native covered .*mixer\/src\/lib.rs/);
});
