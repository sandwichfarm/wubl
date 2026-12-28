import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { buildCounters, replayBuild, requireBuild } from '../../scripts/coverage/build.mjs';
import { root } from '../../scripts/coverage/rust-tools.mjs';

function example() {
  const script = { lines: { total: 3, covered: 2 }, missed: [4], missedChanged: [] };
  return { failures: [], unmapped: [], files: { 'scripts/generate.mjs': script } };
}

test('the generator gate needs actual execution and every new executable line', () => {
  const report = example();
  requireBuild(report);
  const script = report.files['scripts/generate.mjs'];
  script.missedChanged.push(4);
  assert.throws(() => requireBuild(report), /Uncovered build additions/);
  script.missedChanged.pop();
  script.lines.covered = 0;
  assert.throws(() => requireBuild(report), /No execution evidence/);
});

test('missing generator maps and interrupted runs remain failures', () => {
  assert.throws(() => requireBuild({ ...example(), files: {} }), /Empty build inventory/);
  const report = example();
  report.unmapped.push('missing.mjs');
  assert.throws(() => requireBuild(report), /Missing build maps/);
  report.unmapped.pop();
  report.failures.push('Collection did not complete');
  assert.throws(() => requireBuild(report), /Failed build measurement/);
});

test('generator counters remain portable and cannot be relabelled to a different source', () => {
  const file = 'scripts/build-devices.mjs';
  const path = join(root, file);
  const point = { line: 1, column: 0 };
  const row = { path, statementMap: { 0: { start: point, end: point } }, s: { 0: 1 }, branchMap: {}, b: {}, fnMap: {}, f: {} };
  const counters = buildCounters(createCoverageMap({ [path]: row }));
  assert.deepEqual(Object.keys(counters), [file]);
  assert.equal(counters[file].path, file);
  const inventory = { root, sources: new Set([path]), changes: new Map([[path, 'new']]) };
  const replay = replayBuild(counters, inventory);
  assert.deepEqual(replay.lines.changedLines, { total: 1, covered: 1 });
  assert.throws(() => replayBuild({ [path]: counters[file] }, inventory), /Unexpected build counter/);
  counters[file].path = 'scripts/build-flow-guests.mjs';
  assert.throws(() => replayBuild(counters, inventory), /Unexpected build counter/);
});
