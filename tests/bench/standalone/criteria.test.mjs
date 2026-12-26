import test from 'node:test';
import assert from 'node:assert/strict';
import { criteria, deadlineMargin } from './criteria.mjs';
import { pairedDeltas } from './pairs.mjs';
import { schedule } from './plan.mjs';

// The synthetic corpus contains no product measurements. It exercises each
// acceptance rule with deliberately contradictory trial directions.
function corpus() {
  const capacity = { AI:{fromStart:[] } };
  for (const channel of ['chromium','electron-native']) {
    const arms = { A:{confirmedClean:true}, I:{confirmedClean:true} };
    capacity.AI.fromStart.push({scenario:{channel},points:[{arms}]});
  }
  const rows = schedule().filter(job => job.arm).map(job => {
    const faster = job.arm === 'I';
    return {
      ...job, status:'recorded', steady:'clean', fromStart:'clean', checksPassed:true,
      coverageComplete:true, within40:true, placement:{workers:0, eligible:16, indices:[],workerPins:[]},
      startupPcm:'aligned', exportPcm:'scene', wav:'drained', inputPcm:'note',
      precision:{clockStepMs:.125,cursorStepFrames:128,skewBoundMs:2},
      values:{
        cpuPerAudioSec:faster ? 920 : 1000, mainPerAudioSec:faster ? 180 : 200,
        dispatchP99Ms:faster ? 2 : 1.875, dispatchMaxMs:4,
        headroomP01Frames:faster ? 512 : 640, headroomMinFrames:128,
        secondFramesPerSec:faster ? 110 : 100,
      },
    };
  });
  const result = () => criteria(pairedDeltas(rows),capacity);
  const primary = rows.filter(r => r.kind === 'capacity' && r.arm === 'I' && r.target === 'browser' && r.count === 64);
  return { rows, primary, result, capacity };
}

test('no secondary, projection or throughput success can replace unverified primary CPU', () => {
  const { primary, result } = corpus();
  const qualified = result()[0];
  assert.equal(qualified.primary.applicationMargin.status,'met');
  assert.equal(qualified.cpu,'met');
  assert.equal(qualified.throughput,'met');
  assert.equal(qualified.practicalRoute,'met');
  primary[2].values.cpuPerAudioSec = null;
  const [unresolved, otherHost] = result();
  assert.equal(unresolved.cpu,'unverified');
  assert.equal(unresolved.practicalRoute,'unverified');
  assert.equal(unresolved.secondary.appGain,'met');
  assert.equal(otherHost.cpu,'met');
});

test('one coarser clock tick is unresolved but two adverse tails or any negative headroom block claims', () => {
  const { primary, result } = corpus();
  primary[0].values.dispatchP99Ms += .1;
  primary[1].values.dispatchP99Ms += .1;
  const adverse = result()[0];
  assert.equal(adverse.primary.applicationMargin.dispatch.adverse,2);
  assert.equal(adverse.cpu,'not-met');
  primary[1].values.dispatchP99Ms = 1;
  primary[0].values.headroomMinFrames = -1;
  assert.equal(result()[0].primary.routeMargin.observed,'not-met');
  primary[0].values.headroomMinFrames = 0;
  primary[0].precision.skewBoundMs = null;
  assert.equal(result()[0].cpu,'unverified');
  primary[0].precision.skewBoundMs = 0;
  primary[0].precision.cursorStepFrames = 512;
  assert.equal(result()[0].primary.routeMargin.headroom.status,'unverified');
});

test('paired median, three favorable pairs, matching PCM and direction in sustained runs are separate gates', () => {
  const { primary, result, rows } = corpus();
  primary[0].values.cpuPerAudioSec = 1200;
  assert.equal(result()[0].cpu,'met');
  primary[1].values.cpuPerAudioSec = 1100;
  assert.equal(result()[0].cpu,'not-met');
  for (const row of primary) row.values.cpuPerAudioSec=940;
  primary[3].startupPcm = 'different';
  assert.equal(result()[0].cpu,'not-met');
  primary[3].startupPcm = 'aligned';
  for (const row of rows.filter(r => r.kind === 'sustained' && r.arm === 'I')) row.values.cpuPerAudioSec=1040;
  assert.equal(result()[0].sustainedDirection,'not-met');
  const edit = rows.find(r => r.kind === 'workload' && r.arm === 'I' && r.target === 'browser');
  edit.checksPassed=false;
  assert.equal(result()[0].throughput,'not-met');
});

test('the route gate rejects a total CPU trade even when three of four pairs improve and the main thread wins', () => {
  const { primary, rows, result } = corpus();
  const route = rows.filter(r => r.arm === 'R' && r.count === 64 && r.target === 'browser');
  for (const [i, row] of route.entries()) {
    row.values.cpuPerAudioSec = [100,110,120,125][i];
    primary[i].values.cpuPerAudioSec = [145,109,119,124][i];
  }
  const outcome = result()[0];
  assert.equal(outcome.primary.mainGain,'met');
  assert.equal(outcome.primary.totalPreserved,'not-met');
  assert.equal(outcome.practicalRoute,'not-met');
});

test('capacity regression, failed startup, absent baseline and censored tails never qualify', () => {
  const { capacity, rows, result } = corpus();
  const arms = capacity.AI.fromStart[0].points[0].arms;
  arms.I = {confirmedClean:false, dirty:1};
  assert.equal(result()[0].capacityStatus,'not-met');
  arms.I.dirty = 0;
  assert.equal(result()[0].capacityStatus,'unverified');
  arms.A.confirmedClean = false;
  assert.equal(result()[0].capacityStatus,'unverified');
  const cell = pairedDeltas(rows).find(c => c.kind === 'capacity' && c.pair === 'AI');
  cell.observations[0].beforePrecision.clockStepMs = 0;
  assert.equal(deadlineMargin(cell).dispatch.status,'unverified');
  cell.cleanPlayback=false;
  assert.equal(deadlineMargin(cell).observed,'unverified');
});
