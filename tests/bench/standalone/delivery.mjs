import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readJson } from './manifest.mjs';
import { artifactArm, workerMode } from './plan.mjs';
import { replayObservation } from './capacity-observation.mjs';

export const lockedPlayback = job => job.kind === 'capacity' || job.kind === 'sustained';

function workers(job, placement, policy, mounted) {
  const { indices, eligible, workerPins } = placement;
  assert.ok(Number.isSafeInteger(eligible) && eligible >= 0 && eligible <= job.count, 'Invalid eligible count');
  const mode = workerMode(job, policy);
  const minimum = { main:Infinity, policy:32, 'force-four':16 }[mode];
  if (lockedPlayback(job) && mode !== 'main') {
    assert.equal(eligible, job.count / (job.arm === 'M' ? 4 : 2), 'Incomplete placement census');
  }
  const expected = eligible >= minimum ? [0,1,2,3].map(k => Math.floor(k * eligible / 4)) : [];
  assert.deepEqual(indices, expected, 'Unexpected worker indices');
  assert.equal(placement.workers, expected.length, 'Unexpected worker count');
  assert.equal(placement.expectedWorkers, expected.length, 'Placement differs from preregistration');
  assert.deepEqual(workerPins.map(pin => pin.index), expected, 'Missing worker fingerprints');
  assert.equal(new Set(workerPins.map(pin => pin.id)).size, expected.length);
  for (const { id, hash, script } of workerPins) {
    assert.ok(policy.pins.includes(script), 'Unapproved worker bytes');
    const device = mounted.find(item => item.id === id);
    assert.ok(device?.pin?.projection === 'iframe' && device.pin.hash === hash, 'Worker and project pin differ');
  }
}

function routes(job, placement) {
  const { sent, returned, channels, bytes, pending, faults, endpoints } = placement.relays;
  const relay = job.arm === 'R';
  assert.equal(placement.relay, relay, 'Wrong relay flag');
  if (job.arm === 'I' || relay) {
    assert.equal(endpoints.remote, 0, 'Unmatched remote routing');
    assert.ok(Number.isSafeInteger(endpoints.local) && endpoints.local >= job.count, 'Missing local host ports');
  }
  if (!relay) {
    assert.deepEqual([sent, returned, channels ?? 0, bytes ?? 0, pending, faults], [0,0,0,0,0,0], 'Unexpected relay traffic');
    return;
  }
  assert.equal(channels, job.count, 'Each processor must cross the relay');
  assert.ok(Number.isSafeInteger(sent) && sent > 0 && sent === returned, 'Missing relay replies');
  assert.ok(Number.isSafeInteger(bytes) && bytes > 0, 'No relayed work');
  assert.equal(pending, 0, 'Relay still active after drain');
  assert.equal(faults, 0, 'Relay failed');
}

function freshChain({ records, readyMs, elapsedMs }, count) {
  assert.equal(records.length,count,'Incomplete chain startup census');
  assert.ok(Number.isFinite(readyMs) && Number.isFinite(elapsedMs) && readyMs >= 0 && readyMs <= elapsedMs,
    'Missing observed readiness');
  for (const {reused,attempts,status,mounted,streaming} of records) {
    assert.ok(reused === false && attempts === 1 && status === 'streaming','Chain reused or replaced a processor');
    assert.ok(Number.isFinite(mounted) && Number.isFinite(streaming) &&
      mounted >= 0 && mounted <= streaming && streaming <= readyMs,'Invalid processor readiness');
  }
}

export function checkDelivery(dir, job, row, { policy, builds }) {
  const graph = readJson(join(dir, 'graph.json'));
  const fixture = lockedPlayback(job) ? 'chains' : job.kind === 'input' ? 'input' : 'workload';
  const expected = { arm:job.arm, count:job.count, fixture, native:job.target === 'desktop',
    workerMode:workerMode(job, policy), relay:job.arm === 'R' };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(graph.config[key], value, 'Wrong graph treatment ' + key);
  }
  if (expected.native) {
    const signature = builds[artifactArm(job.arm)].stage.receipt.helper.signature;
    assert.equal(graph.receipt.signature, signature, 'Native helper did not issue this receipt');
  }
  const identity = list => list.map(({id,kind}) => [id,kind]).sort();
  assert.deepEqual(identity(graph.graph.roster), identity(row.placements), 'Observer saw different devices');
  if (lockedPlayback(job)) {
    assert.equal(graph.version, 2, 'The chain requires an independent score reference');
    freshChain(graph.admission,job.count);
    const roster = graph.graph.roster.map(({id,lane}) => [id,lane]);
    assert.deepEqual(roster, row.placements.map(({id},i) => [id, Math.floor(i / 2)]), 'Wrong lane binding');
  }
  if (lockedPlayback(job)) assert.equal(graph.config.seconds, row.secs, 'Graph window changed');
  const replay = replayObservation(graph);
  assert.deepEqual(row.observation, JSON.parse(JSON.stringify(replay)), 'Graph observation differs from raw evidence');
  const { placement } = replay;
  assert.equal(placement.qualified, true, 'Placement did not qualify');
  workers(job, placement, policy, row.placements);
  routes(job, placement);
  if (!lockedPlayback(job)) return;
  const { pcm } = replay;
  assert.match(pcm.reference, /^[a-f0-9]{64}$/, 'Missing independent PCM reference');
  assert.match(pcm.sha256, /^[a-f0-9]{64}$/, 'Missing pre-roll aligned PCM');
  assert.equal(pcm.frames, 96000, 'Missing initial two seconds');
}

const modules = ['planned', 'admitted', 'posted', 'arrived', 'accepted', 'committed'];
const lanes = ['submitted', 'enqueued', 'consumed'];
const failures = [
  'rejected','silent','skipped','timeout','cancelled','stale','late','degraded','missing','duplicate',
];

function spanIssues(observation, units, names, expectedFrames) {
  const { stages, stageFrames } = observation;
  const count = stages?.[names[0]];
  if (!Number.isSafeInteger(count) || count < Math.ceil(expectedFrames / 512) * units) {
    return ['Insufficient ' + names[0] + ' blocks'];
  }
  return names.filter(name => stages[name] !== count || stageFrames?.[name] !== expectedFrames * units);
}

// Block counts include both boundary straddlers. Only the overlap of each
// accepted span with the steady window contributes to the audio denominator.
export function deliveryIssues(job, observation) {
  const frames = (job.kind === 'sustained' ? 300 : 15) * 48000;
  const issues = failures.filter(key => observation.failures?.[key] !== 0);
  if (observation.coverageComplete !== true) issues.push('Incomplete coverage');
  if (observation.consumedFrames !== frames) issues.push('Missing consumption');
  const pcm = observation.pcm;
  if (!pcm?.matched || pcm.independentChecks?.reference !== true || pcm.reference !== pcm.sha256) {
    issues.push('Unverified score');
  }
  return issues.concat(spanIssues(observation, job.count, modules, frames),
    spanIssues(observation, job.count / 2, lanes, frames));
}
