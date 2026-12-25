import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const revision = '7023da45137667b2fc06129a4b33eb51a95f6f21';

export function verifyReference(path) {
  const git = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
  assert.equal(git('rev-parse', 'HEAD'), revision, 'Use the frozen pre-port revision');
  assert.equal(git('status', '--porcelain'), '', 'Use a clean worktree for the reference');
}
