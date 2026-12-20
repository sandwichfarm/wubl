import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAddedLines, parseNameStatus } from '../../scripts/slop/changes.mjs';

test('reads added lines from a zero-context diff', () => {
  const diff = ['--- a/x.ts', '+++ b/x.ts', '@@ -1 +1,2 @@', '-a', '+b', '+c', '@@ -9,2 +10,0 @@', '-d', '-e', '--- a/gone.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-z'].join('\n');
  const added = parseAddedLines(diff);
  assert.deepEqual([...added.get('x.ts')], [1, 2]);
  assert.equal(added.size, 1);
});

test('an added line that looks like a file header is not one', () => {
  const diff = ['--- a/x.ts', '+++ b/x.ts', '@@ -1,0 +2,2 @@', '+++ b/evil.ts', '+ok', '@@ -5,0 +8 @@', '+more', ''].join('\n');
  const added = parseAddedLines(diff);
  assert.deepEqual([...added.keys()], ['x.ts']);
  assert.deepEqual([...added.get('x.ts')], [2, 3, 8]);
});

test('follows renames', () => {
  assert.deepEqual(parseNameStatus('R090\0old.ts\0new.ts\0A\0b.ts\0D\0c.ts\0'), [
    { status: 'R', oldPath: 'old.ts', path: 'new.ts' },
    { status: 'A', oldPath: null, path: 'b.ts' },
    { status: 'D', oldPath: 'c.ts', path: 'c.ts' },
  ]);
});
