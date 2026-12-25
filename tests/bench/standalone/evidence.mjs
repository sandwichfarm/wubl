import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { readJson, readRows, checkRaw, sha, rawDigest } from './manifest.mjs';
import { settings } from './plan.mjs';
import { checkPlacements } from './chains.mjs';
import { matchingExports } from '../sweep/workload-checks.mjs';
import { summarize as acidSummary } from '../acid-flow/report.mjs';
import { verifyParity } from '../acid-flow/workbench.mjs';

const digest = /^[a-f0-9]{64}$/;
function checkInput(row) {
  assert.equal(row.mode, 'control');
  assert.equal(row.horizon, 'lock');
  assert.equal(row.warmup, 14000);
  assert.equal(row.results.length, 12);
  assert.ok(row.results.every(r => r.note.valid && Number.isFinite(r.engineMs) && r.horizon === 40));
  assert.match(row.offline[0].sha, digest);
  assert.equal(row.offline[0].sha, row.offline[1].sha);
}

function checkEdit(row, kind) {
  const full = kind === 'workload';
  assert.equal(row.mode, 'adaptive');
  assert.equal(row.throttle, 1);
  assert.equal(row.startMode, full ? 'settled' : 'immediate');
  assert.equal(row.durationSec, full ? 300 : 24);
  assert.equal(row.modules, 64);
  assert.equal(row.setup.loaded.length, 64);
  if (full) assert.equal(row.cpuAfter, 15);
  assert.ok(row.sustained.captureFlow && row.sustained.elapsedSec >= row.durationSec * .96);
  assert.ok(row.checks.length && Array.isArray(row.failures));
  assert.match(row.exportSemanticLayoutHash, digest);
  const x = row.exports;
  assert.ok(x.deterministic && matchingExports(x.first, x.second,
    [x.sourceLayoutHash, x.secondLayoutHash, x.finalLayoutHash]));
}

function checkedRow(job, row, manifest) {
  checkRaw(job, row, manifest);
  assert.match(row.layoutHash, digest);
  assert.match(row.semanticLayoutHash, digest);
  if (job.arm < 'D') assert.equal(row.layoutHash, row.semanticLayoutHash);
  else assert.notEqual(row.layoutHash, row.semanticLayoutHash);
  const fixture = ({ capacity:'chains', input:'input' })[job.kind] ?? 'workload';
  const hashes = checkPlacements(row.placements, { arm:job.arm, fixture, count:job.count });
  if (job.kind === 'capacity') {
    assert.equal(row.N, job.count);
    assert.equal(row.layout, 'acid');
    assert.equal(row.built.tracks, job.count/2);
    assert.equal(row.secs, 15);
    assert.equal(row.mode, 'lock');
    assert.equal(row.throttle, 1);
  } else if (job.kind === 'input') checkInput(row);
  else checkEdit(row, job.kind);
  return Object.fromEntries(hashes);
}

function diagnostics(dir, manifest) {
  const root = join(dir,'diagnostics');
  const summary = readJson(join(root,'summary.json'));
  assert.equal(summary.complete, true, 'Diagnostics incomplete');
  assert.deepEqual(summary.settings, settings);
  assert.equal(summary.harnessDigest, manifest.harnessDigest);
  assert.equal(summary.configDigest, manifest.configDigest);
  assert.ok(summary.planned > 0 && summary.planned === summary.rows.length);
  const bytes = readFileSync(join(root,'raw.jsonl'));
  assert.equal(summary.raw.sha256, sha(bytes));
  assert.equal(summary.raw.bytes, bytes.length);
  const rows = bytes.toString().trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, summary.planned);
  assert.ok(rows.every(row => row.status === 'ok'));
  for (const [arm,build] of Object.entries(manifest.builds)) {
    const inventory = summary.builds[arm];
    assert.equal(inventory.buildHash, build.browser.buildHash);
    assert.equal(inventory.revision, build.revision);
    assert.equal(inventory.assetsHash, sha(readFileSync(join(root, arm+'-assets.json'))));
  }
  return { file:'diagnostics/summary.json', trials:rows.length };
}

function aggregate(job, dir, manifest) {
  if (job.kind === 'diagnostics') return diagnostics(dir,manifest);
  const rows = readRows(join(dir, 'raw.jsonl'));
  assert.equal(rows.length, 60);
  assert.ok(rows.every(row => row.status === 'ok' && row.buildHash === manifest.builds.D.browser.buildHash));
  const metadata = readJson(join(dir, 'raw.jsonl.meta.json'));
  assert.equal(metadata.revision, manifest.builds.D.revision);
  verifyParity(metadata.parity);
  const summary = readJson(join(dir, 'raw.jsonl.summary.json'));
  assert.deepEqual(summary, acidSummary(rows, metadata));
  return { file:'raw.jsonl.summary.json', cleanLive:summary.cleanLive };
}

function inspectAttempt(out, attempt, manifest) {
  const { job, status } = attempt;
  const dir = join(out, attempt.dir);
  const evidence = { job, status, dir:attempt.dir, started:!!attempt.before };
  try {
    assert.ok(['recorded', 'failed'].includes(status), attempt.reason ?? status);
    assert.equal(rawDigest(dir,job.kind),attempt.rawSha256,'Raw evidence changed after collection');
    if (!job.arm) {
      evidence.external = aggregate(job, dir, manifest);
      return evidence;
    }
    const rows = readRows(join(dir, 'raw.jsonl'));
    assert.equal(rows.length, 1, 'Expected one raw record');
    evidence.row = rows[0];
    evidence.artifacts = checkedRow(job, evidence.row, manifest);
    // The existing native sweep exits 1 on a dirty or masked point. Keep
    // such rows in the strict capacity checker, including contrary evidence.
    if (status === 'failed') {
      const row = evidence.row;
      const loss = row.cleanFromStart !== true || row.clean !== true || row.failures?.length;
      assert.ok(attempt.child?.code === 1 && !attempt.child?.signal && loss && job.kind !== 'input',
        'Unexpected child failure');
    }
  } catch (error) {
    evidence.issue = String(error.message || 'Invalid evidence').slice(0, 400);
  }
  return evidence;
}

function consistent(records, entries, reason) {
  const seen = new Map(), changed = new Set();
  for (const r of records) {
    for (const [key, value] of entries(r)) {
      if (seen.has(key) && value !== seen.get(key)) changed.add(key);
      seen.set(key, value);
    }
  }
  for (const r of records) {
    if (entries(r).some(([key]) => changed.has(key))) r.issue ??= reason;
  }
}

// Never let a comparison view hide a changed per-arm raw layout or guest.
// Multiple placements on one build must use the exact same guest bytes.
function identities({job, row}) {
  const key = [job.arm,job.kind,job.target,job.count].join('/');
  return [[key, row.layoutHash], [key+'/export', row.exports?.sourceLayoutHash],
    [job.target+'/'+job.arm, row.version], [key+'/semantic', row.semanticLayoutHash]];
}

function guestKeys(record) {
  const arm = ['D','E','F'].includes(record.job.arm) ? 'D' : record.job.arm;
  return Object.entries(record.artifacts).map(([name, hash]) => [arm+'/'+name, hash]);
}

export function evidenceFor(out, state) {
  const selected = new Map();
  for (const attempt of state.attempts) {
    const prior = selected.get(attempt.job.id);
    assert.ok(!prior || prior.status === 'interrupted', 'Duplicate trial in journal');
    selected.set(attempt.job.id, attempt);
  }
  const records = [...selected.values()].map(item => inspectAttempt(out, item, state.manifest));
  const verified = records.filter(r => r.row && !r.issue);
  consistent(verified, identities, 'Raw layout, browser or semantic layout changed across trials');
  consistent(verified, guestKeys, 'Same processor and projection resolved to different guest artifacts');
  return records;
}
