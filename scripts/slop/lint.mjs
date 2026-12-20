/** Size, honesty and layering, through ESLint (eslint.config.mjs). */
import { resolve } from 'node:path';
import { ESLint } from 'eslint';

const CODE = /\.(ts|tsx|js|mjs|cjs|svelte)$/;

/** How each measured rule words its number. */
const MEASURES = {
  'max-lines': /too many lines \((\d+)\)/,
  'max-lines-per-function': /too many lines \((\d+)\)/,
  complexity: /complexity of (\d+)/,
  'max-depth': /too deeply \((\d+)\)/,
  'max-params': /too many parameters \((\d+)\)/,
  'max-nested-callbacks': /nested callbacks \((\d+)\)/,
  'sonarjs/cognitive-complexity': /from (\d+) to/,
};

export function toFinding(file, { ruleId, message: text, line }) {
  const message = text.replace(/\s+/g, ' ');
  const rule = ruleId ?? 'parse';
  const measured = MEASURES[rule]?.exec(message);
  if (MEASURES[rule] && !measured) throw new Error(`slop gate: cannot read the size in "${message}" (${rule})`);
  return {
    file, line, rule, message,
    // A size is compared by rule alone: renaming a long function does not make it new.
    key: measured ? rule : `${rule}:${message}`,
    value: measured ? Number(measured[1]) : 1,
  };
}

async function lint(eslint, path, text) {
  if (text === null) return [];
  const [result] = await eslint.lintText(text, { filePath: resolve(path) });
  return (result?.messages ?? []).map((message) => toFinding(path, message));
}

/** Each changed file's findings before and after. Both sides use this change's rules. */
export async function lintChanges(changes) {
  const eslint = new ESLint();
  const files = [];
  for (const change of changes.filter(({ path, oldPath }) => CODE.test(path) || CODE.test(oldPath ?? ''))) {
    files.push({
      added: change.added,
      before: await lint(eslint, change.path, change.before()),
      after: await lint(eslint, change.path, change.after()),
    });
  }
  return files;
}
