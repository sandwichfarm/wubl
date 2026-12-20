import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newProblems } from '../../scripts/slop/ratchet.mjs';

const finding = (key, value = 1, line = 1) => ({ file: 'a.ts', line, rule: key.split(':')[0], key, value, message: key });
const file = (before, after, added = []) => ({ before, after, added: new Set(added) });

test('existing debt passes, untouched or shrunk', () => {
  assert.deepEqual(newProblems([file([finding('max-lines:a', 900)], [finding('max-lines:a', 900)])]), []);
  assert.deepEqual(newProblems([file([finding('max-lines:a', 900)], [finding('max-lines:a', 880)])]), []);
});

test('debt that grows fails, and says what it was', () => {
  const [problem] = newProblems([file([finding('max-lines:a', 900)], [finding('max-lines:a', 911)])]);
  assert.equal(problem.was, 900);
  assert.equal(newProblems([file([finding('complexity:a', 30)], [finding('complexity:a', 31)])]).length, 1);
});

test('a file over its limit has room to wire code in', () => {
  assert.deepEqual(newProblems([file([finding('max-lines:a', 900)], [finding('max-lines:a', 910)])]), []);
});

test('one new problem beside old ones is reported once, on the added line', () => {
  const before = [finding('no-empty:x', 1, 5)];
  const after = [finding('no-empty:x', 1, 2), finding('no-empty:x', 1, 6)];
  assert.deepEqual(newProblems([file(before, after, [2])]).map(({ line }) => line), [2]);
});

test('a new large function between old ones does not shift the pairing', () => {
  const before = [finding('fn', 200), finding('fn', 90)];
  const after = [finding('fn', 200), finding('fn', 100, 7), finding('fn', 90)];
  assert.deepEqual(newProblems([file(before, after)]).map(({ value }) => value), [100]);
});

test('code moved to another file brings its debt, but not a file length', () => {
  assert.deepEqual(newProblems([file([finding('fn', 120)], []), file([], [finding('fn', 120)])]), []);
  assert.equal(newProblems([file([finding('max-lines:a', 900)], []), file([], [finding('max-lines:a', 800)])]).length, 1);
});
