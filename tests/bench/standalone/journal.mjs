import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, sha } from './manifest.mjs';
import { budgets, schedule, settings, totalMinutes } from './plan.mjs';

export const minute = 60_000;

export function writeJson(file, value) {
  const temp = file + '.' + process.pid + '.tmp';
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', {mode:0o600});
  renameSync(temp, file);
}

export function startJournal(manifest, now) {
  return {
    format:1, manifest, budgets, settings, planDigest:sha(JSON.stringify(schedule())),
    begin:now, deadline:now+totalMinutes*minute, limits:{}, attempts:[],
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
  const current = startJournal(manifest, now);
  const state = existsSync(path) ? readJson(path) : current;
  assert.equal(state.format, current.format);
  assert.equal(state.planDigest, current.planDigest, 'Schedule changed');
  assert.deepEqual(state.manifest, manifest, 'Evidence or configuration changed');
  assert.ok(now >= state.begin && now >= (state.attempts.at(-1)?.begin ?? 0), 'Clock moved backwards');
  for (const attempt of state.attempts.filter(x => x.status === 'running')) {
    assert.ok(!alive(attempt.pid), 'An interrupted job is still running');
    attempt.status = 'interrupted';
    attempt.reason = 'Operator exited during the session';
  }
  const save = () => writeJson(path, state);
  save();
  return { state, save };
}

export function jobsFor(state, { only, replace }) {
  const attempted = id => state.attempts.filter(x => x.job.id === id);
  if (!replace) return schedule(only).filter(job => attempted(job.id).length === 0);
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
  // A resumed or filtered pass retains both original deadlines.
  state.limits[series] ??= Math.min(state.deadline, now+budgets[series]*minute);
  const maxSec = { capacity:90, workload:390, startup:120, input:120 }[job.kind] ?? Infinity;
  return Math.min(state.limits[series], state.deadline, now+maxSec*1000);
}
