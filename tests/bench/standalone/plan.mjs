import assert from 'node:assert/strict';
import { join } from 'node:path';

export const revisions = {
  A: '7023da45137667b2fc06129a4b33eb51a95f6f21',
  B: 'a156c42bf0063e6f0444003263940ca2ffe05460',
  C: 'fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2',
};
export const budgets = { capacity:95, workload:105, acid:20, starts:30, diagnostics:35, reserve:15 };
export const series = Object.keys(budgets).filter(name => name !== 'reserve');
export const totalMinutes = Object.values(budgets).reduce((a,b) => a+b);
export const settings = { sampleRate:48000, channels:2, format:'Float32', frames:512, throttle:1 };
export const counts = [16, 32, 64, 96];
const targets = ['browser', 'desktop'];
const capacityOrders = ['ABCDEF', 'FEDCBA', 'DEFABC', 'CBAFED'];
const triads = ['ACD', 'DCA', 'CAD'];

export function artifactArm(arm) {
  assert.match(arm, /^[A-F]$/);
  return arm === 'E' || arm === 'F' ? 'D' : arm;
}

function capacity() {
  const jobs = [];
  for (const [round, order] of capacityOrders.entries()) {
    for (const count of [...counts.slice(round), ...counts.slice(0, round)]) {
      for (const target of targets) {
        for (const arm of order) jobs.push({
          id:['capacity', target, count, round+1, arm].join('-'),
          series:'capacity', kind:'capacity', count, arm, target, trial:round+1,
        });
      }
    }
  }
  return jobs;
}

function triad(kind) {
  return triads.flatMap((order, round) => targets.flatMap(target => {
    const arms = target === 'desktop' ? [...order].reverse() : [...order];
    return arms.map(arm => ({
      id:[kind, target, round+1, arm].join('-'),
      series:kind === 'workload' ? 'workload' : 'starts',
      kind, count:kind === 'input' ? 2 : 64, arm, target, trial:round+1,
    }));
  }));
}

export function schedule(only) {
  if (only) assert.ok(series.includes(only), 'Unrecognized series');
  const jobs = [
    ...capacity(), ...triad('workload'),
    { id:'acid', series:'acid', kind:'acid', trials:60 },
    ...triad('startup'), ...triad('input'),
    { id:'diagnostics', series:'diagnostics', kind:'diagnostics' },
  ];
  return jobs.filter(job => !only || job.series === only);
}

function sweepCommand(job, env) {
  switch (job.kind) {
    case 'capacity':
      env.LAYOUT = 'acid';
      return ['sweep/sweep.mjs', String(job.count), '1', '15', 'lock'];
    case 'input':
      Object.assign(env, {
        MODE:'control', TARGET:job.target === 'browser' ? 'web' : 'desktop',
        TRIAL_START:String(job.trial), WARMUP_MS:'14000', HORIZON:'lock', PROBES:'12', TRIALS:'1',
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

export function command(job, { config, builds, dir, deadline, ambient = process.env }) {
  const env = Object.fromEntries(inherited.filter(k => ambient[k]).map(k => [k, ambient[k]]));
  Object.assign(env, {
    FLOW_DEADLINE_UNIX_MS:String(deadline), TEST_RUN_DIR:dir,
    WUBL_TEST_CLOCK:'1', WUBL_TEST_HIDDEN:'1', WUBL_BENCH_HARDWARE:'0',
    CHANNEL:'chromium', FLOW_MATRIX:'1', OUT:join(dir, 'raw.jsonl'),
  });
  let args;
  if (job.kind === 'diagnostics') {
    args = ['flow-diagnostics/run.mjs', config, join(dir, 'diagnostics')];
  } else if (job.kind === 'acid') {
    env.DIST = builds.D.dist;
    args = ['acid-flow/run.mjs'];
  } else {
    const build = builds[artifactArm(job.arm)];
    Object.assign(env, { DIST:build.dist, ARM:job.arm, TRIAL:String(job.trial), TARGET:job.target });
    if (job.target === 'desktop') env.WUBL_BENCH_DIR = build.desktop;
    args = sweepCommand(job, env);
  }
  args[0] = 'tests/bench/' + args[0];
  return { args, env };
}
