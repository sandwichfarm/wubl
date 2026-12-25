/**
 * The slop gate: fails when a change adds slop. Debt already on the base branch
 * is left alone, so there is no baseline file to update or to conflict on.
 *
 *   pnpm slop                  the working tree against origin/main
 *   pnpm slop --base <ref>     against another branch (a stacked PR)
 *   pnpm slop --committed      only what is committed (the pre-push hook and CI)
 *   pnpm slop --report         say what is wrong without failing
 */
import { parseArgs } from 'node:util';
import { findBase, readChanges } from './changes.mjs';
import { styleChanges, vagueNames } from './design.mjs';
import { lintChanges } from './lint.mjs';
import { verifyGuestSources } from './pinned-guest.mjs';
import { newProblems } from './ratchet.mjs';
import { findClones, findDeadCode } from './scans.mjs';

const GATE_FILES = /^(eslint\.config\.mjs|knip\.json|scripts\/slop\/|\.githooks\/|\.github\/workflows\/ci\.yml$)/;

const { values: options } = parseArgs({
  options: {
    base: { type: 'string', default: process.env.SLOP_BASE || 'origin/main' },
    committed: { type: 'boolean', default: false },
    report: { type: 'boolean', default: false },
  },
});
const level = options.report ? 'warning' : 'error';

function print({ file, line, rule, message, was }) {
  const note = was === undefined ? '' : ` It was ${was}: code over a limit may shrink, not grow.`;
  console.log(`${file}:${line}  ${rule}\n    ${message}${note}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::${level} file=${file},line=${line},title=slop: ${rule}::${message}${note}`);
}

function warnGateEdits(changes) {
  const edited = changes.map(({ path }) => path).filter((path) => GATE_FILES.test(path));
  if (edited.length === 0) return;
  const warning = `This change edits the slop gate itself (${edited.join(', ')}). Review that part by hand.`;
  console.log(process.env.GITHUB_ACTIONS ? `::warning title=slop gate edited::${warning}` : warning);
}

const base = findBase(options.base);
const changes = readChanges(base, options.committed ? 'HEAD' : null);
const { authored, problems: pinProblems } = verifyGuestSources(changes, options.committed);
const problems = [
  ...pinProblems,
  ...newProblems(await lintChanges(authored)),
  ...newProblems(styleChanges(changes)),
  ...vagueNames(changes),
  ...findClones(changes),
  ...findDeadCode(authored),
].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

problems.forEach(print);
warnGateEdits(changes);
console.log(problems.length === 0
  ? `slop gate: clean (${changes.length} changed files against ${base.slice(0, 7)})`
  : `\nslop gate: ${problems.length} new problem${problems.length === 1 ? '' : 's'} in this change. Fix the design, not the number: see AGENTS.md.`);
process.exitCode = problems.length === 0 || options.report ? 0 : 1;
