import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { createCoverageSummary } from '@vitest/istanbul-lib-coverage';
import { unmappedChanges } from './source-identity.mjs';
import { auditCounts, extraCounters } from './web-audit.mjs';

const metrics = ['lines', 'functions', 'branches', 'statements'];
const source = /^(?:(?:apps\/(?:studio|web)|(?:devices|packages)\/[^/]+)\/src\/(?!generated\/).+\.(?:ts|tsx|js|svelte)|apps\/desktop\/[^/]+\.cjs|packages\/[^/]+\/bin\/[^/]+\.mjs)$/;
const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 ** 2 });
const listed = (root, ...args) => git(root, ...args).split('\0').filter(path => source.test(path));

export function changedLines(diff) {
  const lines = new Set();
  for (const match of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(match[1]);
    const count = Number(match[2] ?? 1);
    for (let i = 0; i < count; i++) lines.add(start + i);
  }
  return lines;
}

export function inventory(root, revision) {
  const base = git(root, 'rev-parse', '--verify', '--end-of-options', revision + '^{commit}').trim();
  const tracked = new Set(listed(root, 'ls-tree', '-r', '-z', '--name-only', base));
  const sources = new Set(listed(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')
    .map(file => resolve(root, file)).filter(existsSync));
  const changes = new Map();
  for (const file of listed(root, 'diff', '--no-renames', '--name-only', '-z', base, '--')) {
    if (!tracked.has(file) || !sources.has(resolve(root, file))) continue;
    const diff = git(root, 'diff', '--no-ext-diff', '--no-color', '--unified=0', base, '--', file);
    changes.set(resolve(root, file), changedLines(diff));
  }
  for (const file of sources) {
    if (!tracked.has(relative(root, file).split(sep).join('/'))) changes.set(file, 'new');
  }
  return { root, sources, changes, base, head: git(root, 'rev-parse', 'HEAD').trim() };
}

function totals(summary) {
  return Object.fromEntries(metrics.map(key => {
    const { covered, total } = summary[key];
    return [key, { covered, total }];
  }));
}

function laneSummary(map, changes) {
  const changed = createCoverageSummary();
  const added = createCoverageSummary();
  for (const file of map.files()) {
    if (!changes.has(file)) continue;
    const summary = map.fileCoverageFor(file).toSummary();
    changed.merge(summary);
    if (changes.get(file) === 'new') added.merge(summary);
  }
  return { files: map.files().length, all: totals(map.getCoverageSummary()), changed: totals(changed), new: totals(added) };
}

function lineCounts(lines) {
  return { covered: lines.filter(([, hits]) => hits > 0).length, total: lines.length };
}

// Vite, Svelte, Node and Vitest do not emit equivalent function or branch trees.
// Union only exact source-line keys. Keep other denominators specific to their runner.
function fileSummary(entries, change, identity, file) {
  const hits = new Map();
  const runners = {};
  const implicitElse = identity ? auditCounts(file, entries, identity.lineCount) : [];
  for (const [name, coverage] of entries) {
    runners[name] = totals(coverage.toSummary());
    for (const [line, count] of Object.entries(coverage.getLineCoverage())) {
      hits.set(Number(line), Math.max(hits.get(Number(line)) ?? 0, count));
    }
  }
  const unmapped = identity && unmappedChanges(identity, change, hits);
  const extra = identity ? extraCounters({ file, sha256: identity.sha256, unmapped, entries }) : [];
  const unmappedChangesAfterAudit = unmapped?.filter(line => !extra.some(hit => hit.runner && hit.line === line));
  for (const hit of extra) hits.set(hit.line, hit.count);
  const lines = [...hits.entries()].sort(([a], [b]) => a - b);
  const added = lines.filter(([line]) => change === 'new' || change?.has(line));
  return {
    lines: lineCounts(lines), changedLines: lineCounts(added),
    unmappedChanges: unmappedChangesAfterAudit, extraCounters: extra,
    ...(implicitElse.length ? { implicitElse } : {}),
    missed: lines.filter(([, count]) => !count).map(([line]) => line),
    missedChanged: added.filter(([, count]) => !count).map(([line]) => line),
    status: change === 'new' ? 'new' : change ? 'modified' : 'unchanged',
    runners,
  };
}

function sum(files, metric) {
  const result = { covered: 0, total: 0 };
  for (const file of files) {
    result.covered += file[metric].covered;
    result.total += file[metric].total;
  }
  return result;
}

const areaOwner = file => file.startsWith('apps/desktop/') ? 'desktop' : 'web';

export function scopedLines(report, scope) {
  const rows = Object.entries(report.files).filter(([file]) => areaOwner(file) === scope).map(([, row]) => row);
  return { ...sum(rows, 'lines'), addedLines: sum(rows, 'changedLines') };
}

// Linux CI measures the packaged host in a separate job. Keep every line in
// the published report and assign each source file to exactly one job.
export function uncoveredLines(report, scope, { onlyChanges = false } = {}) {
  if (!['all', 'desktop', 'web'].includes(scope)) throw Error('Unknown coverage scope ' + scope);
  const missing = [];
  for (const [file, row] of Object.entries(report.files)) {
    const owner = areaOwner(file);
    if (scope !== 'all' && scope !== owner) continue;
    const lines = onlyChanges ? row.missedChanged : row.missed;
    if (lines.length) missing.push(file + ' ' + lines.join(', '));
  }
  return missing;
}

function areaOf(path) {
  const [workspace, project, section, directory, child] = path.split('/');
  if (workspace === 'devices') return workspace;
  if (workspace === 'apps' && project === 'studio' && section === 'src') {
    return child ? 'apps/studio/src/' + directory : 'apps/studio/src';
  }
  return project ? workspace + '/' + project : workspace;
}

function areas(files) {
  const groups = Map.groupBy(Object.entries(files), ([path]) => areaOf(path));
  return Object.fromEntries([...groups.keys()].sort().map(key => {
    const records = groups.get(key).map(([, file]) => file);
    return [key, {
      files: records.length, unmapped: records.filter(file => !Object.keys(file.runners).length).length,
      lines: sum(records, 'lines'), changedLines: sum(records, 'changedLines'),
    }];
  }));
}

export function summary({ root, sources, changes, base, head, identity }, maps) {
  const files = {};
  const runners = {};
  const bySource = new Map(Array.from(sources, file => [file, []]));
  for (const [name, map] of Object.entries(maps)) {
    runners[name] = laneSummary(map, changes);
    for (const file of map.files()) {
      if (!bySource.has(file)) throw Error('Unexpected coverage for ' + file);
      bySource.get(file).push([name, map.fileCoverageFor(file)]);
    }
  }
  const unmapped = [];
  for (const [file, entries] of bySource) {
    const path = relative(root, file).split(sep).join('/');
    if (!entries.length) unmapped.push(path);
    files[path] = fileSummary(entries, changes.get(file), identity?.files[path], file);
  }
  const all = Object.values(files);
  const lines = {
    all: sum(all, 'lines'),
    changedFiles: sum(all.filter(file => file.status !== 'unchanged'), 'lines'),
    newFiles: sum(all.filter(file => file.status === 'new'), 'lines'),
    changedLines: sum(all, 'changedLines'),
  };
  return { head, base, identity, sourceFiles: all.length, unmapped, lines, runners, areas: areas(files), files };
}

const fraction = ({ covered, total }) => total ? covered + '/' + total + ' (' + (100 * covered / total).toFixed(2) + '%)' : '—';

function journeyTable({ runs, measured, unmeasured, unminified }) {
  const successful = runs.filter(run => run.status === 0 && run.name !== 'site');
  return [
    '',
    '| Isolated journey | Result | Seconds | Application scripts |',
    '| --- | --- | ---: | ---: |',
    ...runs.map(({ name, status, seconds, scripts }) =>
      '| ' + name + ' | ' + (status ? 'Failed (' + status + ')' : 'Passed') + ' | ' + seconds.toFixed(2) + ' | ' + scripts + ' |'),
    '',
    'Coverage includes ' + successful.length + ' successful Studio journeys. The homepage row uses the composed site test.',
    'Failed journeys contribute no counters.',
    'Worker and worklet measurements cover the playback and export scenario.',
    'The guest row counts ' + measured.length + ' bundled scripts with verified bytes and a hit in their own source. Unmeasured devices stay in the denominator.',
    unmeasured.length ? 'Missing guest traces for ' + unmeasured.join(', ') + '.' : '',
    unminified ? 'The unminifiedGuest row covers a separate pass over ' + unminified.measured.length
      + ' modules with statement boundaries preserved. Only source lines are combined with release coverage.' : '',
    'Performance comparisons run separately. Any instrument checks profiled here retain their original assertions.',
  ];
}

export function markdown(report) {
  const rows = Object.entries(report.runners).map(([name, lane]) => [
    name, lane.files, ...metrics.map(metric => fraction(lane.all[metric])), fraction(lane.changed.lines),
  ]);
  return [
    '# Studio, module and desktop adapter coverage',
    '',
    'Head `' + report.head + '` compared with `' + report.base + '`.',
    report.failures.length ? '**Test failures occurred.** See summary.json and the test log.' : '',
    '',
    '| Runner | Files | Lines | Functions | Branches | Statements | Lines in changed files |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows.map(values => '| ' + values.join(' | ') + ' |'),
    '',
    report.chromium
      ? 'Node covers desktop host tests and offline CLI commands, including their TypeScript sources.'
      : 'Node covers desktop host tests and both CLI help commands.',
    report.runners.fixtures ? 'The fixtures row uses the dedicated e2e-mode bundle with its own source maps.' : '',
    report.runners.quickjs ? 'The quickjs row measures the embedded SINE example in a strict worker. The original and diagnostic runs returned identical state and stereo samples.' : '',
    report.runners.torusLifecycle ? 'The torusLifecycle row measures React mount, teardown and remount in Chromium. A second page blocks WebAssembly compilation. The fixture uses Vite’s TSX transform to align source positions with Vitest.' : '',
    report.runners.views ? 'The views row tests isolated settings controls, a pane toolbar, pending signer prompts and both ranges of the Prism bar.' : '',
    report.electron ? 'Electron uses a hidden package and the simulated audio clock. File bytes match the source checkout.' : '',
    ...report.chromium ? [
      'Vitest covers unit and feature tests, including TSX. The timed project runs separately.',
      'Chromium profiles a private unminified build with hidden source maps. Browser totals include unrequested lazy modules. Each realm reports loaded scripts.',
      'Browser activity includes demo startup, starter playback, scene export and virtual microphone capture.',
    ] : [],
    ...report.journeys ? journeyTable(report.journeys) : [],
    '',
    '| Distinct source lines | Coverage |',
    '| --- | ---: |',
    '| Entire inventory | ' + fraction(report.lines.all) + ' |',
    '| Added or modified files | ' + fraction(report.lines.changedFiles) + ' |',
    '| New files | ' + fraction(report.lines.newFiles) + ' |',
    '| Added lines | ' + fraction(report.lines.changedLines) + ' |',
    '',
    '| Source area | Files | Distinct lines | Added lines | Unmapped files |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...Object.entries(report.areas).map(([area, group]) => [
      '| `' + area + '`', group.files, fraction(group.lines), fraction(group.changedLines), group.unmapped + ' |',
    ].join(' | ')),
    '',
    'Count each measured file and line pair once. Function and branch mappings differ by compiler, so totals stay separate.',
    report.chromium ? 'The inventory covers production TS, TSX, JS and Svelte in Studio, Web, devices and packages, desktop CommonJS and CLI entry points.'
      : 'This report covers desktop CommonJS and CLI entry points.',
    'Generated bindings and third-party code sit outside the inventory. See summary.json for individual files and uncovered lines.',
    ...report.identity ? [
      'Inventory SHA-256 ' + report.identity.sha256 + '.',
      'Added lines without statement counters receive a separate source audit. The extraCounters entries identify executable starts and their exact expression counters.',
      'The implicitElse entries flag negative residuals on synthetic branches without any original source location. These cannot contribute line hits.',
      'Each file lists remaining physical additions without a counter under `unmappedChanges`. This includes comments and type declarations.',
    ] : [],
    '',
    'Unmapped files ' + report.unmapped.length + ' of ' + report.sourceFiles + '.',
    '',
  ].join('\n');
}
