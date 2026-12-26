import { median } from './pairs.mjs';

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

function capacityPreserved(groups, target) {
  const channel = target === 'desktop' ? 'electron-native' : 'chromium';
  const group = groups.find(g => g.scenario.channel === channel);
  const baseline = group?.points.filter(p => p.arms.A?.confirmedClean) ?? [];
  if (!baseline.length) return 'unverified';
  const outcomes = baseline.map(({arms:{I}}) => {
    if (I.confirmedClean) return 'met';
    return I.dirty || I.invalid ? 'not-met' : 'unverified';
  });
  return combine(outcomes);
}

// These numerical gates never certify isolation or the complete user goal.
// The secondary point is deliberately excluded from every primary decision.
export function criteria(comparisons, capacity) {
  return ['browser','desktop'].map(target => {
    const get = (kind, pair, count=64) => comparisons.find(c =>
      c.kind === kind && c.pair === pair && c.target === target && c.count === count);
    const point = n => fixedPoint(get('capacity','AI',n), get('capacity','RI',n));
    const primary = point(64), secondary = point(32);
    const sustainedDirection = corroboration(get('sustained','AI'));
    const capacityStatus = capacityPreserved(capacity.AI.fromStart, target);
    const throughput = threshold(get('workload','AI'),'secondFramesPerSec','warmRateThresholdOnly');
    const cpu = combine([primary.appGain, primary.applicationMargin.status, capacityStatus, sustainedDirection]);
    return {
      target, primary, secondary, sustainedDirection, capacityStatus, cpu, throughput,
      practicalRoute:primary.routeStatus,
    };
  });
}
