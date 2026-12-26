import { isDeepStrictEqual } from 'node:util';
import { lockedPlayback } from './delivery.mjs';

export const playbackPairs = [
  'AI','DI','CI','AD','CD','AB','BC','DE','DF','IW','IM','EW','FM','AW','AM','AE','AF','CE','CF',
];
export const sustainedPairs = ['AI','DI','AD'];

export function median(values) {
  const x = values.filter(Number.isFinite).sort((a,b) => a-b);
  if (!x.length) return null;
  return (x[Math.floor((x.length-1)/2)]+x[Math.floor(x.length/2)])/2;
}

const higher = new Set([
  'headroomP01Frames','headroomMinFrames','marginP5Ms','firstFramesPerSec','secondFramesPerSec',
]);

function difference(key, pairs) {
  const samples = [];
  for (const [a,b] of pairs) {
    const before = a.values[key], after = b.values[key];
    if (!Number.isFinite(before) || !Number.isFinite(after)) continue;
    const gain = higher.has(key) ? after-before : before-after;
    const gainPct = before > 0 ? 100*gain/before : null;
    samples.push({ trial:a.trial, before, after, change:after-before, gain, gainPct });
  }
  const gain = median(samples.map(v => v.gain));
  return {
    n:samples.length, samples,
    before:median(samples.map(v => v.before)), after:median(samples.map(v => v.after)),
    medianImprovement:gain, medianImprovementPct:median(samples.map(v => v.gainPct)),
    faster:samples.filter(x => x.gain > 0).length, slower:samples.filter(x => x.gain < 0).length,
    regression:gain !== null && gain < 0,
  };
}

function routePlacement(p) {
  const { eligible, workers, indices, workerPins } = p;
  return { eligible, workers, indices, workerPins };
}

function runtimeMismatch(a, b) {
  if (a.version !== b.version || a.driver !== b.driver || a.runtimeSample !== b.runtimeSample) return 'Runtime differs';
  if (a.outputRate !== b.outputRate || a.outputChannels !== b.outputChannels) return 'Output differs';
  if (!isDeepStrictEqual(a.experiment, b.experiment)) return 'Experiment differs';
  if (a.accounting?.flags && b.accounting?.flags && !isDeepStrictEqual(a.accounting.flags,b.accounting.flags)) {
    return 'Runtime flags differ';
  }
  return null;
}

function mismatch(a, b) {
  if (!a?.values || !b?.values) return 'Missing or invalid trial';
  if (a.matchingIssues?.length || b.matchingIssues?.length) return 'Invalid capacity evidence';
  if (a.semanticLayout !== b.semanticLayout || a.exportLayout !== b.exportLayout) return 'Layout differs';
  if ([a.arm,b.arm].some(arm => arm === 'P' || arm === 'R') &&
      (a.rawLayout !== b.rawLayout || !isDeepStrictEqual(a.artifacts,b.artifacts))) return 'Control changed artifacts';
  if (a.arm === 'R' && !isDeepStrictEqual(routePlacement(a.placement),routePlacement(b.placement))) {
    return 'Route control changed placement';
  }
  return runtimeMismatch(a,b);
}

function clean(r) {
  return r.status === 'recorded' && r.steady === 'clean' && r.fromStart === 'clean' &&
    r.coverageComplete === true && r.within40 !== false && r.checksPassed !== false;
}

function contrasts({ kind, count }) {
  if (kind === 'sustained') return sustainedPairs;
  if (kind !== 'capacity') return ['AI','CI','DI','AD','CD','AC'];
  if (count === 32 || count === 64) return [...playbackPairs, 'RI', count === 32 ? 'IP' : 'PI'];
  return playbackPairs;
}

function thresholds(comparison) {
  const { cleanPlayback, matched, scheduled, deltas, kind, pcmMatches } = comparison;
  const gain = (key, minimum) => {
    const d = deltas[key];
    return d?.n === scheduled && d.samples.every(s => Number.isFinite(s.gainPct)) &&
      d.medianImprovementPct >= 5 && d.faster >= minimum;
  };
  const full = matched === scheduled && pcmMatches === scheduled;
  return {
    cpuThresholdOnly:full && cleanPlayback && gain('cpuPerAudioSec', 3),
    mainThresholdOnly:full && cleanPlayback && gain('mainPerAudioSec', 3),
    warmRateThresholdOnly:full && kind === 'workload' && comparison.completeEdits && gain('secondFramesPerSec', 3),
  };
}

function editorBudget(kind, pairs, scheduled) {
  if (kind !== 'workload' && kind !== 'startup') return null;
  return pairs.length === scheduled && pairs.every(group => group.every(r =>
    r.status === 'recorded' && r.uiBudgetPassed === true));
}

function editQualification(kind,pairs,scheduled) {
  if (kind !== 'workload') return {completeEdits:false};
  const editFailures = [];
  for (const row of pairs.flat()) {
    if (clean(row) && row.graphCleanFromStart === true && row.checksPassed === true) continue;
    const {id,trial,arm,status,steady,fromStart,graphCleanFromStart,coverageComplete,checksPassed} = row;
    editFailures.push({id,trial,arm,status,steady,fromStart,graphCleanFromStart,coverageComplete,checksPassed});
  }
  return { completeEdits:pairs.length === scheduled && !editFailures.length, editFailures };
}

// Preserve negative and incomplete trials. Descriptive changes are published
// even when a dirty pair or unknown denominator prevents a claim.
export function compare(rows, pair) {
  const { kind, target, count, horizon } = rows[0];
  const pairs = [], excluded = [];
  const locked = lockedPlayback(rows[0]);
  const scheduled = locked ? 4 : 3;
  for (let trial = 1; trial <= scheduled; trial++) {
    const [a,b] = [...pair].map(arm => rows.find(x => x.trial === trial && x.arm === arm));
    const reason = mismatch(a,b);
    if (reason) excluded.push({ trial, reason });
    else pairs.push([a,b]);
  }
  const keys = new Set(pairs.flatMap(([a,b]) => [...Object.keys(a.values), ...Object.keys(b.values)]));
  const deltas = Object.fromEntries([...keys].map(key => [key, difference(key,pairs)]));
  const wav = ([a,b]) => a.wav && a.wav === b.wav;
  const pcm = ([a,b]) => {
    if (locked) return a.startupPcm === b.startupPcm;
    if (kind === 'input') return wav([a,b]) && !!a.inputPcm && a.inputPcm === b.inputPcm;
    return wav([a,b]) && a.exportPcm === b.exportPcm;
  };
  const observations = pairs.map(([a,b]) => ({
    trial:a.trial, before:a.id, after:b.id, clean:clean(a) && clean(b), pcm:!!pcm([a,b]),
    beforePrecision:a.precision, afterPrecision:b.precision,
  }));
  const result = {
    kind, target, horizon, count, pair, scheduled, matched:pairs.length, excluded, observations, deltas,
    regressions:[...keys].filter(k => deltas[k].regression),
    wavMatches:locked ? null : pairs.filter(wav).length,
    pcmMatches:pairs.filter(pcm).length, cleanPlayback:pairs.length === scheduled && observations.every(o => o.clean),
    withinUiBudget:editorBudget(kind,pairs,scheduled),
    ...editQualification(kind,pairs,scheduled),
  };
  return { ...result, ...thresholds(result) };
}

export function pairedDeltas(rows) {
  const cells = new Map();
  for (const row of rows.filter(r => r.arm)) {
    const key = [row.kind,row.target,row.count,row.horizon].join('/');
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(row);
  }
  return [...cells.values()].flatMap(cell => contrasts(cell[0]).map(pair => compare(cell,pair)));
}
