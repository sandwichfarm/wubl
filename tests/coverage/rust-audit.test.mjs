import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { changedFunctions, parseScopes } from '../../scripts/coverage/rust-audit.mjs';
import { checkFunctionMaps } from '../../scripts/coverage/rust-gate.mjs';
import { root } from '../../scripts/coverage/rust-tools.mjs';

const file = 'rust/routing/src/example.rs';
const path = join(root, file);
const other = join(root, 'rust/routing/src/tests.rs');

test('checks only changed function spans and honours inherited test-only modules', () => {
  const scopes = parseScopes([path, other], [
    path + '\t1\t26\tsource',
    path + '\t1\t4\tfunction',
    path + '\t6\t10\tfunction',
    path + '\t14\t16\tfunction',
    path + '\t17\t26\ttest',
    other + '\t1\t7\ttest',
    other + '\t1\t7\tsource',
    other + '\t3\t6\tfunction',
  ].join('\n'));
  const all = changedFunctions(scopes, new Map([[file, 'new'], ['rust/routing/src/tests.rs', 'new']]));
  assert.deepEqual(all, { [file]: [[1, 4], [6, 10], [14, 16]], 'rust/routing/src/tests.rs': [] });
  assert.deepEqual(changedFunctions(scopes, new Map([[file, new Set([4, 5, 6, 17])]]))[file], [[1, 4], [6, 10]]);
  assert.deepEqual(changedFunctions(scopes, new Map())[file], []);
});

test('missing files, duplicate declarations and malformed spans invalidate the syntax inventory', () => {
  const source = path + '\t1\t10\tsource';
  assert.throws(() => parseScopes([path, other], source), /Missing Rust source/);
  assert.throws(() => parseScopes([path], source + '\n' + source), /Invalid source/);
  for (const bad of ['3\t7\tother', '3\t2\tfunction', '1\t11\ttest', '0\t1\tfunction', '2\t3\tfunction\tx']) {
    assert.throws(() => parseScopes([path], source + '\n' + path + '\t' + bad));
  }
});

test('a mapped file can hide an unmapped function and a real second target can supply it', () => {
  const run = mapped => ({ files: [{ file, sourceLines: { mapped } }] });
  const functions = { [file]: [[2, 7], [9, 15]] };
  const results = [run([[2, 7], [16, 20]])];
  const inventory = [{ files: [file] }];
  assert.throws(() => checkFunctionMaps({ results }, inventory), /syntax inventory/);
  assert.throws(() => checkFunctionMaps({ results, functions }, inventory), /without LLVM mapping/);
  const supplemental = { results: [run([[12, 14]])] };
  checkFunctionMaps({ results, functions, supplemental }, inventory);
  assert.throws(() => checkFunctionMaps({ results, functions: { [file]: [[7, 2]] } }, inventory), /Invalid function/);
});
