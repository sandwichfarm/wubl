/** Whole-repo scans, kept to what this change wrote: copy-paste (jscpd) and dead code (knip). */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLONE_LIMITS } from './limits.mjs';

const CLONE_IGNORES = ['node_modules', 'dist', 'generated', 'target', 'test'].map((dir) => `**/${dir}/**`);
const run = (tool, args) => execFileSync('pnpm', ['exec', tool, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });
const addedIn = (changes) => new Map(changes.map(({ path, added }) => [path, added]));

const writtenLines = ({ name, start, end }, added) => {
  let count = 0;
  for (const line of added.get(name) ?? []) if (line >= start && line <= end) count++;
  return count;
};

/** Clones with a freshly written side, reported on that side. */
export function newClones(duplicates, changes) {
  const added = addedIn(changes);
  return duplicates.flatMap(({ firstFile, secondFile, lines }) => {
    const [copy, original] = [[secondFile, firstFile], [firstFile, secondFile]]
      .find(([side]) => writtenLines(side, added) >= CLONE_LIMITS.addedLines) ?? [];
    if (!copy) return [];
    return [{ file: copy.name, line: copy.start, rule: 'copy-paste', message: `${lines} lines repeat ${original.name}:${original.start}. Share one implementation.` }];
  });
}

export function findClones(changes) {
  const output = mkdtempSync(join(tmpdir(), 'wubl-slop-'));
  try {
    run('jscpd', ['packages', 'apps', 'devices', 'scripts', 'site/scripts',
      '--min-tokens', String(CLONE_LIMITS.tokens), '--min-lines', String(CLONE_LIMITS.lines),
      '--format', 'typescript,tsx,javascript,jsx,svelte,css', '--ignore', CLONE_IGNORES.join(','),
      '--reporters', 'json', '--output', output, '--silent']);
    return newClones(JSON.parse(readFileSync(join(output, 'jscpd-report.json'), 'utf8')).duplicates, changes);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

const DEAD = {
  exports: (name) => `Nothing imports "${name}". Delete it, or drop the export.`,
  types: (name) => `Nothing imports the type "${name}". Delete it, or drop the export.`,
  dependencies: (name) => `Nothing uses the dependency "${name}". Remove it.`,
  devDependencies: (name) => `Nothing uses the dependency "${name}". Remove it.`,
};

/** Unused exports and dependencies on added lines, and new source files nothing imports. */
export function newDeadCode(issues, changes) {
  const added = addedIn(changes);
  const fresh = new Set(changes.filter(({ status }) => status === 'A').map(({ path }) => path));
  return issues.flatMap((issue) => {
    const { file } = issue;
    if (issue.files?.length) {
      return fresh.has(file) && /\/src\//.test(file) ? [{ file, line: 1, rule: 'dead-code', message: 'Nothing imports this file. Wire it in or delete it.' }] : [];
    }
    return Object.entries(DEAD).flatMap(([kind, describe]) => (issue[kind] ?? [])
      .filter(({ line }) => added.get(file)?.has(line))
      .map(({ name, line }) => ({ file, line, rule: 'dead-code', message: describe(name) })));
  });
}

export const findDeadCode = (changes) =>
  newDeadCode(JSON.parse(run('knip', ['--reporter', 'json', '--no-exit-code', '--no-progress'])).issues, changes);
