/**
 * Known debt may shrink or move, never grow. A finding is
 * { file, line, rule, key, value, message }: `key` names the kind of problem and
 * `value` its size (1 for a problem that has no size).
 */
import { WIRING_LINES } from './limits.mjs';

/** Take the smallest debt that covers the finding, so one new problem is reported once. */
function settle(debts, { rule, value }) {
  const room = WIRING_LINES[rule] ?? 0;
  let best = -1;
  debts.forEach((debt, index) => {
    if (debt + room >= value && (best < 0 || debt < debts[best])) best = index;
  });
  if (best < 0) return false;
  debts.splice(best, 1);
  return true;
}

const groupDebts = (findings) => {
  const groups = new Map();
  for (const { key, value } of findings) groups.set(key, [...(groups.get(key) ?? []), value]);
  return groups;
};

/** Old lines claim the debt first, so the new line is the one reported. */
const oldestFirst = (added) => (a, b) => b.value - a.value || Number(added.has(a.line)) - Number(added.has(b.line));

function unsettled({ before, after, added }) {
  const debts = groupDebts(before);
  const open = [...after].sort(oldestFirst(added)).filter((finding) => !settle(debts.get(finding.key) ?? [], finding));
  return { open, debts };
}

/**
 * Problems a change adds. `files` is [{ before, after, added }]. Code moved
 * between files brings its debt along, except a file's own length.
 */
export function newProblems(files) {
  const results = files.map(unsettled);
  const moved = new Map();
  for (const { debts } of results) {
    for (const [key, values] of debts) if (!key.startsWith('max-lines:')) moved.set(key, [...(moved.get(key) ?? []), ...values]);
  }
  return results.flatMap(({ open, debts }) => open
    .filter((finding) => !settle(moved.get(finding.key) ?? [], finding))
    .map((finding) => ({ ...finding, was: debts.get(finding.key)?.[0] })));
}
