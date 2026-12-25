// Audit each trial before comparing its rows. Retain all failed observations.
// Supports the original JSONL files or their compressed copies.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readInputs } from '../sweep/read-results.mjs';
import { classification } from '../sweep/report.mjs';
import { starterWave } from './session.mjs';

function read(name, directory = process.argv[2]) {
  const file = join(directory, name + '.jsonl');
  return readInputs([existsSync(file) ? file : file + '.gz']);
}
const target = row => row.target ?? (row.channel === 'electron-native' ? 'desktop' : 'browser');
const key = (kind, row) => [kind, row.N, target(row), row.trial, row.arm].join('/');
const data = new Map();
for (const kind of ['session', 'sweep', 'workload']) {
  for (const row of read(kind)) {
    const id = key(kind, row);
    assert.ok(!data.has(id), 'Duplicate trial ' + id);
    data.set(id, row);
  }
}

function status(kind, row, code) {
  if (row.failed || (code !== undefined && code !== 0)) return 'failed';
  if (kind === 'session') return row.ports?.isolated && row.wav?.sha === starterWave ? 'clean' : 'failed';
  if (kind === 'sweep' || kind === 'dense128') return classification(row, 'cleanFromStart');
  if (row.failures?.length || !row.exports?.deterministic) return 'failed';
  if (row.sustained.cleanFromStart === null) return 'unverifiable';
  return row.sustained.cleanFromStart ? 'clean' : 'dirty';
}

function measurements(kind, row) {
  const result = row.sustained ?? row;
  const probe = result.probe ?? row;
  const { first, second } = row.exports ?? {};
  return {
    coldMs: row.coldMs,
    exportMs: kind === 'session' ? row.wav?.ms : first && second && (first.elapsedMs + second.elapsedMs) / 2,
    cpu: result.cpu?.complete ? result.cpu.pct : undefined,
    endingCpu: result.endingCpu?.complete ? result.endingCpu.pct : undefined,
    endingMs: result.endingCpu?.durationMs,
    backgroundCpu: result.cpu?.backgroundPct,
    memoryMiB: result.rssMiB,
    replyP99: probe.reply?.p99,
    marginP05: probe.margin?.p05,
    editorP95: result.editorAfterFrameMs?.p95,
    startupXruns: result.startupXruns,
    xruns: result.xruns,
    drainXruns: probe.drain?.xruns,
    sends: probe.moduleSends,
    replies: probe.moduleReplies,
  };
}

function signature(row) {
  return JSON.stringify([row.layoutHash, row.driver, row.version, row.runtimeSampleHash, row.helperHash,
    row.mode, row.throttle, row.secs, row.durationSec, row.cpuAfter, row.modules, row.channel, row.experiment,
    row.exports?.first?.sha, row.exports?.second?.sha]);
}

const groups = {};
const arms = new Map(), signatures = new Map();
function record(kind, row, code) {
  const id = key(kind, row);
  const { arm, N, trial } = row;
  const statusLabel = status(kind, row, code);
  const label = [target(row), kind === 'dense128' ? 'supplement' : kind, N].filter(Boolean).join(' ');
  if (statusLabel === 'clean' || statusLabel === 'dirty') {
    const identity = JSON.stringify([row.buildHash, row.nativeBuildHash, row.desktopHostHash, row.executableHash]);
    const peer = target(row) + '/' + arm;
    assert.equal(arms.get(peer) ?? identity, identity, 'Artifact changed ' + id);
    arms.set(peer, identity);
    const value = signature(row);
    assert.equal(signatures.get(label) ?? value, value, 'Unmatched trial ' + id);
    signatures.set(label, value);
  }
  const group = groups[label + ' ' + arm] ??= [];
  assert.ok(!group.some(r => r.trial === trial), 'Duplicate trial ' + id);
  group.push({ trial, status: statusLabel, ...measurements(kind, row) });
}
for (const run of read('runs')) {
  const id = key(run.kind, run);
  const row = data.get(id);
  assert.ok(row, 'Missing trial ' + id);
  assert.ok(Object.hasOwn(run, 'code'), 'Missing exit status ' + id);
  data.delete(id);
  record(run.kind, row, run.code);
}
assert.equal(data.size, 0, 'Unaccounted trials');

// These later probes have their own run order and CPU windows. Keep their
// summaries separate and require every planned arm even when playback failed.
if (process.argv[3]) {
  for (const kind of ['dense128', 'editor']) {
    const rows = read(kind, process.argv[3]);
    const dense = kind === 'dense128';
    assert.equal(rows.length, dense ? 12 : 6, 'Incomplete follow-up ' + kind);
    for (const row of rows) {
      assert.ok(['web', 'wasm'].includes(row.arm) && [1, 2, 3].includes(row.trial));
      assert.ok(row.throttle === 1 && row.mode === 'lock');
      if (dense) assert.ok(row.N === 128 && row.secs === 10 && ['chromium', 'electron-native'].includes(row.channel));
      else assert.ok(target(row) === 'desktop' && row.modules === 16 && row.durationSec === 22 && row.cpuAfter === 15);
      record(kind, row);
    }
  }
}

function summary(rows) {
  const stats = { clean: rows.filter(row => row.status === 'clean').length, total: rows.length };
  for (const metric of Object.keys(rows[0])) {
    if (metric === 'trial') continue;
    const values = rows.map(row => row[metric]).filter(Number.isFinite).sort((a, b) => a - b);
    if (!values.length) continue;
    const mid = Math.floor(values.length / 2);
    const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
    stats[metric] = { n: values.length, median, min: values[0], max: values.at(-1) };
  }
  return stats;
}
for (const [label, rows] of Object.entries(groups)) {
  console.log(JSON.stringify({ label, ...summary(rows), rows }));
}
