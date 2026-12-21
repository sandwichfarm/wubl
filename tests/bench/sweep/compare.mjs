// Run both artifacts through the same probe. Keep only one browser or packaged app active.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { RING_TRACKS } from '../../../packages/engine/src/mix.ts';
import { requestedScope } from './throttle-targets.mjs';
import { readInputs, rowsAtPoint } from './read-results.mjs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [baseline, feature, out = 'test-results/sweep/compare.jsonl'] = process.argv.slice(2);
if (!baseline || !feature) throw new Error('Usage: node tests/bench/sweep/compare.mjs BASELINE_DIST FEATURE_DIST [OUT]');
for (const d of [baseline, feature]) if (!existsSync(resolve(d, 'index.html'))) throw new Error(`Missing build: ${d}`);
const env = process.env;
const throttleScope = requestedScope(env);
const trials = Number(env.TRIALS ?? 1);
const start = Number(env.TRIAL_START ?? 1);
const secs = Number(env.SECS ?? 15);
const counts = (env.COUNTS ?? '16,32,48,64,80,96,112,128').split(',').map(Number);
const modes = (env.MODES ?? 'lock,adaptive').split(',');
const throttle = (env.THROTTLES ?? env.THROTTLE ?? '1').split(',').map(Number);
const targets = (env.TARGETS ?? (env.TARGET === 'desktop' ? 'desktop' : env.CHANNEL ?? 'shell')).split(',');
if (![trials, start].every(n => Number.isInteger(n) && n >= 1) || !Number.isFinite(secs) || secs <= 0 ||
    !counts.every(n => Number.isInteger(n) && n >= 16 && n <= 128) || !modes.every(m => ['lock','adaptive'].includes(m)) ||
    !throttle.every(n => Number.isFinite(n) && n >= 1)) throw new Error('Invalid comparison arguments');
if (targets.includes('desktop') && env.WUBL_BENCH_EXECUTABLE) throw new Error('Desktop comparison cannot use WUBL_BENCH_EXECUTABLE');
if (targets.includes('desktop') && (!env.BASELINE_PACKAGE || !env.FEATURE_PACKAGE)) {
  throw new Error('The desktop target requires BASELINE_PACKAGE and FEATURE_PACKAGE');
}
const paths = [baseline, feature];
const arms = [env.BASELINE_LABEL ?? 'baseline', env.FEATURE_LABEL ?? 'feature'];
if (arms[0] === arms[1]) throw new Error('Arms need distinct labels');
let failed = false;
function runPoint({target,rate,n,trial,index}) {
  const arm = arms[index];
  const flags = { ...env, ARM:arm, TRIAL:String(trial), DIST:resolve(paths[index]), OUT:resolve(out) };
  delete flags.CHANNEL;
  delete flags.TARGET;
  delete flags.WUBL_BENCH_DIR;
  if (target === 'desktop') {
    flags.TARGET = 'desktop';
    flags.WUBL_BENCH_DIR = resolve(index ? env.FEATURE_PACKAGE : env.BASELINE_PACKAGE);
  } else if (target !== 'shell') flags.CHANNEL = target;
  for (const key of ['QUERY','WUBL_SINK_WORKER','WUBL_RUNTIME_WORKER']) {
    const name = (index ? 'FEATURE_' : 'BASELINE_') + key;
    if (name in env) flags[key] = env[name];
  }
  console.log(new Date().toISOString(),target,arm,'trial',trial,'modules',n,'slowdown',rate,throttleScope);
  const child = spawnSync(process.execPath, [resolve(here, 'sweep.mjs'), String(n), String(rate), String(secs), modes.join(',')], {
    stdio: 'inherit', env: flags, timeout: (secs + 115) * 1000 * modes.length,
  });
  if (child.error || child.status !== 0) { console.error(arm,'trial',trial,'failed',child.error ?? child.status); return false; }
  return true;
}
const points = targets.flatMap(target => throttle.flatMap(rate => counts.map((n,i) => ({target,rate,n,i}))));
for (let trial = start; trial < start + trials; trial++) {
  for (const {target,rate,n,i} of points) {
    // Pair each count, reversing arm order across trials and adjacent points.
    for (const index of ((trial + i) % 2 ? [0,1] : [1,0])) {
      if (!runPoint({target,rate,n,trial,index})) failed = true;
    }
  }
}
// A requested point can be absent if a browser did not exit cleanly. Never silently accept a partial file.
const rows = readInputs([out]);
function matchedPoint({target,rate,mode,n,trial}) {
  const channel = target === 'desktop' ? 'electron-native' : target === 'shell' ? 'headless-shell' : target;
  const pair = rowsAtPoint(rows, arms, { channel, N:n, throttle:rate, throttleScope, mode, trial, secs,
    layout:env.LAYOUT ?? 'dense', trackLimit:Number(env.TRACK_LIMIT ?? RING_TRACKS) });
  if (pair.length !== 2 || new Set(pair.map(r => r.arm)).size !== 2 ||
      (!pair.some(r => r.failed) && (!pair[0].driver || pair[0].driver !== pair[1].driver || !pair[0].layoutHash || pair[0].layoutHash !== pair[1].layoutHash))) {
    console.error('Missing, duplicate or unmatched pair', {channel,rate,n,mode,trial});
    return false;
  }
  return true;
}
for (const {target,rate,n} of points) for (const mode of modes) {
  for (let trial = start; trial < start + trials; trial++) {
    if (!matchedPoint({target,rate,mode,n,trial})) failed = true;
  }
}
if (failed) process.exitCode = 1;
