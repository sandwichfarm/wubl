import { relative } from 'node:path';
import { changedLines } from './web-report.mjs';
import { metrics } from './rust-native.mjs';
import { output, root } from './rust-tools.mjs';

export function changesSince(revision, sources) {
  const base = output('git', ['rev-parse', '--verify', '--end-of-options', revision + '^{commit}']).trim();
  const head = output('git', ['rev-parse', 'HEAD']).trim();
  const files = sources.map(source => relative(root, source.path));
  const tracked = new Set(output('git', ['ls-tree', '-r', '-z', '--name-only', base, '--', ...files]).split('\0'));
  const args = ['diff', '--no-ext-diff', '--no-renames', '--no-color'];
  const touched = output('git', [...args, '--name-only', '-z', base, '--', ...files]).split('\0');
  const changes = new Map();
  for (const file of files) {
    if (!tracked.has(file)) changes.set(file, 'new');
    else if (touched.includes(file)) {
      const diff = output('git', [...args, '--unified=0', base, '--', file]);
      changes.set(file, changedLines(diff));
    }
  }
  return { base, head, changes };
}

function fraction({ covered, count } = {}) {
  if (!count) return '—';
  const exact = 100 * covered / count;
  const digits = covered !== count && exact >= 99.995 ? 4 : 2;
  return covered + '/' + count + ' (' + exact.toFixed(digits) + '%)';
}

function row(name, summary) {
  return '| ' + name + ' | ' + metrics.map(key => fraction(summary[key])).join(' | ') + ' |';
}

const headings = [
  '| Target | Lines | Functions | Regions | Branches |',
  '| --- | ---: | ---: | ---: | ---: |',
];

function lineRows(sourceLines) {
  const targets = [sourceLines, sourceLines.native, sourceLines.wasm];
  const fields = [['Entire inventory'], ['Added or modified files', 'changedFiles'],
    ['New files', 'newFiles'], ['Added lines', 'addedLines']];
  return fields.map(([name, key]) => {
    const scores = targets.map(summary => fraction(key ? summary?.[key] : summary));
    return '| ' + name + ' | ' + scores.join(' | ') + ' |';
  });
}

function crateLines(sourceLines) {
  const targets = [sourceLines, sourceLines.native, sourceLines.wasm];
  return Object.keys(sourceLines.crates).sort().map(name => {
    const scores = targets.map(summary => fraction(summary?.crates[name]));
    return '| ' + name + ' | ' + scores.join(' | ') + ' |';
  });
}

function lineGaps(files) {
  if (!files.some(f => f.count)) return ['No mapped production lines were collected.'];
  const gaps = files.filter(f => f.missing.length);
  if (!gaps.length) return ['No missed lines in the production mappings.'];
  return gaps.map(f => '- `' + f.file + '` lines ' + intervals(f.missing));
}

function intervals(lines) {
  return lines.map(([start, end]) => start === end ? start : start + '–' + end).join(', ') || '—';
}

function comparisonRows(comparison) {
  if (!comparison) return [];
  const { files, totals } = comparison;
  const { mappedOnlyNative, mappedOnlyWasm, hitBoth, hitOnlyNative, hitOnlyWasm, missedBoth } = totals;
  const rows = files.filter(f => f.mappedOnlyNative.count || f.mappedOnlyWasm.count
    || f.hitOnlyNative.count || f.hitOnlyWasm.count || f.missedBoth.count);
  return [
    '## Where the targets differ', '',
    'The compiler mapped ' + mappedOnlyNative + ' lines only on native and ' + mappedOnlyWasm + ' only on Wasm.',
    'Among lines mapped on both targets, ' + hitBoth + ' ran on both, ' + hitOnlyNative + ' only on native, '
      + hitOnlyWasm + ' only on Wasm and ' + missedBoth + ' on neither.',
    'A missing counter or an unexecuted path cannot prove that code is unreachable. The totals above include all mappings.', '',
    '| File | Native-only map (count) | Wasm-only map (count) | Both mapped, native hit only (lines) | Both mapped, Wasm hit only (lines) | Both missed (lines) |',
    '| --- | ---: | ---: | --- | --- | --- |',
    ...rows.map(f => '| `' + f.file + '` | ' + [
      f.mappedOnlyNative.count, f.mappedOnlyWasm.count,
      intervals(f.hitOnlyNative.lines), intervals(f.hitOnlyWasm.lines), intervals(f.missedBoth.lines),
    ].join(' | ') + ' |'), '',
  ];
}

function counterNotes(results) {
  const notes = [];
  for (const result of results) {
    if (result.independentUnits) notes.push('The audio source-line union also includes an independent binary unit-test run.');
    for (const f of result.files) {
      if (f.unsafeCounterLines?.length) {
        notes.push('- ' + result.mode + ' `' + f.file + '` lines ' + f.unsafeCounterLines.join(', '));
      }
    }
  }
  if (!notes.length) return [];
  return [
    '## Counter diagnostics', '',
    'Out-of-range counters remain in the LLVM tables. The source-line union accepts only positive safe integer hits.',
    ...notes, '',
  ];
}

function scope(selection) {
  if (!selection) return [];
  if (selection.full) return ['Full run across all Rust crates, including the unit and feature projects for Wasm.', ''];
  const crates = selection.crates?.join(', ') ?? 'all available';
  const defaultTests = crates === 'wubl-mixer' ? 'rust/mixer/tests/mix.rs' : 'all unit and feature files';
  const tests = selection.testFilters.length ? selection.testFilters.join(', ') : defaultTests;
  return [
    '**Scoped run**', '',
    '- Target selection `' + selection.target + '`',
    '- Requested crates `' + crates + '`',
    ...(selection.target === 'native' ? [] : ['- Wasm test selection `' + tests + '`']),
    '',
  ];
}

function standaloneRows(supplemental) {
  if (!supplemental) return [];
  const { results, withStudio } = supplemental;
  const rows = results.flatMap(r => [row(r.mode + ' raw', r.raw), row(r.mode + ' production', r.production)]);
  return [
    '## Standalone Rust tests in Wasm', '',
    'Each binary has its own profile. Production totals include its linked workspace libraries.', '',
    ...headings, ...rows, '',
    '| Binary | Tests | Distinct production source lines |', '| --- | ---: | ---: |',
    ...results.map(r => '| ' + r.mode + ' | ' + r.tests + ' | ' + fraction(r.sourceLines) + ' |'), '',
    ...(withStudio ? ['Together the studio, worklet and standalone Wasm runs exercised ' + fraction(withStudio)
      + ' distinct production source lines, counting each location once.', '', ...lineGaps(withStudio.files)] : []), '',
  ];
}

export function markdown({ base, toolchain, complete, selection, results, allNative, sourceLines, supplemental }) {
  const title = [
    '# Rust coverage', '',
    complete ? 'Collected with ' + toolchain + '.' : '**Incomplete run.** Check the failures in summary.json.',
    '', ...scope(selection),
  ];
  if (!results.length && supplemental) return [...title, ...standaloneRows(supplemental)].join('\n');
  const rows = results.flatMap(r => [row(r.mode + ' raw', r.raw), row(r.mode + ' production', r.production)]);
  if (allNative && results.filter(r => r.mode.startsWith('native-')).length > 1) rows.push(row('All native production', allNative));
  const crates = results.flatMap(r => Object.entries(r.crates).map(([name, data]) =>
    row((r.mode === 'wasm' ? 'Wasm' : 'Native') + ' · ' + name, data.production)));
  const unmapped = sourceLines.files.filter(f => !f.count);
  return [
    ...title,
    '| Distinct production source lines | Union | Native | Wasm |',
    '| --- | ---: | ---: | ---: |',
    ...lineRows(sourceLines), '',
    'The union counts a source line once if either target executes it. Changes use ' + base.slice(0, 12) + '.',
    '',
    ...headings, ...rows, '',
    'The LLVM tables count lines within functions. Production totals separate test-only scopes and external code.',
    '',
    '## Production by crate', '',
    '| Distinct source lines | Union | Native | Wasm |',
    '| --- | ---: | ---: | ---: |',
    ...crateLines(sourceLines), '',
    ...headings, ...crates, '',
    '## Production lines unexecuted on all measured targets', '',
    ...lineGaps(sourceLines.files), '',
    ...comparisonRows(sourceLines.comparison),
    ...standaloneRows(supplemental),
    ...counterNotes(results),
    '## Source files without mapped production lines', '',
    unmapped.length + ' of ' + sourceLines.files.length + ' files. See summary.json for test scopes and gaps.',
    '',
    ...unmapped.map(f => '- `' + f.file + '`'), '',
  ].join('\n');
}
