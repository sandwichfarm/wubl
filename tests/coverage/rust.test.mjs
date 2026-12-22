import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { combine, productionTotals } from '../../scripts/coverage/rust-native.mjs';
import { markdown } from '../../scripts/coverage/rust-summary.mjs';
import { lineUnion, lineView, sourceCoverage, supplementalCoverage } from '../../scripts/coverage/rust-lines.mjs';
import { describe } from '../../scripts/coverage/rust-report.mjs';

const file = join(process.cwd(), 'rust/time/src/lib.rs');

function metrics(lines, functions, regions, branches) {
  function pair([covered, count]) { return { covered, count }; }
  return { lines: pair(lines), functions: pair(functions), regions: pair(regions), branches: pair(branches) };
}

function fixture() {
  const product = metrics([3, 5], [1, 1], [4, 8], [1, 2]);
  const unit = metrics([8, 8], [1, 1], [10, 10], [0, 0]);
  const totals = combine([product, unit]);
  const functions = ['generic1', 'generic2', 'test'].map((name, i) => ({
    name, count: i === 1 ? 0 : 1, filenames: [file],
    regions: i === 2 ? [[12, 1, 20, 2, 1, 0, 0, 0]] : [[1, 1, 5, 2, i, 0, 0, 0]],
  }));
  const files = [{ filename: file, summary: totals, segments: [], branches: [[2, 4, 2, 9, 3, 0], [13, 1, 13, 7, 0, 0]] }];
  const report = [
    "File '" + file + "':",
    'Name Regions Miss Cover Lines Miss Cover Branches Miss Cover',
    'generic1 8 4 50% 5 2 60% 2 1 50%',
    'generic2 8 8 0% 5 5 0% 2 2 0%',
    'test 10 0 100% 8 0 100% 0 0 0%',
  ].join('\n');
  const scopes = new Map([[file, [[11, 20]]]]);
  return { data: { files, functions, totals }, report, scopes, product };
}

test('reconciles all LLVM counts before separating test-only functions', () => {
  const { data, scopes, product, report } = fixture();
  const production = productionTotals(data, scopes, report);
  assert.deepEqual(production.get(file), product);
  assert.throws(() => productionTotals(data, scopes, report.replace('generic1', 'unrecognized')), assert.AssertionError);
});

test('retains the raw denominator, groups generic regions and lists unmapped sources', () => {
  const { data, scopes, product, report } = fixture();
  const production = productionTotals(data, scopes, report);
  const paths = [file, join(process.cwd(), 'rust/time/src/browser.rs')];
  const result = describe({ data, scopes, production, mode: 'native-rust' },
    paths.map(path => ({ path, name: 'wubl-time' })));
  assert.deepEqual(result.production, product);
  assert.deepEqual(result.raw, data.totals);
  assert.deepEqual(result.crates['wubl-time'].files, { inventory: 2, mapped: 1 });
  assert.equal(result.files[1].status, 'no LLVM mapping');
  assert.deepEqual(result.files[0].gaps, {
    functions: [], regions: [], trueBranches: [], falseBranches: ['2:4-2:9'],
  });
});

test('retains mappings outside the selected source inventory in the raw totals', () => {
  const { data } = fixture();
  const result = describe({ data, mode: 'wasm' }, []);
  assert.equal(result.outsideInventory[0].file, 'rust/time/src/lib.rs');
  assert.deepEqual(result.raw, data.totals);
  assert.equal(result.production.lines.count, 0);
});

test('combines source lines once across targets and preserves unexecuted ranges', () => {
  const native = lineView([
    [1, 1, 1, true, true, false],
    [3, 10, 0, false, false, false],
    [6, 1, 0, true, true, false],
    [10, 7, 0, false, false, false],
    [12, 1, 1, true, true, false],
    [15, 1, 0, false, false, false],
  ], [[12, 15]]);
  assert.deepEqual(native, { mapped: [[1, 3], [6, 10]], covered: [[1, 3]] });
  const wasm = lineView([
    [3, 1, 0, true, true, false],
    [4, 1, 0, false, true, false],
    [6, 1, 1, true, true, false],
    [8, 1, 0, false, false, false],
  ], []);
  const runs = [native, wasm].map(sourceLines => ({ files: [{ file, crate: 'time', sourceLines }] }));
  const union = lineUnion(runs);
  assert.deepEqual(union.crates.time, { count: 8, covered: 6 });
  assert.deepEqual(union.files[0].missing, [[9, 10]]);
  assert.deepEqual(lineUnion(runs.reverse()), union);
});

test('requires a valid counter to corroborate a segment affected by an incomplete process snapshot', () => {
  const invalid = [[2, 1, 2 ** 63, true, true, false], [3, 5, 0, false, false, false]];
  const independent = [[2, 1, 1, true, true, false], [2, 8, 0, false, false, false]];
  assert.deepEqual(lineView(invalid, []), { mapped: [[2, 3]], covered: [] });
  assert.deepEqual(lineView(invalid, [], independent), { mapped: [[2, 3]], covered: [[2, 2]] });
  const { data } = fixture();
  data.files[0].segments = invalid;
  data.files[0].branches[0][4] = 2 ** 63;
  const result = describe({ data, mode: 'native-audio' }, [{ name: 'wubl-time', path: file }]);
  assert.deepEqual(result.files[0].unsafeCounterLines, [2]);
  assert.deepEqual(result.files[0].gaps.trueBranches, ['13:1-13:7', '2:4-2:9']);
});

test('reports new files, changed statements and per-target source lines independently', () => {
  const changes = new Map([[file, new Set([1, 3])], ['browser.rs', 'new']]);
  const native = { mapped: [[1, 3]], covered: [[1, 2]] };
  const wasm = { mapped: [[2, 4]], covered: [[3, 3]] };
  const sourceLines = sourceCoverage([
    { mode: 'native-rust', files: [{ file, crate: 'time', sourceLines: native }] },
    { mode: 'wasm', files: [
      { file, crate: 'time', sourceLines: wasm },
      { file: 'browser.rs', crate: 'time', sourceLines: wasm },
    ] },
  ], changes);
  assert.deepEqual(sourceLines.addedLines, { covered: 3, count: 5 });
  assert.deepEqual(sourceLines.native.addedLines, { covered: 1, count: 2 });
  assert.deepEqual(sourceLines.wasm.addedLines, { covered: 2, count: 4 });
  assert.deepEqual(sourceLines.newFiles, { covered: 1, count: 3 });
  const result = markdown({ complete: false, results: [], base: 'abcdef', sourceLines });
  assert.match(result, /Incomplete run/);
  assert.match(result, /Added lines \| 3\/5 .*? \| 1\/2 .*? \| 2\/4/);
  assert.match(result, /time \| 4\/7 .*? \| 2\/3 .*? \| 2\/6/);
  assert.match(result, /browser.rs` lines 2, 4/);
});

test('separates target-specific mappings from target-specific hits with the same denominator', () => {
  const run = (mode, mapped, covered) => ({ mode, files: [{ file, crate: 'time', sourceLines: { mapped, covered } }] });
  const native = run('native-rust', [[1, 5]], [[1, 3]]);
  const wasm = run('wasm', [[2, 6]], [[2, 2], [4, 4]]);
  const sourceLines = sourceCoverage([native, wasm]);
  assert.equal(sourceCoverage([native]).comparison, undefined);
  assert.deepEqual(sourceLines.comparison.totals, {
    mappedOnlyNative: 1, mappedOnlyWasm: 1, hitBoth: 1, hitOnlyNative: 1, hitOnlyWasm: 1, missedBoth: 1,
  });
  const [detail] = sourceLines.comparison.files;
  assert.deepEqual(detail.hitOnlyNative.lines, [[3, 3]]);
  assert.deepEqual(detail.hitOnlyWasm.lines, [[4, 4]]);
  assert.deepEqual(detail.missedBoth.lines, [[5, 5]]);
  assert.deepEqual(detail.mappedOnlyWasm.lines, [[6, 6]]);
  assert.deepEqual(sourceLines.files[0].missing, [[5, 6]]);
  const text = markdown({ complete: true, base: 'abcdef', results: [], sourceLines });
  assert.match(text, /Where the targets differ/);
  assert.match(text, /lib.rs` \| 1 \| 1 \| 3 \| 4 \| 5 \|/);
});

test('distinguishes a successful pilot from a complete workspace run', () => {
  const report = { complete: true, base: 'abcdef', results: [], sourceLines: sourceCoverage([]) };
  const pilot = { full: false, target: 'wasm', crates: ['wubl-time'], testFilters: ['clock.test.ts'] };
  const compact = markdown({ ...report, selection: pilot });
  assert.match(compact, /Scoped run/);
  assert.match(compact, /wubl-time/);
  assert.match(compact, /clock\.test\.ts/);
  assert.match(compact, /No mapped production lines were collected/);
  const full = markdown({ ...report, selection: { full: true } });
  assert.match(full, /Full run across all Rust crates/);
  assert.doesNotMatch(full, /Scoped run/);
});

test('keeps standalone arithmetic counters separate from real studio and worklet hits', () => {
  const run = (mode, covered) => ({
    mode, files: [{ file, crate: 'wubl-mixer', sourceLines: { mapped: [[1, 4]], covered } }],
  });
  const studio = run('wasm', [[1, 2]]);
  const other = run('native-rust', [[1, 4]]);
  const mixer = { ...run('wasm-mixer', [[2, 3]]), tests: 6, raw: {}, production: {} };
  const primary = sourceCoverage([studio, other]);
  const supplemental = supplementalCoverage([studio, other], mixer);
  assert.equal(primary.wasm.covered, 2);
  assert.equal(supplemental.sourceLines.covered, 2);
  assert.equal(supplemental.withStudio.covered, 3);
  assert.deepEqual(supplemental.withStudio.files[0].missing, [[4, 4]]);
  assert.equal(supplementalCoverage([studio], undefined), undefined);
  const standalone = supplementalCoverage([], mixer);
  const report = markdown({ complete: true, results: [], supplemental: standalone });
  assert.match(report, /6 standalone arithmetic tests/);
  assert.doesNotMatch(report, /Together the two Wasm runs|Distinct production source lines/);
});
