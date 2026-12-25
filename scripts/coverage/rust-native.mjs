import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { cargo, root } from './rust-tools.mjs';

export const metrics = ['lines', 'functions', 'regions', 'branches'];

export function summary(data) {
  return Object.fromEntries(metrics.map(key => {
    const { covered, count } = data[key];
    return [key, { covered, count }];
  }));
}

export function combine(rows, operation = (a, b) => a + b) {
  return Object.fromEntries(metrics.map(key => {
    const value = field => rows.reduce((acc, row) => operation(acc, row[key][field]), 0);
    return [key, { covered: value('covered'), count: value('count') }];
  }));
}

function row(values, executed) {
  function pair(index) {
    const count = Number(values[index]);
    return { count, covered: count - Number(values[index + 1]) };
  }
  return {
    regions: pair(1), lines: pair(4), branches: pair(7),
    functions: { count: 1, covered: Number(executed) },
  };
}

// LLVM reports one row per generic instantiation. Group them by declaration,
// using the same maximum for each metric that llvm-cov uses in the file report.
function groupedFunctions(file, functions, table) {
  const signatures = new Map(functions.filter(f => f.filenames[0] === file).map(f => [f.name, f]));
  const groups = new Map();
  for (const line of table) {
    const values = line.trim().split(/\s+/);
    const signature = signatures.get(values[0]);
    if (!signature) continue;
    const [start, column] = signature.regions[0];
    const key = start + ':' + column;
    const previous = groups.get(key);
    const scores = row(values, signature.count > 0);
    const total = previous ? combine([previous.total, scores], Math.max) : scores;
    groups.set(key, { start, total });
  }
  return [...groups.values()];
}

export function productionTotals(data, scopes, report) {
  const entries = report.split(/^File '(.+)':\r?$/gm);
  const production = new Map();
  for (let i = 1; i < entries.length; i += 2) {
    const path = entries[i];
    const file = data.files.find(f => f.filename === path);
    if (!file || !scopes.has(path)) continue;
    const groups = groupedFunctions(path, data.functions, entries[i + 1].split('\n'));
    // Fail on a tool format change or an ambiguous grouping. Totals must
    // reconcile exactly before publishing the production-only subset.
    assert.deepEqual(combine(groups.map(g => g.total)), summary(file.summary), path);
    const ranges = scopes.get(path);
    const included = groups.filter(g => !ranges.some(([a, b]) => a <= g.start && g.start <= b));
    production.set(path, combine(included.map(g => g.total)));
  }
  return production;
}

export function readScopes(files, env) {
  const scopes = new Map();
  if (!files.length) return scopes;
  const args = ['run', '--quiet', '--locked', '--manifest-path', 'tests/coverage/rust-runtime/Cargo.toml',
    '--bin', 'scopes', '--', ...files];
  for (const line of cargo(args, { env }).trim().split('\n').filter(Boolean)) {
    const [file, start, end] = line.split('\t');
    if (!scopes.has(file)) scopes.set(file, []);
    scopes.get(file).push([Number(start), Number(end)]);
  }
  return scopes;
}

function testCounts({ data, args, scopes, cwd, env, file }) {
  const mapped = data.files.filter(f => scopes.has(f.filename));
  if (!mapped.length) return new Map();
  const sources = mapped.map(f => relative(cwd, f.filename));
  const options = { ...env, LLVM_COV_FLAGS: '--show-functions --sources ' + sources.join(' ') };
  const report = cargo(['llvm-cov', 'report', ...args], { cwd, env: options });
  writeFileSync(file, report);
  const production = productionTotals(data, scopes, report);
  for (const f of mapped) assert(production.has(f.filename), 'Missing function report for ' + f.filename);
  return production;
}

// Abrupt subprocess exits can leave active callback counters incomplete. Keep
// the all-targets export and independently measure the audio binary's unit
// tests, which return normally from the same functions on virtual devices.
function audioUnits({ file, args, cwd, env }) {
  const path = file + '-units.json';
  cargo(['llvm-cov', 'test', ...args, '--bins', '--json', '--output-path', path],
    { cwd, env, inherit: true });
  return JSON.parse(readFileSync(path, 'utf8')).data[0];
}

export function nativeReport({ directory, crates, env, out, scopes }) {
  const cwd = join(root, directory);
  const mode = 'native-' + directory.split('/').at(-1);
  const file = join(out, mode);
  const packages = crates.flatMap(crate => ['-p', crate.name]);
  const args = ['--locked', '--branch', ...packages];
  cargo(['llvm-cov', 'test', ...args, '--all-targets', '--json', '--output-path', file + '.json'],
    { cwd, env, inherit: true });
  const data = JSON.parse(readFileSync(file + '.json', 'utf8')).data[0];
  const production = testCounts({ data, args, scopes, cwd, env, file: file + '-functions.txt' });
  const units = mode === 'native-audio' ? audioUnits({ file, args, cwd, env }) : undefined;
  return { mode, data, production, scopes, units };
}
