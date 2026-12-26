// Command for native and real wasm32 LLVM coverage. See rust.md.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { cargo, inventory, output, root, toolchain } from './rust-tools.mjs';
import { combine, metrics, nativeReport, readScopes } from './rust-native.mjs';
import { describe, inventoryFiles } from './rust-report.mjs';
import { changesSince, markdown } from './rust-summary.mjs';
import { sourceCoverage, supplementalCoverage, unmappedSources } from './rust-lines.mjs';
import { sourceIdentity, verifyIdentity } from './source-identity.mjs';
import { standaloneReport, wasmReport } from './rust-wasm.mjs';
import { wasmTests } from '../rust/modules.mjs';
import { coverageInventory, requireCoverage, requireFullSelection } from './rust-gate.mjs';
import { changedFiles } from './changed-files.mjs';
import { changedFunctions } from './rust-audit.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    native: { type: 'boolean' }, wasm: { type: 'boolean' }, only: { type: 'string' },
    'require-full': { type: 'boolean' },
    base: { type: 'string', default: 'origin/main' },
  },
});
if (values.native && values.wasm) throw Error('Omit both target flags to run both');
if (values.native && positionals.length) throw Error('Test file filters belong to --wasm');
const only = values.only?.split(',').map(name => 'wubl-' + name);
const selection = {
  full: !values.native && !values.wasm && !only && !positionals.length,
  target: values.native ? 'native' : values.wasm ? 'wasm' : 'both',
  crates: only ?? null, testFilters: positionals,
};
if (values['require-full']) requireFullSelection(selection);
const workspace = inventory('rust');
const suites = ['rust', 'apps/desktop/audio', 'apps/desktop/social']
  .filter(directory => !values.wasm || directory === 'rust')
  .map(directory => {
    const crates = directory === 'rust' ? workspace : inventory(directory);
    return { directory, crates: crates.filter(c => !only || only.includes(c.name)) };
  });
const names = suites.flatMap(s => s.crates.map(c => c.name));
const webEntries = workspace.filter(crate => crate.wasm.some(name => names.includes(name)));
if (only?.some(name => !names.includes(name))) throw Error('Unknown Rust crate selection ' + values.only);

const suffix = [values.native && 'native', values.wasm && 'wasm', values.only].filter(Boolean).join('-');
const out = join(root, 'test-results/coverage', selection.full ? 'rust' : 'rust-' + (suffix || 'filtered'));
mkdirSync(out, { recursive: true });
const staging = mkdtempSync(join(root, 'test-results/rust-coverage-'));

function wasmInventory(result, selected, scopes) {
  const mapped = new Set(result.data.files.map(f => f.filename));
  const files = inventoryFiles(workspace).filter(f => selected.includes(f.name) || mapped.has(f.path));
  return { ...result, files, scopes };
}

function collect({ env, scopes }) {
  const results = [];
  const supplemental = [];
  const failures = [];
  function measure(name, run, reports = results) {
    const temp = join(staging, name);
    mkdirSync(temp);
    const flags = { ...env, CARGO_TARGET_DIR: join(temp, 'target') };
    try {
      const result = run({ env: flags, temp, out, scopes });
      reports.push(describe(result, result.files));
      if (result.failure) throw result.failure;
    } catch (error) {
      console.error(error);
      failures.push({ name, message: error.message });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  if (!values.native) {
    const crates = webEntries;
    const standalone = wasmTests.filter(({ crate }) =>
      names.includes(crate) && (!positionals.length || only?.includes(crate)));
    if (!crates.length && positionals.length) throw Error('Vitest filters require a Wasm module');
    if (!crates.length && values.wasm && !standalone.length) throw Error('Select a Wasm module or a standalone test');
    if (crates.length) measure('wasm', options =>
      wasmInventory(wasmReport({ ...options, crates, tests: positionals }), names, scopes));
    for (const spec of standalone) {
      measure(spec.mode, options => wasmInventory(standaloneReport(options, spec), [spec.crate], scopes), supplemental);
    }
  }
  if (!values.wasm) {
    for (const suite of suites.filter(s => s.crates.length)) {
      measure(suite.directory.split('/').at(-1), options => ({
        ...nativeReport({ ...options, ...suite }), files: inventoryFiles(suite.crates),
      }));
    }
  }
  return { results, failures, supplemental };
}

function publish({ results, failures, supplemental }, { base, head, changes, identity, functions }) {
  const native = results.filter(r => r.mode.startsWith('native-'));
  const allNative = native.length ? combine(native.map(r => r.production)) : undefined;
  const compiler = output('rustc', ['+' + toolchain, '-vV']).trim();
  const driver = cargo(['llvm-cov', '--version']).trim();
  const sourceLines = sourceCoverage(results, changes);
  const report = {
    complete: !failures.length, failures, selection, base, head, toolchain, compiler, driver, allNative, sourceLines, results,
    identity, functions, unmappedChanges: unmappedSources([...results, ...supplemental], identity, changes),
    supplemental: supplementalCoverage(results, supplemental, changes),
  };
  writeFileSync(join(out, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(out, 'summary.md'), markdown(report));
  writeFileSync(join(out, 'changed-files.md'), changedFiles(report));
  for (const result of [...results, ...supplemental]) {
    for (const field of ['raw', 'production']) {
      const scores = metrics.map(key => {
        const { covered, count } = result[field][key];
        return key + ' ' + covered + '/' + count;
      });
      console.log(result.mode, field, scores.join(', '));
    }
  }
  if (results.length) console.log('Distinct source lines', sourceLines.covered + '/' + sourceLines.count);
  for (const { mode, sourceLines: counts } of report.supplemental?.results ?? []) {
    console.log(mode, 'source lines', counts.covered + '/' + counts.count);
  }
  const combined = report.supplemental?.withStudio;
  if (combined) console.log('Combined Wasm source lines', combined.covered + '/' + combined.count);
  console.log(join(out, 'summary.json'));
  if (failures.length) process.exitCode = 1;
  else if (values['require-full']) requireCoverage(report, coverageInventory(suites.flatMap(s => s.crates)));
}

try {
  const env = { CARGO_INCREMENTAL: '0', CARGO_PROFILE_DEV_DEBUG: '0', CARGO_TARGET_DIR: join(staging, 'target') };
  // A selected Wasm module may also link another workspace crate. Compute
  // changes for those source files before collecting the actual LLVM mappings.
  const includesWasm = !values.native && webEntries.length > 0;
  const crates = suites.flatMap(s => includesWasm && s.directory === 'rust' ? workspace : s.crates);
  const sources = inventoryFiles(crates);
  const revision = changesSince(values.base, sources);
  revision.identity = sourceIdentity(root, sources.map(f => f.path));
  const scopes = readScopes(sources.map(f => f.path), env);
  revision.functions = changedFunctions(scopes, revision.changes);
  const measurements = collect({ env, scopes: scopes.tests });
  verifyIdentity(revision.identity, root, inventoryFiles(crates).map(f => f.path));
  publish(measurements, revision);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
