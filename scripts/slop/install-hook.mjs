/**
 * Runs after `pnpm install`: points git at .githooks, where pre-push runs the
 * slop gate. Leaves a hooks path someone already chose, and does nothing in CI
 * or outside a git checkout.
 */
import { spawnSync } from 'node:child_process';

const git = (...args) => spawnSync('git', args, { encoding: 'utf8' });

if (!process.env.CI && git('rev-parse', '--git-dir').status === 0 && git('config', 'core.hooksPath').status !== 0) {
  git('config', 'core.hooksPath', '.githooks');
}
