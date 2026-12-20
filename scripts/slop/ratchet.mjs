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
    if (debt.value + room >= value && (best < 0 || debt.value < debts[best].value)) best = index;
  });
  if (best < 0) return false;
  debts.splice(best, 1);
  return true;
}

const groupByKey = (findings) => {
  const groups = new Map();
  for (const finding of findings) groups.set(finding.key, [...(groups.get(finding.key) ?? []), finding]);
  return groups;
};

/** Old lines claim the debt first, so the new line is the one reported. */
const oldestFirst = (added) => (a, b) => b.value - a.value || Number(added.has(a.line)) - Number(added.has(b.line));

function unsettled({ before, after, added }) {
  const debts = groupByKey(before);
  const open = [...after].sort(oldestFirst(added)).filter((finding) => !settle(debts.get(finding.key) ?? [], finding));
  return { open, debts };
}

/** The same words apart from the numbers: the same function, before it grew. */
const wording = ({ message }) => message.replace(/\d+/g, '#');
const sizeBefore = (finding, debts = []) => debts.find((debt) => wording(debt) === wording(finding))?.value;

/**
 * Problems a change adds. `files` is [{ before, after, added }]. Code moved
 * between files brings its debt along, except a file's own length.
 */
export function newProblems(files) {
  const results = files.map(unsettled);
  const moved = groupByKey(results.flatMap(({ debts }) => [...debts.values()].flat()).filter(({ rule }) => rule !== 'max-lines'));
  return results.flatMap(({ open, debts }) => open
    .filter((finding) => !settle(moved.get(finding.key) ?? [], finding))
    .map((finding) => ({ ...finding, was: sizeBefore(finding, debts.get(finding.key)) })));
}
