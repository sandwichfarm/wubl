import assert from 'node:assert/strict';
import { join } from 'node:path';
import { acidSchedule, observations } from './order.mjs';

export const revisions = {
  A: '7023da45137667b2fc06129a4b33eb51a95f6f21',
  B: 'a156c42bf0063e6f0444003263940ca2ffe05460',
  C: 'fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2',
  D: '622bcff337c4a3961cfdd46c9473301751502d6d',
};
export const budgets = Object.freeze({
  capacity:145, placementRoute:20, editor:205, acid:35, sustained:135, diagnostics:45, reserve:15,
});
export const series = ['capacity', 'editor', 'acid', 'sustained', 'diagnostics'];
export const totalMinutes = Object.values(budgets).reduce((a,b) => a+b);
export const settings = { sampleRate:48000, channels:2, format:'Float32', frames:512, throttle:1 };
export const counts = [16, 32, 64, 96];

export function artifactArm(arm) {
  assert.match(arm, /^[ABCDEFIWMPR]$/);
  return ({ E:'D', F:'D', W:'I', M:'I', P:'I', R:'I' })[arm] ?? arm;
}

function workload(row) {
  const request = row.case;
  if (request === 'settled') return { kind:'workload', count:64 };
  if (request === 'immediate') return { kind:'startup', count:64 };
  if (request === 'locked' || request === 'adaptive') {
    return { kind:'input', count:2, horizon:request === 'locked' ? 'lock' : 'adaptive' };
  }
  return { kind:row.group === 'sustained' ? 'sustained' : 'capacity', count:request };
}

// Keep the 150 Acid positions in a single launcher to preserve browser cache
// conditions. Each child position and its output is checked independently.
export function schedule(only) {
  if (only) assert.ok(series.includes(only), 'Unrecognized series');
  const jobs = [];
  for (const row of observations()) {
    if (row.group === 'acid') {
      if (!jobs.some(job => job.kind === 'acid')) {
        jobs.push({ id:'acid', series:'acid', bucket:'acid', kind:'acid', index:row.index, trials:acidSchedule().length });
      }
      continue;
    }
    jobs.push({
      id:row.trial, index:row.index, series:row.group === 'placementRoute' ? 'capacity' : row.group,
      bucket:row.group, block:row.block, position:row.position, predecessor:row.predecessor,
      arm:row.arm, target:row.host === 'web' ? 'browser' : 'desktop', trial:row.round, ...workload(row),
    });
  }
  jobs.push({ id:'diagnostics', series:'diagnostics', bucket:'diagnostics', kind:'diagnostics' });
  return only ? jobs.filter(job => job.series === only) : jobs;
}

export function workerMode(job, policy) {
  if (job.arm === 'P') return job.count === 32 ? 'force-four' : 'main';
  return policy?.workers && ['I','R','M'].includes(job.arm) ? 'policy' : 'main';
}

function sweepCommand(job, env) {
  switch (job.kind) {
    case 'capacity':
    case 'sustained': {
      const seconds = job.kind === 'sustained' ? 300 : 15;
      env.LAYOUT = 'acid';
      env.FLOW_STEADY_MS = String(seconds * 1000);
      return ['sweep/sweep.mjs', String(job.count), '1', String(seconds), 'lock'];
    }
    case 'input':
      Object.assign(env, {
        MODE:'control', TARGET:job.target === 'browser' ? 'web' : 'desktop',
        TRIAL_START:String(job.trial), WARMUP_MS:'14000', HORIZON:job.horizon, PROBES:'12', TRIALS:'1',
      });
      return ['sweep/sink.mjs'];
    default:
      Object.assign(env, { MODE:'adaptive', CAPTURE_FLOW:'1', WORKLOAD_MODULES:'64' });
      if (job.kind === 'workload') {
        Object.assign(env, { WORKLOAD_START:'settled', DURATION_SEC:'300', WORKLOAD_CPU_AFTER:'15' });
      } else {
        assert.equal(job.kind, 'startup');
        Object.assign(env, { WORKLOAD_START:'immediate', DURATION_SEC:'24' });
      }
      return ['sweep/workload.mjs'];
  }
}

// Never inherit routing, fault injection, hardware, Chromium or Electron
// overrides from a developer's shell. Each sweep starts its own test profile.
const inherited = [
  'PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'USER', 'LANG', 'LC_ALL', 'TZ', 'SHELL',
  'PLAYWRIGHT_BROWSERS_PATH', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'SystemRoot',
  'CARGO_HOME', 'RUSTUP_HOME', 'FLOW_TOKENIZER_ROOT',
];

export function command(job, { config, builds, policy, dir, deadline, ambient = process.env }) {
  const env = Object.fromEntries(inherited.filter(k => ambient[k]).map(k => [k, ambient[k]]));
  Object.assign(env, {
    FLOW_DEADLINE_UNIX_MS:String(deadline), TEST_RUN_DIR:dir, FLOW_CONFIG:config,
    WUBL_TEST_CLOCK:'1', WUBL_TEST_HIDDEN:'1', WUBL_BENCH_HARDWARE:'0',
    CHANNEL:'chromium', FLOW_MATRIX:'1', OUT:join(dir, 'raw.jsonl'),
    FLOW_WORKER_MODE:workerMode(job,policy), FLOW_RELAY:job.arm === 'R' ? '1' : '0',
  });
  let args;
  if (job.kind === 'diagnostics') {
    args = ['flow-diagnostics/run.mjs', config, join(dir, 'diagnostics')];
  } else if (job.kind === 'acid') {
    env.FLOW_ACID_PLAN = join(dir, 'acid-plan.json');
    for (const id of ['A','D','I']) {
      env['DIST_' + id] = builds[id].dist;
      env['ROOT_' + id] = builds[id].root;
    }
    args = ['acid-flow/run.mjs'];
  } else {
    const build = builds[artifactArm(job.arm)];
    Object.assign(env, { DIST:build.dist, ARM:job.arm, TRIAL:String(job.trial), TARGET:job.target });
    if (job.target === 'desktop') {
      env.WUBL_BENCH_DIR = build.desktop;
      env.FLOW_NATIVE_OBSERVER = join(dir, 'native');
    }
    args = sweepCommand(job, env);
  }
  args[0] = 'tests/bench/' + args[0];
  return { args, env };
}
