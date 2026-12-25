import assert from 'node:assert/strict';
import { checkPlacements } from '../standalone/chains.mjs';
import { config, counts, guests, pairs, schedule } from './fixture.mjs';
import { timings } from './workbench.mjs';

const audioMs = 1000 * config.blocks * config.block / config.sampleRate;

function median(xs) {
  const values = xs.toSorted((a, b) => a - b);
  return (values[(xs.length - 1) >> 1] + values[xs.length >> 1]) / 2;
}

export function cleanLive(row) {
  const r = row.routing;
  return row.masked === false && row.liveXruns === 0 && row.healthEvents === 0 &&
    r.lostBlocks === 0 && r.skippedBlocks === 0 && r.sinkErrors === 0 && r.sinkWorkerFailures === 0 &&
    row.leadFrames > 0 && row.leadFrames <= 2432;
}

function verifyTrial(row, expected, metadata) {
  for (const [key, value] of Object.entries(expected)) assert.equal(row[key], value, 'Invalid order or arm in ' + key);
  assert.equal(row.status, 'ok', 'Missing Acid trial');
  assert.equal(row.buildHash, metadata.buildHash);
  assert.equal(row.outputRate, config.sampleRate);
  assert.equal(row.outputChannels, 2);
  checkPlacements(row.placements, { arm: row.arm, count: row.count, fixture: 'acid' });
  assert.equal(row.placements[0].pin.hash, metadata.artifacts[row.kind].sha256, 'Acid artifact changed');
  for (const key of ['pcmSha256', 'layoutHash', 'semanticLayoutHash']) assert.match(row[key], /^[0-9a-f]{64}$/);
  for (const key of ['readyMs', 'roundMs', 'liveMs', 'exportMs']) {
    assert(Number.isFinite(row[key]) && row[key] > 0, 'Invalid timing in ' + key);
  }
  verifyRounds(row);
  assert(row.liveFrames >= config.sampleRate * config.liveSeconds);
  assert(Number.isSafeInteger(row.liveXruns) && row.liveXruns >= 0);
  assert(row.exportPeak > 0.001 && row.exportPeak < 1);
  assert.equal(row.peaks.length, row.count);
  assert.equal(row.blocks.length, row.count);
  assert.equal(row.minBlocks, Math.min(...row.blocks));
  assert(row.minBlocks > 0 && row.peaks.every(p => Number.isFinite(p) && p > 0.001));
}

function verifyRounds(row) {
  const measured = timings(row);
  // Raw durations are published to one nanosecond. Recheck all derived measurements within
  // that resolution, including rounds that could have fallen either side of the deadline.
  for (const key of ['roundMs', 'p50', 'p95', 'p99', 'max']) {
    assert(Math.abs(measured[key] - row[key]) <= 1e-6, 'Inconsistent Workbench ' + key);
  }
  const deadline = 1000 * config.block / config.sampleRate;
  const misses = delta => row.rounds.filter(ms => ms > deadline + delta).length;
  assert(Number.isSafeInteger(row.overBudget) && row.overBudget >= misses(1e-6) && row.overBudget <= misses(-1e-6));
}

function aggregate(group) {
  const { count, arm, kind, layoutHash } = group[0];
  assert.equal(new Set(group.map(row => row.layoutHash)).size, 1, 'Acid graph changed between repeats');
  const times = {};
  for (const key of ['readyMs', 'roundMs', 'p50', 'p95', 'p99', 'exportMs']) {
    times[key] = median(group.map(row => row[key]));
  }
  const sum = key => group.reduce((n, row) => n + row[key], 0);
  return { arm, kind, count, layoutHash, ...times, max: Math.max(...group.map(row => row.max)),
    realtimeX: median(group.map(row => audioMs / row.exportMs)),
    overBudget: sum('overBudget'), xruns: sum('liveXruns'), cleanLiveTrials: group.filter(cleanLive).length };
}

// Retain the within-pair distribution. A ratio above one means the Wasm trial finished sooner.
function ratios(group) {
  const { count, pcmSha256, semanticLayoutHash } = group[0];
  assert.equal(new Set(group.map(row => row.pcmSha256)).size, 1, 'Export differed at count ' + count);
  assert.equal(new Set(group.map(row => row.semanticLayoutHash)).size, 1, 'Scene changed at count ' + count);
  function compare(key) {
    const xs = Array.from({ length: pairs }, (_, pair) => {
      const byArm = arm => group.find(row => row.pair === pair && row.arm === arm)[key];
      return byArm('D') / byArm('E');
    });
    return { min: Math.min(...xs), median: median(xs), max: Math.max(...xs), aboveOne: xs.filter(x => x > 1).length };
  }
  return { count, pcmSha256, semanticLayoutHash, ready: compare('readyMs'), round: compare('roundMs'),
    export: compare('exportMs') };
}

export function summarize(rows, metadata) {
  const plan = schedule();
  assert.equal(rows.length, plan.length, 'Incomplete Acid comparison');
  rows.forEach((row, i) => verifyTrial(row, plan[i], metadata));
  const results = counts.flatMap(count => guests.map(({ arm }) =>
    aggregate(rows.filter(row => row.count === count && row.arm === arm))));
  const webTimeOverWasmTime = counts.map(count => ratios(rows.filter(row => row.count === count)));
  return { complete: true, trials: rows.length, cleanLive: rows.every(cleanLive), results, webTimeOverWasmTime };
}
