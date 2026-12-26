import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { rawDigest, readJson, readRows, receipts, sha } from './manifest.mjs';
import { budgets, schedule, settings, totalMinutes } from './plan.mjs';
import { orderProof } from './order.mjs';
import { schedule as diagnosticPlan } from '../flow-diagnostics/plan.mjs';

export const minute = 60_000;

export function approvedPlan() {
  return { ...orderProof(), diagnostics:diagnosticPlan(), jobs:schedule() };
}

export function writeJson(file, value) {
  const temp = file + '.' + process.pid + '.tmp';
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', {mode:0o600});
  renameSync(temp, file);
}

export function startJournal(manifest, now) {
  const plan = approvedPlan();
  return {
    format:2, manifest, budgets, settings, planDigest:sha(JSON.stringify(plan)),
    begin:now, deadline:Math.min(now+totalMinutes*minute, manifest.deadlineUnixMs ?? Infinity),
    origins:{}, limits:{}, attempts:[],
  };
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return false;
  }
}

// Exclusive writer for this run. A crashed process leaves its active attempt
// visible. Never race a still-running browser launcher or replay a partial row.
export async function locked(out, run) {
  mkdirSync(out, { recursive:true, mode:0o700 });
  const lock = join(out, '.active');
  if (existsSync(lock)) {
    assert.ok(!alive(readJson(lock).pid), 'Another operator owns this run');
    rmSync(lock);
  }
  writeFileSync(lock, JSON.stringify({pid:process.pid}), {flag:'wx', mode:0o600});
  try { return await run(); }
  finally { rmSync(lock); }
}

export function openJournal(out, manifest, now) {
  const path = join(out, 'journal.json');
  const saved = existsSync(path) ? readJson(path) : null;
  const state = saved ?? startJournal(manifest, now);
  const approved = join(out,'plan.json');
  if (!saved) writeJson(approved, approvedPlan());
  assert.deepEqual(state.manifest, manifest, 'Evidence or configuration changed');
  verifyJournal(out, state);
  recoverAttempts(out,state,now);
  const save = () => writeJson(path, state);
  save();
  return { state, save };
}

export function recoverAttempts(out, state, now) {
  const last = state.attempts.at(-1);
  assert.ok(now >= state.begin && now >= (last?.end ?? last?.begin ?? 0), 'Clock moved backwards');
  for (const attempt of state.attempts.filter(x => x.status === 'running')) {
    assert.ok(!alive(attempt.pid), 'An interrupted job is still running');
    const dir = join(out, attempt.dir);
    attempt.status = 'interrupted';
    attempt.reason = 'Operator exited during the session';
    attempt.end = now;
    attempt.rawSha256 = rawDigest(dir, attempt.job.kind);
    if (existsSync(dir)) attempt.files = receipts(dir);
    preserveFailure(dir, attempt);
  }
}

export function verifyJournal(out, state) {
  const current = startJournal(state.manifest, state.begin);
  const plan = readJson(join(out,'plan.json'));
  assert.equal(sha(JSON.stringify(plan)), current.planDigest, 'Order changed');
  assert.equal(state.format, current.format);
  assert.equal(state.planDigest, current.planDigest, 'Schedule changed');
  assert.deepEqual(state.budgets, current.budgets, 'Budget changed');
  assert.deepEqual(state.settings, current.settings, 'Audio settings changed');
  assert.equal(state.deadline, current.deadline, 'Deadline changed');
  validateAttempts(state);
}

// An operator shutdown can race with a product failure already on disk.
// The external interruption reserve must never erase such a failure.
export function preserveFailure(dir, attempt) {
  if (attempt.status !== 'interrupted' || !attempt.job.arm) return;
  let rows;
  try { rows = readRows(join(dir,'raw.jsonl')); }
  catch (error) {
    attempt.status = 'incomplete';
    attempt.reason = 'Unverifiable interrupted row: ' + error.message;
    return;
  }
  const loss = row => row.failed || row.status === 'failed' || row.failures?.length ||
    row.clean === false || row.cleanFromStart === false || row.sustained?.clean === false ||
    row.observation?.cleanFromStart === false;
  if (rows.some(loss)) {
    attempt.status = 'failed';
    attempt.reason = 'Product failure before external interruption';
  }
}

export function jobsFor(state, { only, replace }) {
  const attempted = id => state.attempts.filter(x => x.job.id === id);
  if (!replace) {
    const remaining = schedule().filter(job => attempted(job.id).length === 0);
    if (!only) return remaining;
    const jobs = remaining.filter(job => job.series === only);
    assert.ok(!jobs.length || jobs[0] === remaining[0], 'Follow the approved series order');
    return jobs;
  }
  assert.equal(only, undefined, 'Use --replace without --only');
  const attempts = attempted(replace);
  assert.equal(attempts.length, 1, 'Expected one previous attempt');
  assert.equal(attempts[0].status, 'interrupted', 'Only external interruptions can be replaced');
  const job = schedule().find(x => x.id === replace);
  assert.ok(job?.arm, 'Aggregate series cannot be rerun as one replacement');
  return [job];
}

export function interval(state, { job, replace, now }) {
  const series = replace ? 'reserve' : job.series;
  const bucket = replace ? 'reserve' : job.bucket;
  const paid = chargedMs(state, bucket);
  const remaining = Math.max(0, state.budgets[bucket] * minute - paid);
  const duration = state.budgets[series] + (series === 'capacity' ? state.budgets.placementRoute : 0);
  state.origins[series] ??= now;
  assert.ok(state.origins[series] >= state.begin && state.origins[series] <= now, 'Invalid series start');
  const end = Math.min(state.deadline, state.origins[series] + duration * minute);
  state.limits[series] ??= end;
  assert.equal(state.limits[series], end, 'Series deadline changed');
  const maxSec = { capacity:90, sustained:390, workload:390, startup:120, input:120 }[job.kind] ?? Infinity;
  return Math.min(state.limits[series], state.deadline, now+maxSec*1000, now+remaining);
}

// Wall gaps never extend the original deadlines. Inside the interleaved
// series only actual attempts debit one of the two cumulative sub-budgets.
export function chargedMs(state, bucket) {
  let charged = 0;
  for (const attempt of state.attempts) {
    if ((attempt.replacement ? 'reserve' : attempt.job.bucket) !== bucket) continue;
    charged += (attempt.end ?? attempt.begin) - attempt.begin;
  }
  return charged;
}

export function validateAttempts(state, planned = schedule()) {
  const seen = new Map();
  let index = 0, last = state.begin;
  const replay = { ...state, attempts:[], limits:{ ...state.limits }, origins:{ ...state.origins } };
  for (const attempt of state.attempts) {
    const { job, begin, end, replacement } = attempt;
    const prior = seen.get(job.id);
    assert.ok(Number.isSafeInteger(begin) && begin >= last && (end ?? begin) >= begin, 'Overlapping attempts');
    last = end ?? begin;
    if (replacement) {
      assert.ok(prior?.status === 'interrupted' && !prior.replacement && job.arm, 'Invalid replacement');
      assert.deepEqual(job, prior.job);
    } else {
      assert.ok(!prior, 'Duplicate trial in journal');
      assert.deepEqual(job, planned[index++], 'Changed or reordered trial');
    }
    assert.equal(attempt.dir, job.id + (replacement ? '-replacement' : ''), 'Unexpected job directory');
    assert.equal(attempt.deadline, interval(replay, {job, replace:replacement, now:begin}), 'Attempt deadline changed');
    assert.ok(['recorded','failed','unavailable','interrupted','incomplete','running'].includes(attempt.status));
    if (attempt.status === 'running') assert.equal(attempt, state.attempts.at(-1));
    if (attempt.status === 'recorded') assert.ok(end <= attempt.deadline, 'Late trial');
    replay.attempts.push(attempt);
    seen.set(job.id, attempt);
  }
}
