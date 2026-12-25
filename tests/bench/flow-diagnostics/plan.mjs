import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

export function schedule() {
  const rows = [];
  function add(series, orders) {
    for (const [round, order] of orders.entries()) {
      for (const arm of order) rows.push({ series, round:round+1, arm });
    }
  }
  // Planner reuses the independent three-trace comparison. It owns its six alternating passes.
  rows.push({ series:'planner', round:1, arm:'AD' });
  add('transport', ['ACD', 'DCA', 'CAD', 'DAC', 'CDA', 'ADC']);
  add('dsp', ['D','D','D','D','D','D']);
  add('restricted', ['DE','ED']);
  add('launch', ['ABCDEF','FEDCBA']);
  add('memory', ['ACDEF','FEDCA']);
  return rows;
}

export function distribution(values) {
  if (values.length === 0) return null;
  assert.ok(values.every(x => Number.isFinite(x) && x >= 0));
  const sorted = values.toSorted((a,b) => a-b);
  const at = p => sorted[Math.ceil(sorted.length * p / 100) - 1];
  return { count:values.length, p50:at(50), p95:at(95), p99:at(99), max:sorted.at(-1) };
}

export async function planner(builds, signal) {
  const script = join(import.meta.dirname, '../sweep/planner.mjs');
  const { stdout } = await promisify(execFile)(process.execPath, [script, builds.A.root, builds.D.root], {
    signal, timeout:120_000, env:{ ...process.env, TRIALS:'6' }, maxBuffer:256*1024,
  });
  const traces = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(traces.length, 3);
  for (const row of traces) {
    assert.equal(row.blocks, 1000);
    assert.equal(row.wasmPlans, row.blocks, 'Missing planner execution proof');
    assert.match(row.sha, /^[a-f0-9]{64}$/);
    for (const key of ['baseline','feature']) assert.equal(distribution(row[key])?.count, 6);
  }
  return { traces, orders:['AD','DA','AD','DA','AD','DA'], sampleRate:48000, blockFrames:512 };
}
