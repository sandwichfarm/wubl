// Fresh processes, one at a time. Never discard an interrupted or failed arm.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { verifyArtifacts } from '../sweep/artifacts.mjs';

const [root, builds, results, desktop] = process.argv.slice(2).map(p => resolve(p));
if (!results) throw Error('Usage: node compare.mjs <built reference root> <build output> <new results> [reference bundle]');
const proof = JSON.parse(readFileSync(join(builds, 'artifacts.json'), 'utf8'));
const trials = Number(process.env.TRIALS ?? 3);
const secs = Number(process.env.SECS ?? 10);
const duration = Number(process.env.DURATION_SEC ?? 12);
const counts = (process.env.COUNTS ?? '16,64').split(',').map(Number);
const targets = process.env.TARGETS?.split(',') ?? (desktop ? ['browser', 'desktop'] : ['browser']);
assert.ok([trials, secs, duration].every(n => Number.isInteger(n) && n > 0));
assert.ok(targets.every(t => t === 'browser' || (t === 'desktop' && desktop)));
assert.ok(counts.every(n => Number.isInteger(n) && n >= 16 && n <= 128));
assert.ok(proof.kehto?.startsWith('git+https://github.com/kehto/rust?rev='));
mkdirSync(results);

function location(arm) {
  const dist = arm === 'web' ? join(root, 'apps/studio/dist') : join(builds, arm, 'studio');
  const bundle = arm === 'web' ? desktop : desktop && join(builds, arm, 'bundle');
  verifyArtifacts(arm === 'web' ? proof.source : proof[arm], dist, bundle);
  return { dist, bundle };
}

function options({ arm, target, trial }, output) {
  const { dist, bundle } = location(arm);
  const env = {
    ...process.env, ARM: arm, TRIAL: String(trial), TARGET: target, DIST: dist, OUT: output,
    WUBL_TEST_CLOCK: '1', WUBL_BENCH_HARDWARE: '0', WUBL_TEST_HIDDEN: '1',
    THROTTLE: '1', LAYOUT: 'dense', WORKLOAD_MODULES: '16', WORKLOAD_START: 'settled',
    MODE: 'lock', DURATION_SEC: String(duration), CAPTURE_FLOW: '1',
  };
  for (const key of ['CHANNEL', 'QUERY', 'WUBL_SINK_WORKER', 'WUBL_RUNTIME_WORKER', 'WEB_TIMING', 'PROFILE',
    'WUBL_BENCH_DIR', 'WUBL_BENCH_EXECUTABLE', 'STARTUP', 'WORKLOAD_CPU_AFTER', 'CAPTURE_STEPS']) delete env[key];
  if (target === 'desktop') env.WUBL_BENCH_DIR = bundle;
  else env.CHANNEL = 'chromium';
  return env;
}

function run(row, command) {
  const output = join(results, row.kind + '.jsonl');
  const previous = existsSync(output) ? statSync(output).size : 0;
  const log = openSync(join(results, 'driver.log'), 'a');
  const start = Date.now();
  const child = spawnSync(process.execPath, command, {
    cwd: root, env: options(row, output), stdio: ['ignore', log, log], timeout: (Math.max(duration, secs) + 115) * 1000,
  });
  closeSync(log);
  const status = { ...row, start: new Date(start).toISOString(), ms: Date.now() - start, code: child.status };
  if (!existsSync(output) || statSync(output).size === previous) {
    const error = String(child.error ?? child.signal ?? 'No row produced');
    appendFileSync(output, JSON.stringify({ ...status, error, failed: true }) + '\n');
    process.exitCode = 1;
  }
  appendFileSync(join(results, 'runs.jsonl'), JSON.stringify(status) + '\n');
  if (child.error || child.status !== 0) process.exitCode = 1;
}

function arms(target, index) {
  const pair = index % 2 ? ['wasm', 'web'] : ['web', 'wasm'];
  if (target === 'browser') return pair;
  // Reverse the order of the two in-page routers. Rotate the process arm
  // through all three positions across consecutive trials.
  pair.splice(index % 3, 0, 'native');
  return pair;
}

const probe = name => join(root, 'tests/bench/sweep', name + '.mjs');
const phases = [
  { kind: 'session', command: [join(import.meta.dirname, 'session.mjs'), root] },
  ...counts.map(N => ({ kind: 'sweep', N, command: [probe('sweep'), String(N), '1', String(secs), 'lock'] })),
  { kind: 'workload', command: [probe('workload')] },
];
for (const [index, { kind, N, command }] of phases.entries()) {
  for (let trial = 1; trial <= trials; trial++) {
    for (const target of targets) {
      for (const arm of arms(target, trial + index - 1)) run({ kind, N, trial, target, arm }, command);
    }
  }
}
