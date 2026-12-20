/** What this change touches: files, their old paths, and the lines it adds. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

/** The commit to compare with: where this branch left `ref`. */
export function findBase(ref) {
  try {
    return git('merge-base', 'HEAD', ref).trim();
  } catch (cause) {
    throw new Error(`slop gate: cannot compare with ${ref}. Fetch it, or pass --base <ref>.`, { cause });
  }
}

/** Read a file as it was at `commit`. */
export const readAt = (commit, path) => git('show', `${commit}:${path}`);

/** Added line numbers per file, from a zero-context diff. */
export function parseAddedLines(diff) {
  const added = new Map();
  let lines = new Set();
  let body = 0; // rows left in the hunk: content, whatever it looks like
  for (const row of diff.split('\n')) {
    if (body > 0 && /^[-+]/.test(row)) {
      body--;
      continue;
    }
    if (row.startsWith('+++ b/')) {
      lines = new Set();
      added.set(row.slice(6).replace(/\t$/, ''), lines);
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (!hunk) continue;
    const [removed, start, count] = [hunk[1] ?? 1, hunk[2], hunk[3] ?? 1].map(Number);
    body = removed + count;
    for (let line = start; line < start + count; line++) lines.add(line);
  }
  return added;
}

/** `git diff --name-status -z` as { status, oldPath, path }. */
export function parseNameStatus(output) {
  const fields = output.split('\0');
  const files = [];
  while (fields.length > 1) {
    const status = fields.shift()[0];
    const oldPath = fields.shift();
    const path = status === 'R' || status === 'C' ? fields.shift() : oldPath;
    files.push({ status, oldPath: status === 'A' ? null : oldPath, path });
  }
  return files;
}

const allLines = (text) => new Set(text.split('\n').map((_, index) => index + 1));

function untracked() {
  return git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean)
    .map((path) => ({ status: 'A', oldPath: null, path, added: allLines(readFileSync(path, 'utf8')) }));
}

/**
 * Every file changed between `base` and the commit `head`. Without a head, the
 * working tree, with files git does not know yet.
 */
export function readChanges(base, head) {
  const range = head ? [base, head] : [base];
  const added = parseAddedLines(git('-c', 'core.quotePath=false', 'diff', '-M', '-U0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', ...range));
  const files = parseNameStatus(git('diff', '-M', '--name-status', '-z', ...range))
    .map((file) => ({ ...file, added: added.get(file.path) ?? new Set() }));
  const all = head ? files : [...files, ...untracked()];
  const read = head ? (path) => readAt(head, path) : (path) => readFileSync(path, 'utf8');
  return all.map((file) => ({
    ...file,
    before: () => (file.oldPath ? readAt(base, file.oldPath) : null),
    after: () => (file.status === 'D' || (!head && !existsSync(file.path)) ? null : read(file.path)),
  }));
}
