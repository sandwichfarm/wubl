import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { verifyGuestSources } from '../../scripts/slop/pinned-guest.mjs';

const root = 'packages/shim/src/generated/';
const pinned = globSync(root + '**/*.ts').map(path => ({ path: path.replaceAll('\\', '/') }));

test('all six standalone guest sources exactly match the upstream pins', () => {
  assert.equal(pinned.length, 6);
  assert.deepEqual(verifyGuestSources(pinned, false), { authored: [], problems: [] });
});

test('a checkout with automatic CRLF conversion preserves pinned sources and host patches', () => {
  const patches = globSync('patches/@kehto__*.patch').map(file => file.replaceAll('\\', '/'));
  assert.equal(patches.length, 2);
  const paths = [...pinned.map(({ path }) => path), ...patches];
  const args = ['-c', 'core.autocrlf=true', 'check-attr', '-z', 'eol', '--', ...paths];
  const attributes = execFileSync('git', args, { encoding: 'utf8' });
  assert.deepEqual(attributes.split('\0'), [...paths.flatMap(path => [path, 'eol', 'lf']), '']);
});

test('missing, unreadable or edited sources always fail even outside the diff', () => {
  for (const { path } of pinned) {
    const bytes = readFileSync(path, 'utf8');
    for (const value of [null, bytes.slice(0, -1), bytes + 'export const extra = 1;']) {
      const read = file => file === path ? value : readFileSync(file);
      const { problems } = verifyGuestSources([], false, read);
      assert.deepEqual(problems.map(p => [p.file, p.rule]), [[path, 'pinned-source']]);
    }
  }
  const missing = () => { throw new Error('unreadable'); };
  const failed = verifyGuestSources(pinned, true, missing);
  assert.equal(failed.problems.length, 6);
  assert.deepEqual(failed.authored, pinned);
});

test('a new filename, a copied header or a similar directory never bypasses lint', () => {
  const authored = [
    { path: root + 'flow/new.ts' },
    { path: 'packages/shim/src/generated-copy/flow/binding.ts' },
    { path: 'packages/other/src/generated/flow/binding.ts' },
  ];
  const checked = verifyGuestSources([...pinned, ...authored], false);
  assert.deepEqual(checked.authored, authored);
  assert.deepEqual(checked.problems.map(p => p.file), [authored[0].path]);
});
