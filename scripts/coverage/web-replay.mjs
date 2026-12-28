// Replay raw runner maps against the checked-out source inventory. CI and
// publication can use different checkout roots. Every map must identify a
// single original root and every reported line must reproduce from counters.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { summary } from './web-report.mjs';

function recordedRoot({ root, sources }, file) {
  const keys = [...sources].map(path => relative(root, path));
  const matches = keys.filter(key => file.endsWith('/' + key));
  assert.equal(matches.length, 1, 'Unknown recorded coverage source ' + file);
  const prefix = file.slice(0, -matches[0].length);
  assert(isAbsolute(prefix), 'Expected absolute runner path ' + file);
  return prefix;
}

function readRunner(directory, name, current) {
  assert.match(name, /^[A-Za-z]+$/, 'Unexpected coverage runner');
  const path = name === 'unit' ? 'vitest/coverage-final.json' : name + '.json';
  const raw = JSON.parse(readFileSync(join(directory, path), 'utf8'));
  const keys = Object.keys(raw);
  assert(keys.length, 'Empty runner map ' + name);
  const prefix = recordedRoot(current, keys[0]);
  const files = keys.map(file => {
    assert(file.startsWith(prefix) && raw[file].path === file, 'Inconsistent runner path ' + file);
    const local = file.slice(prefix.length);
    const path = resolve(current.root, local);
    assert(relative(current.root, path) === local && current.sources.has(path), 'Unlisted runner source ' + file);
    return [path, { ...raw[file], path }];
  });
  return createCoverageMap(Object.fromEntries(files));
}

export function replayWeb(directory, current, report) {
  const names = Object.keys(report.runners);
  const maps = Object.fromEntries(names.map(name => [name, readRunner(directory, name, current)]));
  const replay = summary({ ...current, identity: report.identity }, maps);
  assert.deepEqual(replay.unmapped, [], 'Missing source from recorded runner maps');
  assert.deepEqual(Object.keys(replay.files).sort(), Object.keys(report.files).sort(), 'Different source list');
  for (const [file, row] of Object.entries(replay.files)) {
    assert.deepEqual(row, report.files[file], 'Runner maps disagree with ' + file);
  }
  assert.deepEqual(replay.lines, report.lines, 'Inconsistent executable line totals');
  assert.deepEqual(replay.runners, report.runners, 'Different per-runner totals');
  return maps;
}
