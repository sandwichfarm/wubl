// Resolve the same immutable FLOW tree for pnpm, Cargo and the package builders.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const upstream = 'https://github.com/sandwichfarm/flow.git';

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

function checkout(dir, revision) {
  git(dir, 'fetch', '--quiet', '--no-tags', '--depth=1', upstream, revision);
  git(dir, 'checkout', '--quiet', '--detach', revision);
  if (git(dir, 'rev-parse', 'HEAD') !== revision) throw Error('FLOW checkout differs from the requested revision');
}

function install(parent, dest, revision) {
  const temp = mkdtempSync(join(parent, '.flow-'));
  try {
    git(temp, 'init', '--quiet');
    checkout(temp, revision);
    renameSync(temp, dest);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function prepareSource(parent, ci) {
  const revision = JSON.parse(readFileSync(join(parent, 'flow.json'), 'utf8')).revision;
  if (!/^[0-9a-f]{40}$/.test(revision)) throw Error('Pin a full FLOW commit ID in vendor/flow.json');
  const dest = join(parent, 'flow');
  if (!existsSync(dest)) return install(parent, dest, revision);
  if (lstatSync(dest).isSymbolicLink()) {
    if (ci) throw Error('CI requires the pinned FLOW checkout');
    console.warn('Using developer-linked FLOW sources at vendor/flow');
    return;
  }
  if (!existsSync(join(dest, '.git')) || git(dest, 'status', '--porcelain')) {
    throw Error('Preserve local changes by moving vendor/flow aside before installing');
  }
  if (git(dest, 'rev-parse', 'HEAD') !== revision) checkout(dest, revision);
}

if (import.meta.main) {
  const parent = join(import.meta.dirname, '..', 'vendor');
  prepareSource(parent, process.env.CI);
}
