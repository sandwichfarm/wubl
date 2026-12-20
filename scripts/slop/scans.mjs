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

const isExported = (name) => new RegExp(`export\\b[^;\\n]*(?<![\\w$])${RegExp.escape(name)}(?![\\w$])`);
const isListed = (name) => new RegExp(`"${RegExp.escape(name)}"\\s*:`);

/** What knip reports, how to say it, and how to find it in the old file. */
const DEAD = {
  exports: { say: (name) => `Nothing imports "${name}". Delete it, or drop the export.`, existed: isExported },
  types: { say: (name) => `Nothing imports the type "${name}". Delete it, or drop the export.`, existed: isExported },
  dependencies: { say: (name) => `Nothing uses the dependency "${name}". Remove it.`, existed: isListed },
  devDependencies: { say: (name) => `Nothing uses the dependency "${name}". Remove it.`, existed: isListed },
};

function deadNames(issue, change) {
  const before = change.before() ?? '';
  return Object.entries(DEAD).flatMap(([kind, { say, existed }]) => (issue[kind] ?? [])
    .filter(({ name, line }) => change.added.has(line) && !existed(name).test(before))
    .map(({ name, line }) => ({ file: issue.file, line, rule: 'dead-code', message: say(name) })));
}

/** Unused exports and dependencies this change introduces, and new source files nothing imports. */
export function newDeadCode(issues, changes) {
  const changed = new Map(changes.map((change) => [change.path, change]));
  return issues.flatMap((issue) => {
    const change = changed.get(issue.file);
    if (!change) return [];
    if (!issue.files?.length) return deadNames(issue, change);
    return change.status === 'A' && /\/src\//.test(issue.file)
      ? [{ file: issue.file, line: 1, rule: 'dead-code', message: 'Nothing imports this file. Wire it in or delete it.' }] : [];
  });
}

export const findDeadCode = (changes) =>
  newDeadCode(JSON.parse(run('knip', ['--reporter', 'json', '--no-exit-code', '--no-progress'])).issues, changes);
