import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** The wubl repo root above `from` (it has devices/ and pnpm-workspace.yaml), or null. */
export function findRepo(from = process.cwd()): string | null {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml')) && existsSync(join(dir, 'devices'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * A module directory from an argument: a path to a module (has src/main.ts),
 * or a module id under the repo's devices/. Defaults to the current directory.
 */
export function resolveModule(arg?: string): string | null {
  const cand = arg ?? '.';
  if (existsSync(join(cand, 'src/main.ts')) && existsSync(join(cand, 'package.json'))) return resolve(cand);
  const repo = findRepo();
  if (repo && arg && existsSync(join(repo, 'devices', arg, 'src/main.ts'))) return join(repo, 'devices', arg);
  return null;
}
