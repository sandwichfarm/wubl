import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { command } from './plan.mjs';
import { rawLimit, runChild, size } from './child.mjs';
import { machine, busyPct } from './machine.mjs';
import { unavailable, readJson, sha, harnessDigest, rawDigest } from './manifest.mjs';
import { interval, jobsFor } from './journal.mjs';

export function outcome(attempt, interrupted) {
  const { before, after, child } = attempt;
  if (before.power === 'ac' && after.power === 'battery') return ['interrupted', 'AC power lost'];
  if (interrupted && child.stopped === 'operator interruption') return ['interrupted', child.stopped];
  if (child.stopped) return ['incomplete', child.stopped];
  if (attempt.end > attempt.deadline) return ['incomplete', 'Deadline exceeded'];
  if (child.signal) return ['failed', 'Child terminated with ' + child.signal];
  if (child.code !== 0) return ['failed', child.error ?? 'Nonzero exit'];
  return ['recorded', null];
}

function recipe(env) {
  const keys = [
    'ARM','TRIAL','TARGET','CHANNEL','MODE','LAYOUT','WORKLOAD_START','DURATION_SEC',
    'WORKLOAD_MODULES','WORKLOAD_CPU_AFTER','CAPTURE_FLOW','TRIAL_START','TRIALS',
    'PROBES','WARMUP_MS','HORIZON','WUBL_TEST_CLOCK','WUBL_TEST_HIDDEN','WUBL_BENCH_HARDWARE',
  ];
  return Object.fromEntries(keys.filter(k => env[k]).map(k => [k, env[k]]));
}

function pending(state, job, { replace, now, remaining }) {
  const dir = job.id + (replace ? '-replacement' : '');
  const deadline = interval(state, {job, replace, now});
  const base = { job, dir, begin:now, deadline };
  const problem = unavailable(job, state.manifest);
  if (problem) return { ...base, status:'unavailable', reason:problem };
  const minimum = { capacity:15, workload:300, startup:24, input:14 }[job.kind] ?? 2;
  if (deadline-now < minimum*1000) return { ...base, status:'incomplete', reason:'Series time exhausted' };
  if (remaining < 8 * 1024 ** 2) return { ...base, status:'incomplete', reason:'Storage limit' };
  return { ...base, status:'running' };
}

async function attemptJob(context, attempt, remaining) {
  const { out, config, builds, save, signal, run, sample, now } = context;
  const { deadline, job } = attempt;
  const dir = join(out, attempt.dir);
  mkdirSync(dir, {mode:0o700});
  const task = command(job, {config, builds, dir, deadline});
  attempt.recipe = { entry:task.args[0], args:job.arm ? task.args.slice(1) : [], env:recipe(task.env) };
  save();
  const started = pid => { attempt.pid = pid; save(); };
  attempt.child = await run({ ...task, dir, signal, deadline, started, remaining });
  attempt.end = now();
  attempt.after = sample();
  attempt.busyPct = busyPct(attempt.before, attempt.after);
  [attempt.status, attempt.reason] = outcome(attempt, signal.aborted);
  attempt.rawSha256 = rawDigest(dir,job.kind);
  attempt.bytes = size(dir);
  save();
  return attempt.bytes;
}

function verifySource(config, manifest) {
  assert.equal(sha(readFileSync(config)), manifest.configDigest, 'Configuration changed');
  assert.equal(harnessDigest(), manifest.harnessDigest, 'Benchmark harness changed');
}

// One child at a time. A partial series can resume, preserving all prior
// attempts, the original global deadline and that series' original deadline.
export async function execute(options, journal, io = {}) {
  const { state, save } = journal;
  const { config, out, replace, signal } = options;
  const { sample = machine, now = Date.now, run = runChild, verify = verifySource } = io;
  const builds = readJson(config).builds;
  const context = { config, out, builds, signal, sample, run, save, now };
  let remaining = rawLimit-size(out);
  for (const job of jobsFor(state, options)) {
    if (signal.aborted) break;
    const attempt = pending(state, job, {replace, now:now(), remaining});
    if (attempt.status !== 'running') {
      state.attempts.push(attempt);
      save();
      continue;
    }
    verify(config, state.manifest);
    attempt.before = sample();
    if (attempt.before.power === 'battery') {
      state.paused = 'On battery before ' + job.id;
      save();
      return;
    }
    delete state.paused;
    state.attempts.push(attempt);
    remaining -= await attemptJob(context, attempt, remaining);
    if (attempt.status === 'interrupted') return;
  }
}
