import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { command } from './plan.mjs';
import { acidSchedule } from './order.mjs';
import { rawLimit, runChild, size } from './child.mjs';
import { machine, busyPct } from './machine.mjs';
import { unavailable, readJson, sha, harnessDigest, rawDigest, receipts } from './manifest.mjs';
import { interval, jobsFor, preserveFailure, writeJson } from './journal.mjs';

export function outcome(attempt, interrupted) {
  const { before, after, child } = attempt;
  if (interrupted && child.stopped === 'operator interruption') return ['interrupted', child.stopped];
  if (child.stopped) return ['incomplete', child.stopped];
  if (attempt.end > attempt.deadline) return ['incomplete', 'Deadline exceeded'];
  if (child.signal) return ['failed', 'Child terminated with ' + child.signal];
  if (child.code !== 0) return ['failed', child.error ?? 'Nonzero exit'];
  if (before.power !== 'ac' || after.power !== 'ac') return ['interrupted', 'AC power lost or unavailable'];
  if (after.thermalWarnings !== 0) return ['interrupted', 'Thermal warning or unavailable thermal data'];
  return ['recorded', null];
}

function recipe(env) {
  const keys = [
    'ARM','TRIAL','TARGET','CHANNEL','MODE','LAYOUT','WORKLOAD_START','DURATION_SEC',
    'WORKLOAD_MODULES','WORKLOAD_CPU_AFTER','CAPTURE_FLOW','TRIAL_START','TRIALS',
    'PROBES','WARMUP_MS','HORIZON','WUBL_TEST_CLOCK','WUBL_TEST_HIDDEN','WUBL_BENCH_HARDWARE',
    'FLOW_WORKER_MODE','FLOW_RELAY','FLOW_MATRIX','FLOW_STEADY_MS',
  ];
  return Object.fromEntries(keys.filter(k => env[k]).map(k => [k, env[k]]));
}

function roomToStart({job,deadline}, now) {
  const minimum = { capacity:21, sustained:306, workload:303, startup:27, input:18 }[job.kind] ?? 2;
  return deadline-now >= minimum*1000;
}

function pending(state, job, { replace, now, remaining, manifest }) {
  const dir = job.id + (replace ? '-replacement' : '');
  const deadline = interval(state, {job, replace, now});
  const base = { job, dir, begin:now, deadline, replacement:!!replace };
  const problem = unavailable(job, manifest);
  if (problem) return { ...base, status:'unavailable', reason:problem };
  // Leave room for setup, priming, the final drain and group teardown.
  if (!roomToStart(base,now)) return { ...base, status:'incomplete', reason:'Series time exhausted' };
  if (remaining < 8 * 1024 ** 2) return { ...base, status:'incomplete', reason:'Storage limit' };
  return { ...base, status:'running' };
}

async function attemptJob(context, attempt, remaining) {
  const { out, config, builds, policy, save, signal, run, sample, now } = context;
  const { deadline, job } = attempt;
  const dir = join(out, attempt.dir);
  mkdirSync(dir, {mode:0o700});
  const task = command(job, {config, builds, policy, dir, deadline});
  if (job.kind === 'acid') writeJson(task.env.FLOW_ACID_PLAN, acidSchedule());
  attempt.recipe = { entry:task.args[0], args:job.arm ? task.args.slice(1) : [], env:recipe(task.env) };
  save();
  const started = pid => { attempt.pid = pid; save(); };
  attempt.child = await run({ ...task, dir, signal, deadline, started, remaining });
  attempt.after = sample();
  attempt.busyPct = busyPct(attempt.before, attempt.after);
  attempt.files = receipts(dir);
  attempt.rawSha256 = rawDigest(dir,job.kind);
  attempt.bytes = size(dir);
  attempt.end = now();
  assert.ok(attempt.end >= attempt.begin, 'Clock moved backwards');
  [attempt.status, attempt.reason] = outcome(attempt, signal.aborted);
  preserveFailure(dir, attempt);
  save();
  return attempt.bytes;
}

function verifySource(config, manifest) {
  assert.equal(sha(readFileSync(config)), manifest.configDigest, 'Configuration changed');
  assert.equal(harnessDigest(), manifest.harnessDigest, 'Benchmark harness changed');
}

// One child at a time. A partial series can resume, preserving all prior
// attempts, the original global deadline and that series' original deadline.
export function execute(options, journal, io) {
  const { state } = journal;
  const launches = jobsFor(state, options).map(job => ({job, config:options.config, manifest:state.manifest}));
  return executeSequence(options, journal, launches, io);
}

export async function executeSequence(options, journal, launches, io = {}) {
  const { state, save } = journal;
  const { out, replace, signal } = options;
  const { sample = machine, now = Date.now, run = runChild, verify = verifySource } = io;
  let remaining = rawLimit-size(options.study ?? out);
  for (const {job,config,manifest} of launches) {
    if (signal.aborted) break;
    const time = now();
    const prior = state.attempts.at(-1);
    assert.ok(time >= (prior?.end ?? prior?.begin ?? state.begin), 'Clock moved backwards');
    const attempt = pending(state, job, {replace, now:time, remaining, manifest});
    if (attempt.status !== 'running') {
      state.attempts.push(attempt);
      save();
      continue;
    }
    verify(config, manifest);
    const { builds } = readJson(config);
    const context = { config, out, builds, policy:manifest.policy, signal, sample, run, save, now };
    const before = sample();
    if (before.power !== 'ac' || before.thermalWarnings !== 0) {
      state.paused = 'Power ' + before.power + ' or thermal state unsuitable before ' + job.id;
      save();
      return;
    }
    delete state.paused;
    const checked = now();
    if (!roomToStart(attempt,checked)) {
      state.attempts.push({...attempt,end:checked,status:'incomplete',reason:'Preflight exhausted the window'});
      save();
      continue;
    }
    attempt.before = before;
    state.attempts.push(attempt);
    remaining -= await attemptJob(context, attempt, remaining);
    if (attempt.status === 'interrupted') return;
  }
}
