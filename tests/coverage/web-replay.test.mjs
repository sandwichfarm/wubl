import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { sourceIdentity, verifyIdentity } from '../../scripts/coverage/source-identity.mjs';
import { replayWeb } from '../../scripts/coverage/web-replay.mjs';
import { summary } from '../../scripts/coverage/web-report.mjs';

function example(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'coverage-replay-')));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const file = 'fixture.ts', path = join(root, file);
  const original = join(root, 'ci', file);
  writeFileSync(path, 'const foo = true;\n');
  mkdirSync(join(root, 'vitest'));
  const position = { line: 1, column: 0 };
  const entry = { start: position, end: position };
  const counters = { path, statementMap: { 0: entry }, s: { 0: 1 }, branchMap: {}, b: {}, fnMap: {}, f: {} };
  const sources = new Set([path]);
  const changes = new Map([[path, 'new']]);
  const current = { root, sources, changes, identity: sourceIdentity(root, sources) };
  const report = summary(current, { unit: createCoverageMap({ [path]: counters }) });
  const save = raw => writeFileSync(join(root, 'vitest/coverage-final.json'), JSON.stringify(raw));
  const recorded = { ...counters, path: original };
  save({ [original]: recorded });
  return { save, recorded, original, report, current, check: () => replayWeb(root, current, report) };
}

test('replays another checkout without trusting edited totals, erased counters or wrong aliases', t => {
  const { check, save, report, original, recorded } = example(t);
  check();
  report.lines.changedLines.covered = 0;
  assert.throws(check, /Inconsistent executable line/);
  report.lines.changedLines.covered = 1;
  save({ [original]: { ...recorded, s: { 0: 0 } } });
  assert.throws(check, /Runner maps disagree/);
  save({ [original]: { ...recorded, path: original + '.copy' } });
  assert.throws(check, /Inconsistent runner path/);
  save({ [original + '.copy']: recorded });
  assert.throws(check, /Unknown recorded coverage source/);
  save({});
  assert.throws(check, /Empty runner map/);
});

test('tampering with an individual source hash fails even if the outer digest is unchanged', t => {
  const { current } = example(t);
  const { root, sources, identity } = current;
  verifyIdentity(identity, root, sources);
  identity.files['fixture.ts'].sha256 = '0'.repeat(64);
  assert.throws(() => verifyIdentity(identity, root, sources), /differs from its digest/);
});
