import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readRows, checkRaw, rawDigest, receipts } from './manifest.mjs';
import { artifactArm } from './plan.mjs';
import { checkPlacements } from './chains.mjs';
import { checkDelivery, lockedPlayback } from './delivery.mjs';
import { accounting } from './resources.mjs';
import { aggregate } from './aggregate.mjs';
import { matchingExports, validMatrixExport } from '../sweep/workload-checks.mjs';
import { editorSummary } from '../sweep/workload-cadence.mjs';
import { validInputResults } from '../sweep/sink-note.mjs';

const digest = /^[a-f0-9]{64}$/;
function checkInput(row, job) {
  assert.equal(row.mode, 'control');
  assert.equal(row.horizon, job.horizon);
  assert.equal(row.target, job.target === 'desktop' ? 'desktop' : 'web');
  assert.equal(row.inputSkewBoundMs, row.observation.skewBoundMs);
  assert.equal(row.warmup, 14000);
  assert.equal(row.results.length, 12);
  assert.ok(validInputResults(row), 'Invalid onset or scheduling observations');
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
  assert.ok(row.sustained.captureFlow && row.sustained.elapsedSec >= row.durationSec);
  const editor = editorSummary(row.sustained.transitionTimings, row.durationSec * 4);
  assert.deepEqual(row.sustained.editor, editor, 'Editor summary differs from observed switches');
  assert.ok(editor.missed >= 0 && row.sustained.editorMissed === editor.missed);
  assert.ok(row.checks.length && Array.isArray(row.failures));
  assert.match(row.exportSemanticLayoutHash, digest);
  const x = row.exports;
  assert.ok(x.deterministic && matchingExports(x.first, x.second,
    [x.sourceLayoutHash, x.secondLayoutHash, x.finalLayoutHash]));
  assert.ok(validMatrixExport(x.first) && validMatrixExport(x.second), 'Unverified scene render');
  assert.equal(x.first.pcmSha256, x.second.pcmSha256, 'PCM changed between exports');
}

function checkedRow(job, row, manifest) {
  checkRaw(job, row, manifest);
  assert.match(row.layoutHash, digest);
  assert.match(row.semanticLayoutHash, digest);
  if (job.arm < 'D') assert.equal(row.layoutHash, row.semanticLayoutHash);
  else assert.notEqual(row.layoutHash, row.semanticLayoutHash);
  const fixture = lockedPlayback(job) ? 'chains' : job.kind === 'input' ? 'input' : 'workload';
  const hashes = checkPlacements(row.placements, { arm:job.arm, fixture, count:job.count });
  if (lockedPlayback(job)) {
    assert.equal(row.N, job.count);
    assert.equal(row.layout, 'acid');
    assert.equal(row.built.tracks, job.count/2);
    assert.equal(row.secs, job.kind === 'sustained' ? 300 : 15);
    assert.equal(row.mode, 'lock');
    assert.equal(row.throttle, 1);
    assert.equal(row.trackLimit, 64);
    assert.equal(row.throttleScope, 'page');
    assert.deepEqual(row.experiment, { QUERY:'', WUBL_SINK_WORKER:'', WUBL_RUNTIME_WORKER:'', PROFILE:'', WEB_TIMING:'' });
  } else if (job.kind === 'input') checkInput(row, job);
  else checkEdit(row, job.kind);
  return Object.fromEntries(hashes);
}

function checkExit(attempt, row) {
  const { status, job, child } = attempt;
  if (status === 'recorded') {
    assert.equal(child.code, 0, 'Nonzero exit');
    return;
  }
  // Existing sweeps exit 1 on dirty and masked points. Preserve those
  // outcomes in capacity checks. Never reinterpret a crash as a clean trial.
  const loss = row.cleanFromStart === false || row.clean === false || row.failures?.length ||
    row.sustained?.clean === false || row.observation?.cleanFromStart === false;
  assert.ok(child.code === 1 && !child.signal && loss && job.kind !== 'input', 'Unexpected child failure');
}

function checkSession(attempt) {
  assert.ok(['recorded', 'failed'].includes(attempt.status), attempt.reason ?? attempt.status);
  assert.ok(attempt.end >= attempt.begin && attempt.end <= attempt.deadline, 'Invalid time window');
  for (const sample of [attempt.before, attempt.after]) {
    assert.equal(sample.power, 'ac', 'AC power unverified');
    assert.equal(sample.thermalWarnings, 0, 'Thermal state unverified');
  }
  assert.ok(!attempt.child.signal && !attempt.child.stopped, 'Child did not exit normally');
}

// Preserve the observed failure without granting an invalid trial a
// denominator. The full row retains phase-specific errors for reproduction.
function failureDetails(row) {
  const o = row.observation;
  return {
    invalid:row.invalid, ready:row.readyErr, error:row.error?.split?.('\n')[0],
    startupXruns:row.startupXruns, xruns:row.xruns, streaming:row.streaming,
    reportedModules:row.built?.modules, silentTracks:row.silentTracks,
    graphFlags:o?.flags, graphFaults:o?.faults, consumedFrames:o?.consumedFrames,
    stages:o?.stages, failures:o?.failures, firstNonzero:o?.pcm?.firstNonzero,
  };
}

function inspectAttempt(out, attempt, manifest) {
  const { job, status } = attempt;
  const dir = join(out, attempt.dir);
  const record = { job, status, dir:attempt.dir, started:!!attempt.before };
  try {
    assert.equal(attempt.dir, job.id + (attempt.replacement ? '-replacement' : ''), 'Unexpected trial directory');
    assert.ok(record.started, attempt.reason ?? status);
    if (attempt.files) assert.deepEqual(receipts(dir), attempt.files, 'Evidence files changed after collection');
    assert.equal(rawDigest(dir,job.kind),attempt.rawSha256 ?? null,'Raw evidence changed after collection');
    if (!job.arm) {
      aggregate(record, dir, manifest);
      checkSession(attempt);
      assert.equal(status, 'recorded', 'Aggregate child failed');
      return record;
    }
    checkSession(attempt);
    assert.ok(attempt.files, 'Missing sealed receipts');
    const rows = readRows(join(dir, 'raw.jsonl'));
    assert.equal(rows.length, 1, 'Expected one raw record');
    record.row = rows[0];
    if (record.row.failed) record.failure = failureDetails(record.row);
    record.process = accounting(dir, job.target, record.row.version);
    record.artifacts = checkedRow(job, record.row, manifest);
    checkDelivery(dir, job, record.row, manifest);
    if (record.failure) {
      record.failure.graphVerified = true;
      throw Error('Sweep marked trial failed');
    }
    checkExit(attempt, record.row);
  } catch (error) {
    record.issue = String(error.message || 'Invalid evidence').replaceAll(dir,'<trial>').slice(0, 400);
  }
  return record;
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
  const projection = ['P','R'].includes(job.arm) ? 'I' : job.arm;
  const key = [projection,job.kind,job.target,job.count].join('/');
  return [[key, row.layoutHash], [key+'/export', row.exports?.sourceLayoutHash],
    [job.target+'/'+job.arm, row.version], [key+'/semantic', row.semanticLayoutHash]];
}

function guestKeys(record) {
  const arm = artifactArm(record.job.arm);
  return Object.entries(record.artifacts).map(([name, hash]) => [arm+'/'+name, hash]);
}

export function evidenceFor(out, state) {
  const selected = new Map();
  for (const attempt of state.attempts) {
    const prior = selected.get(attempt.job.id);
    assert.ok(!prior || prior.status === 'interrupted' && attempt.replacement && !prior.replacement,
      'Duplicate trial in journal');
    selected.set(attempt.job.id, attempt);
  }
  const records = [...selected.values()].map(item => inspectAttempt(out, item, state.manifest));
  const verified = records.filter(r => r.row && !r.issue);
  consistent(verified, identities, 'Raw layout, browser or semantic layout changed across trials');
  consistent(verified, guestKeys, 'Same processor and projection resolved to different guest artifacts');
  return records;
}
