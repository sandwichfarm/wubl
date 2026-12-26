import { median } from './pairs.mjs';
import { counts } from './plan.mjs';

const complete = (cell, metric) => cell?.deltas[metric]?.n === cell.scheduled;
const test = value => value ? 'met' : 'not-met';

function combine(statuses) {
  if (statuses.includes('not-met')) return 'not-met';
  return statuses.every(status => status === 'met') ? 'met' : 'unverified';
}

function resolution(precision, metric) {
  const blockMs = 512 / 48;
  const { clockStepMs, cursorStepFrames, skewBoundMs } = precision;
  if (!(Number.isFinite(skewBoundMs) && skewBoundMs >= 0 && skewBoundMs <= blockMs)) return null;
  if (metric === 'headroomP01Frames') return cursorStepFrames === 128 ? cursorStepFrames : null;
  return Number.isFinite(clockStepMs) && clockStepMs > 0 && clockStepMs <= blockMs ? clockStepMs : null;
}

function tail(cell, metric) {
  const samples = [];
  for (const { trial, beforePrecision, afterPrecision } of cell.observations) {
    const ticks = [beforePrecision,afterPrecision].map(value => resolution(value,metric));
    const gain = cell.deltas[metric]?.samples.find(sample => sample.trial === trial)?.gain;
    if (!Number.isFinite(gain) || !ticks.every(Number.isFinite)) continue;
    const step = Math.max(...ticks);
    samples.push({ trial, gain, step, ticks:gain / step, adverse:gain < -step });
  }
  const adverse = samples.filter(s => s.adverse).length;
  const medianTicks = median(samples.map(s => s.ticks));
  const status = samples.length === cell.scheduled ?
    test(medianTicks >= -1 && adverse * 2 < samples.length) : 'unverified';
  return { status, samples, adverse, medianTicks };
}

export function deadlineMargin(cell) {
  const dispatch = tail(cell, 'dispatchP99Ms');
  const headroom = tail(cell, 'headroomP01Frames');
  const late = cell.deltas.headroomMinFrames?.samples.some(s => s.before < 0 || s.after < 0);
  const known = complete(cell,'headroomMinFrames') && complete(cell,'dispatchMaxMs');
  const observed = late ? 'not-met' : known && cell.cleanPlayback ? 'met' : 'unverified';
  return { status:combine([observed, dispatch.status, headroom.status]), dispatch, headroom, observed };
}

function threshold(cell, metric, flag) {
  if (!complete(cell,metric) || cell.deltas[metric].samples.some(sample => !Number.isFinite(sample.gainPct))) {
    return 'unverified';
  }
  return test(cell[flag]);
}

function corroboration(cell) {
  if (!complete(cell,'cpuPerAudioSec')) return 'unverified';
  const gain = cell.deltas.cpuPerAudioSec.medianImprovementPct;
  const cleanDirection = cell.cleanPlayback && cell.pcmMatches === 4 && gain > 0;
  return combine([test(cleanDirection), deadlineMargin(cell).status]);
}

function fixedPoint(app, route) {
  const total = 'cpuPerAudioSec';
  const appGain = threshold(app, total, 'cpuThresholdOnly');
  const mainGain = threshold(route, 'mainPerAudioSec', 'mainThresholdOnly');
  const usage = route.deltas[total];
  const totalPreserved = complete(route,total) ? test(usage.after <= usage.before) : 'unverified';
  const applicationMargin = deadlineMargin(app), routeMargin = deadlineMargin(route);
  return {
    appGain, applicationMargin, mainGain, totalPreserved, routeMargin,
    routeStatus:combine([mainGain, totalPreserved, routeMargin.status]),
  };
}

function slot(row) {
  if (!row || row.status === 'unstarted') return 'missing';
  if (row.fromStart === 'dirty' || confirmedLoss(row.failure)) return 'dirty';
  if (row.status === 'failed') return 'failed';
  if (row.status !== 'recorded' || row.matchingIssues?.length) return 'unknown';
  if (row.steady !== 'clean' || row.fromStart !== 'clean' || !row.coverageComplete) return 'unknown';
  return row.within40 === true ? 'clean' : 'unknown';
}

function confirmedLoss(failure) {
  if (!failure?.graphVerified) return false;
  return failure.xruns > 0 || failure.startupXruns > 0 || failure.silentTracks?.length > 0 ||
    failure.invalid?.includes('silent output') || Object.values(failure.failures ?? {}).some(n => n > 0);
}

// Inspect the four registered positions before matching. A missing candidate
// must never erase the corresponding clean baseline or shrink its denominator.
function census(rows, arm, point) {
  const slots = [1,2,3,4].map(trial => slot(rows.find(r => r.arm === arm && r.trial === trial)));
  const n = status => slots.filter(value => value === status).length;
  const paired = point?.arms[arm];
  return {
    slots, clean:n('clean'), dirty:n('dirty'), failed:n('failed'), missing:n('missing'), unknown:n('unknown'),
    matchedClean:paired?.matchedClean ?? 0, confirmedClean:paired?.confirmedClean === true,
  };
}

function retention(A, I) {
  if (A.dirty) return ['baseline-dirty','Observed baseline failure'];
  if (A.clean !== 4) return ['unverified','Incomplete independent baseline'];
  if (I.dirty || I.failed) return ['not-met','Candidate failure at a clean baseline point'];
  if (I.clean !== 4) return ['unverified','Incomplete candidate at a clean baseline point'];
  if (![A,I].every(arm => arm.confirmedClean && arm.matchedClean >= 3)) {
    return ['unverified','Insufficient compatible matched trials'];
  }
  return ['met','Clean baseline retained'];
}

function capacityPreserved(groups, target, rows) {
  const channel = target === 'desktop' ? 'electron-native' : 'chromium';
  const observed = groups.filter(g => g.scenario.channel === channel).flatMap(g => g.points);
  const points = counts.map(count => {
    const same = rows.filter(r => r.kind === 'capacity' && r.target === target && r.count === count);
    const matches = observed.filter(p => p.N === count);
    const point = matches.length === 1 ? matches[0] : null;
    const A = census(same,'A',point), I = census(same,'I',point);
    const [status, reason] = retention(A,I);
    return { count, A, I, status, reason };
  });
  const checks = points.filter(p => p.status !== 'baseline-dirty');
  const status = checks.length ? combine(checks.map(p => p.status)) : 'unverified';
  return { status, points };
}

// These numerical gates never certify isolation or the complete user goal.
// The secondary point is deliberately excluded from every primary decision.
export function criteria(comparisons, capacity, rows) {
  return ['browser','desktop'].map(target => {
    const get = (kind, pair, count=64) => comparisons.find(c =>
      c.kind === kind && c.pair === pair && c.target === target && c.count === count);
    const point = n => fixedPoint(get('capacity','AI',n), get('capacity','RI',n));
    const primary = point(64), secondary = point(32);
    const sustainedDirection = corroboration(get('sustained','AI'));
    const retention = capacityPreserved(capacity.AI.fromStart, target, rows);
    const capacityStatus = retention.status;
    const throughput = threshold(get('workload','AI'),'secondFramesPerSec','warmRateThresholdOnly');
    const cpu = combine([primary.appGain, primary.applicationMargin.status, capacityStatus, sustainedDirection]);
    return {
      target, primary, secondary, sustainedDirection, capacityStatus, capacityPoints:retention.points, cpu, throughput,
      practicalRoute:primary.routeStatus,
    };
  });
}
