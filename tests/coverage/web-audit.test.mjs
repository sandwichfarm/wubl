import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { auditCounts, extraCounters } from '../../scripts/coverage/web-audit.mjs';
import { summary, uncoveredLines } from '../../scripts/coverage/web-report.mjs';
import { sourceIdentity } from '../../scripts/coverage/source-identity.mjs';

function fixture(t, name, source) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'coverage-audit-')));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const file = join(root, name);
  writeFileSync(file, source);
  const sources = new Set([file]);
  const identity = sourceIdentity(root, sources);
  return { file, root, sources, identity, changes: new Map([[file, 'new']]) };
}

function location(line) {
  return { start: { line, column: 0 }, end: { line, column: 1 } };
}

test('only synthetic, unlocated negative else deltas are diagnostics', () => {
  const condition = { type: 'if', locations: [location(3), { start: {}, end: {} }] };
  const row = { statementMap: { 0: location(3) }, s: { 0: 1 }, fnMap: {}, f: {}, branchMap: { 1: condition }, b: { 1: [1, -3] } };
  const check = () => auditCounts('fixture.ts', [['unit', row]], 4);
  assert.deepEqual(check(), [{ runner: 'unit', id: '1', index: 1, count: -3 }]);
  assert.throws(() => auditCounts('fixture.ts', [['unit', row]], 2), /Statement outside/);
  condition.locations[1] = location(4);
  assert.throws(check, /Invalid branch counter at a source location/);
  row.b[1][1] = NaN;
  assert.throws(check, /Invalid branch/);
  row.b[1].pop();
  assert.throws(check, /Branch counter mismatch/);
  row.s[0] = -1;
  assert.throws(check, /Invalid execution/);
  delete row.s[0];
  assert.throws(check, /Counter inventory mismatch/);
});

function release(file, value) {
  const branch = { type: 'cond-expr', locations: [location(4), location(5)] };
  return createCoverageMap({ [file]: {
    path: file, fnMap: {}, f: {},
    statementMap: { 0: location(3) }, s: { 0: 1 },
    branchMap: { 3: branch }, b: { 3: [value, 1] },
  } });
}

test('independent source inventory requires counters for conditional arms on their own lines', t => {
  const source = '// comment\ntype Id = number\nconst id: Id = flag\n ? 1\n : 2\n';
  const data = fixture(t, 'id.ts', source);
  const page = release(data.file, 0);
  const missed = summary(data, { page });
  assert.deepEqual(missed.files['id.ts'].unmappedChanges, [1, 2]);
  assert.deepEqual(missed.files['id.ts'].missedChanged, [4]);
  assert.deepEqual(uncoveredLines(missed, 'web'), ['id.ts 4']);
  const worker = release(data.file, 5);
  const union = summary(data, { page, worker });
  assert.deepEqual(uncoveredLines(union, 'web'), []);
  assert.deepEqual(union.files['id.ts'].changedLines, { total: 3, covered: 3 });
  assert.deepEqual(union.files['id.ts'].extraCounters[0], { line: 4, runner: 'worker', id: '3', index: 0, count: 5 });
  const bad = release(data.file, -1);
  assert.throws(() => summary(data, { bad }), /Invalid branch counter/);
});

test('a removed statement counter fails closed even when a neighboring line ran', t => {
  const data = fixture(t, 'lost.js', 'let old = 1;\nold++;\nold++;\n');
  const layer = release(data.file, 1);
  const report = summary(data, { layer });
  const row = report.files['lost.js'];
  assert.deepEqual(row.missedChanged, [1, 2]);
  assert.deepEqual(row.unmappedChanges, [1, 2]);
  assert.deepEqual(uncoveredLines(report, 'web'), ['lost.js 1, 2']);
  assert(row.extraCounters.every(hit => hit.runner === null));
  writeFileSync(data.file, '// now only comments\n');
  assert.throws(() => summary(data, { layer }), /Source changed/);
});

test('component and TSX script starts keep their original lines', t => {
  const component = fixture(t, 'input.svelte', '<script lang="ts">\nlet level: number = 1;\n</script>\n<p>{level}</p>');
  const tsx = fixture(t, 'level.tsx', 'type Unit = number;\nconst item = <p>Hi</p>;');
  for (const data of [component, tsx]) {
    const report = summary(data, { empty: createCoverageMap({ [data.file]: data.file }) });
    assert.deepEqual(Object.values(report.files)[0].missedChanged, [2]);
  }
});

test('coverage suppression and a missing source cannot pass as declarations', t => {
  const data = fixture(t, 'muted.ts', '/* istanbul ignore next */\nthrow 1;\n');
  const request = { file: data.file, sha256: data.identity.files['muted.ts'].sha256, unmapped: [1, 2], entries: [] };
  assert.throws(() => extraCounters(request), /Coverage suppression/);
  rmSync(data.file);
  assert.throws(() => extraCounters(request), /ENOENT/);
});
