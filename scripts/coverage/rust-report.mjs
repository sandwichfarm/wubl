import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { join, relative } from 'node:path';
import { combine, summary } from './rust-native.mjs';
import { root } from './rust-tools.mjs';
import { hit, lineView } from './rust-lines.mjs';

export function inventoryFiles(crates) {
  return crates.flatMap(({ directory, name }) => globSync('src/**/*.rs', { cwd: directory }).sort()
    .map(file => ({ name, path: join(directory, file) })));
}

function misses(items, ranges) {
  const counts = new Map();
  for (const [line, column, end, stop, hits] of items) {
    if (ranges.some(([a, b]) => a <= line && line <= b)) continue;
    const location = line + ':' + column + '-' + end + ':' + stop;
    counts.set(location, counts.get(location) || hit(hits));
  }
  return [...counts].filter(([, count]) => !count).map(([location]) => location).sort();
}

function gaps(own, branches, ranges) {
  const regions = own.flatMap(f => f.regions.filter(r => r[7] === 0));
  return {
    functions: misses(own.map(f => [...f.regions[0].slice(0, 4), f.count]), ranges),
    regions: misses(regions, ranges),
    trueBranches: misses(branches, ranges),
    falseBranches: misses(branches.map(row => [...row.slice(0, 4), row[5]]), ranges),
  };
}

function unsafeCounters(functions, branches, segments) {
  const lines = new Set();
  for (const f of functions) {
    for (const row of f.regions) if (!Number.isSafeInteger(row[4])) lines.add(row[0]);
  }
  for (const row of branches) {
    if (!Number.isSafeInteger(row[4]) || !Number.isSafeInteger(row[5])) lines.add(row[0]);
  }
  for (const row of segments) if (!Number.isSafeInteger(row[2])) lines.add(row[0]);
  return [...lines].sort((a, b) => a - b);
}

function fileReport(result, { name, path }) {
  const source = { crate: name, file: relative(root, path) };
  const entry = result.data.files.find(f => f.filename === path);
  const testScopes = result.scopes?.get(path) ?? [];
  if (!entry) return { ...source, testScopes, status: 'no LLVM mapping' };
  const raw = summary(entry.summary);
  const unit = result.units?.files.find(f => f.filename === path);
  const own = [result.data, result.units].flatMap(data => data?.functions.filter(f => f.filenames[0] === path) ?? []);
  const branches = [...entry.branches, ...(unit?.branches ?? [])];
  const segments = [...entry.segments, ...(unit?.segments ?? [])];
  return {
    ...source, status: 'mapped', raw, testScopes,
    production: result.production?.get(path) ?? raw,
    sourceLines: lineView(entry.segments, testScopes, unit?.segments),
    unsafeCounterLines: unsafeCounters(own, branches, segments),
    gaps: gaps(own, branches, testScopes),
  };
}

function totals(files) {
  const mapped = files.filter(f => f.production);
  return {
    files: { mapped: mapped.length, inventory: files.length },
    raw: combine(mapped.map(f => f.raw)),
    production: combine(mapped.map(f => f.production)),
  };
}

export function describe(result, inventory) {
  const { mode, data, snapshots, modules } = result;
  const files = inventory.map(source => fileReport(result, source));
  const names = new Set(files.map(f => f.crate));
  const included = new Set(inventory.map(f => f.path));
  const other = data.files.filter(f => !included.has(f.filename));
  const counts = totals(files);
  // Keep the entire export visible, including anything outside src/.
  const raw = summary(data.totals);
  assert.deepEqual(combine([counts.raw, ...other.map(f => summary(f.summary))]), raw);
  const crates = Object.fromEntries([...names].map(name => [name, totals(files.filter(f => f.crate === name))]));
  return {
    mode, raw, snapshots, modules, tests: result.tests, production: counts.production,
    independentUnits: result.units && summary(result.units.totals),
    outsideInventory: other.map(f => ({ file: relative(root, f.filename), raw: summary(f.summary) })),
    crates, files,
  };
}
