// Check the syntax inventory independently of llvm-cov. A file can have
// excellent counters while an entire new, unreferenced function has no map.
import assert from 'node:assert/strict';
import { relative } from 'node:path';
import { root } from './rust-tools.mjs';

export function parseScopes(files, output) {
  const tests = new Map(), functions = new Map();
  const sources = new Set(files), lengths = new Map();
  for (const line of output.trimEnd().split('\n').filter(Boolean)) {
    const [file, first, last, kind, extra] = line.split('\t');
    const start = Number(first), end = Number(last);
    assert(extra === undefined && sources.has(file), 'Unexpected scope for ' + file);
    assert(Number.isSafeInteger(start) && start >= 1 && Number.isSafeInteger(end), 'Invalid scope for ' + file);
    if (kind === 'source') {
      assert(!functions.has(file) && start === 1 && end >= 0, 'Invalid source record for ' + file);
      functions.set(file, []);
      lengths.set(file, end);
    } else {
      assert(end >= start && ['test', 'function'].includes(kind), 'Invalid span for ' + file);
      const spans = kind === 'test' ? tests : functions;
      if (kind === 'test' && !spans.has(file)) spans.set(file, []);
      assert(spans.has(file), 'Missing source record for ' + file);
      spans.get(file).push([start, end]);
    }
  }
  assert.equal(functions.size, sources.size, 'Missing Rust source from syntax pass');
  for (const [file, spans] of [...functions, ...tests]) {
    assert(spans.every(([, end]) => end <= lengths.get(file)), 'Span outside source for ' + file);
  }
  return { tests, functions };
}

function overlaps(change, start, end) {
  if (!change) return false;
  if (change === 'new') return true;
  for (const line of change) if (line >= start && line <= end) return true;
  return false;
}

export function changedFunctions({ tests, functions }, changes) {
  const result = {};
  for (const [path, spans] of functions) {
    const file = relative(root, path);
    const excluded = tests.get(path) ?? [];
    result[file] = spans.filter(([start, end]) =>
      overlaps(changes.get(file), start, end) && !excluded.some(([a, b]) => a <= start && end <= b));
  }
  return result;
}
