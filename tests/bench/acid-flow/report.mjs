import assert from 'node:assert/strict';
import { checkPlacements } from '../standalone/chains.mjs';
import { acidSchedule } from '../standalone/order.mjs';
import { artifactArm } from '../standalone/plan.mjs';
import { config, counts, guests, launchOptions, pairs, reference, referencePcm, schedule } from './fixture.mjs';
import { timings, verifyParity } from './workbench.mjs';

const audioMs = 1000 * config.blocks * config.block / config.sampleRate;

function median(xs) {
  const values = xs.toSorted((a, b) => a - b);
  return (values[(xs.length - 1) >> 1] + values[xs.length >> 1]) / 2;
}

export function cleanLive(row) {
  const r = row.routing;
  return row.masked === false && row.liveXruns === 0 && row.healthEvents === 0 &&
    r.lostBlocks === 0 && r.skippedBlocks === 0 && r.sinkErrors === 0 && r.sinkWorkerFailures === 0 &&
    row.leadFrames === config.horizonMs * 48 + config.block && row.minBlocks >= config.blocks;
}

function verifyTrial(row, expected, metadata) {
  for (const [key, value] of Object.entries(expected)) assert.equal(row[key], value, 'Invalid order or arm in ' + key);
  assert.equal(row.status, 'ok', 'Missing Acid trial');
  assert.equal(row.buildHash, metadata.buildHash);
  assert.equal(row.outputRate, config.sampleRate);
  assert.equal(row.outputChannels, 2);
  checkPlacements(row.placements, { arm: row.arm, count: row.count, fixture: 'acid' });
  assert.equal(row.placements[0].artifactHash, metadata.artifacts[row.kind].sha256, 'Acid artifact changed');
  for (const key of ['pcmSha256', 'layoutHash', 'semanticLayoutHash']) assert.match(row[key], /^[0-9a-f]{64}$/);
  for (const key of ['readyMs', 'roundMs', 'liveMs', 'exportMs']) {
    assert(Number.isFinite(row[key]) && row[key] > 0, 'Invalid timing in ' + key);
  }
  verifyRounds(row);
  assert(Number.isSafeInteger(row.liveFrames) && row.liveFrames >= config.sampleRate * config.liveSeconds);
  assert(Number.isSafeInteger(row.liveXruns) && row.liveXruns >= 0);
  assert(row.exportPeak > 0.001 && row.exportPeak < 1);
  assert.equal(row.peaks.length, row.count);
  assert.equal(row.blocks.length, row.count);
  assert.equal(row.minBlocks, Math.min(...row.blocks));
  assert(row.blocks.every(n => Number.isSafeInteger(n) && n > 0));
  assert(row.peaks.every(p => Number.isFinite(p) && p > 0.001));
}

function verifyRounds(row) {
  const measured = timings(row);
  // The archived D/E series rounded raw durations to one nanosecond. The
  // enlarged matrix archives the original doubles for exact reconstruction.
  const tolerance = Object.hasOwn(row,'firstExportMs') ? 0 : 1e-6;
  for (const key of ['roundMs', 'p50', 'p95', 'p99', 'max']) {
    assert(Math.abs(measured[key] - row[key]) <= tolerance, 'Inconsistent Workbench ' + key);
  }
  const deadline = 1000 * config.block / config.sampleRate;
  const misses = delta => row.rounds.filter(ms => ms > deadline + delta).length;
  assert(Number.isSafeInteger(row.overBudget) && row.overBudget >= misses(tolerance) && row.overBudget <= misses(-tolerance));
}

function aggregate(group) {
  const { count, arm, kind, layoutHash } = group[0];
  assert.equal(new Set(group.map(row => row.layoutHash)).size, 1, 'Acid graph changed between repeats');
  const times = {};
  const keys = ['readyMs', 'roundMs', 'p50', 'p95', 'p99', 'exportMs'];
  if ('firstExportMs' in group[0]) keys.push('firstExportMs');
  for (const key of keys) {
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

// Keep elapsed-work and throughput percentage directions separate. These
// thresholds never prove an advantage for the complete application.
function rateGain(before, after, key) {
  const changes = before.map((row, i) => 100 * (row[key] / after[i][key] - 1));
  const favorable = changes.filter(value => value > 0).length;
  const medianPct = median(changes);
  return { changes, favorable, medianPct, gainThresholdOnly:medianPct >= 5 && favorable >= 5 };
}

function compareMatrix(group, pair) {
  const byArm = arm => group.filter(row => row.arm === arm).sort((a, b) => a.pair - b.pair);
  const before = byArm(pair[0]), after = byArm(pair[1]);
  return {
    count:group[0].count, pair,
    cleanLive:before.every(cleanLive) && after.every(cleanLive),
    round:rateGain(before, after, 'roundMs'),
    firstExport:rateGain(before, after, 'firstExportMs'),
    export:rateGain(before, after, 'exportMs'),
  };
}

function matrixSummary(rows, builds) {
  const plan = acidSchedule();
  assert.equal(rows.length, plan.length, 'Incomplete Acid comparison');
  assert.deepEqual(Object.keys(builds).sort(), ['A','D','I']);
  for (const build of Object.values(builds)) {
    const {host,parity} = build;
    assert.deepEqual(build.reference, reference);
    assert.equal(build.scoreHash, reference.scoreHash);
    assert.deepEqual(build.config, config);
    assert.deepEqual(build.counts, counts);
    assert.equal(build.pairs, pairs);
    verifyParity(parity);
    assert(Number.isFinite(host.clockStepMs) && host.clockStepMs > 0, 'Invalid browser clock');
    assert.equal(host.sink, 'none');
    assert.equal(host.driver, 'AudioWorklet');
    assert.deepEqual(host.launchOptions, launchOptions);
  }
  assert.ok(typeof builds.A.host.chromium === 'string' && builds.A.host.chromium.length > 0);
  assert.equal(new Set(Object.values(builds).map(b => b.host.chromium)).size, 1, 'Unequal Chromium builds');
  rows.forEach((row, i) => {
    verifyTrial(row, plan[i], builds[artifactArm(row.arm)]);
    assert.equal(row.stage, 'complete', 'Acid session did not finish');
    assert.equal(row.version, builds.A.host.chromium, 'Browser version changed');
    assert.equal(row.processPath, ['acid', row.count, row.pair, row.arm].join('-') + '/process.json');
    assert(Number.isFinite(row.firstExportMs) && row.firstExportMs > 0, 'Invalid first export');
    assert.equal(row.exportFrames, config.block * config.blocks);
    assert.equal(row.pcmSha256, referencePcm(row.count), 'Studio mix changed at count ' + row.count);
    assert.equal(row.layoutHash === row.semanticLayoutHash, row.arm === 'A');
  });
  const results = [], comparisons = [];
  for (const count of counts) {
    const group = rows.filter(r => r.count === count);
    assert.equal(new Set(group.map(row => row.semanticLayoutHash)).size, 1, 'Acid scene mismatch');
    for (const arm of ['A','D','E','I','W']) results.push(aggregate(group.filter(r => r.arm === arm)));
    for (const pair of ['AI','AD','DI','DE','EW','IW','AW']) comparisons.push(compareMatrix(group, pair));
  }
  return { complete:true, trials:rows.length, cleanLive:rows.every(cleanLive), results, comparisons };
}

export function summarize(rows, metadata) {
  if (metadata.builds) return matrixSummary(rows, metadata.builds);
  const plan = schedule();
  assert.equal(rows.length, plan.length, 'Incomplete Acid comparison');
  rows.forEach((row, i) => verifyTrial(row, plan[i], metadata));
  const results = counts.flatMap(count => guests.map(({ arm }) =>
    aggregate(rows.filter(row => row.count === count && row.arm === arm))));
  const webTimeOverWasmTime = counts.map(count => ratios(rows.filter(row => row.count === count)));
  return { complete: true, trials: rows.length, cleanLive: rows.every(cleanLive), results, webTimeOverWasmTime };
}
