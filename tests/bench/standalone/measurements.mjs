import { metrics } from '../sweep/metrics.mjs';
import { matchingIssues, classification } from '../sweep/report.mjs';
import { withinForty } from '../sweep/capacity.mjs';

export function median(values) {
  const x = values.filter(Number.isFinite).sort((a,b) => a-b);
  if (!x.length) return null;
  return (x[Math.floor((x.length-1)/2)]+x[Math.floor(x.length/2)])/2;
}

function distribution(prefix, values) {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b);
  const at = p => sorted[Math.ceil(sorted.length*p)-1] ?? null;
  return {
    [prefix+'P50Ms']:at(.5), [prefix+'P95Ms']:at(.95),
    [prefix+'P99Ms']:at(.99), [prefix+'MaxMs']:at(1),
  };
}

function editTiming(row) {
  const s = row.sustained;
  return {
    totalCpuPct:s.cpu?.complete ? s.cpu.pct : null,
    endingCpuPct:s.endingCpu?.complete ? s.endingCpu.pct : null,
    rssMiB:s.cpu?.complete ? s.rssMiB : null,
    mountMs:row.setup.setupMs?.deviceWait, playToPlanMs:s.probe.firstPlan?.toPlanMs,
    startupXruns:s.startupXruns, xruns:s.xruns, skipped:s.probe.skipped, lost:s.lost,
    drainXruns:s.probe.drain?.xruns, latePcm:s.probe.latePcmReplies,
    replyP50Ms:s.probe.reply?.median, replyP95Ms:s.probe.reply?.p95,
    replyP99Ms:s.probe.reply?.p99, replyMaxMs:s.probe.reply?.max,
    marginP5Ms:s.probe.margin?.p05, horizonMaxMs:s.horizon.max,
    editorP50Ms:s.editorAfterFrameMs.p50, editorP95Ms:s.editorAfterFrameMs.p95,
    editorP99Ms:s.editorAfterFrameMs.p99, editorMaxMs:s.editorAfterFrameMs.max,
    exportFirstMs:row.exports.first.elapsedMs, exportSecondMs:row.exports.second.elapsedMs,
  };
}

function timing(kind, row) {
  if (kind === 'input') return {
    ...distribution('engine', row.results.map(r => r.engineMs)),
    ...distribution('output', row.results.map(r => r.outputMs)), xruns:row.xruns, lost:row.lost,
  };
  if (kind === 'capacity') return {
    ...metrics(row), mountMs:row.mountMs, replyMaxMs:row.reply?.max,
    timerDelayMaxMs:row.uiDelay?.max, frameGapMaxMs:row.rafGaps?.max,
  };
  return editTiming(row);
}

function cleanState(kind, row) {
  if (kind === 'capacity') return {
    steady:classification(row), fromStart:classification(row,'cleanFromStart'),
    within40:withinForty(row), matchingIssues:matchingIssues(row),
  };
  if (kind === 'input') return { steady:'clean', fromStart:'clean' };
  const clean = ok => ok === true ? 'clean' : ok === false ? 'dirty' : 'unverifiable';
  return { steady:clean(row.sustained.clean), fromStart:clean(row.sustained.cleanFromStart) };
}

export function detail(record) {
  const { job, status, dir, row, issue, external, artifacts } = record;
  const basic = { ...job, status, dir, issue, external };
  if (!row || issue) return basic;
  const values = Object.entries(timing(job.kind,row)).map(([key,value]) => [key, Number.isFinite(value) ? value : null]);
  return {
    ...basic, version:row.version, driver:row.driver, outputRate:row.outputRate,
    outputChannels:row.outputChannels, artifacts, rawLayout:row.layoutHash,
    semanticLayout:row.semanticLayoutHash, exportLayout:row.exportSemanticLayoutHash,
    wav:row.exports?.first?.sha ?? row.offline?.[0]?.sha, runtimeSample:row.runtimeSampleHash,
    ...cleanState(job.kind, row), values:Object.fromEntries(values),
  };
}

function difference(key, pairs) {
  const values = pairs.map(([a,b]) => [a.values[key], b.values[key]])
    .filter(([a,b]) => Number.isFinite(a) && Number.isFinite(b));
  const deltas = values.map(([a,b]) => key === 'marginP5Ms' ? b-a : a-b);
  const percent = values.map(([a],i) => a > 0 ? 100*deltas[i]/a : null);
  const gain = median(deltas);
  return {
    n:values.length, before:median(values.map(v => v[0])), after:median(values.map(v => v[1])),
    medianImprovement:gain, medianImprovementPct:median(percent),
    faster:deltas.filter(x => x > 0).length, slower:deltas.filter(x => x < 0).length,
    regression:gain !== null && gain < 0,
  };
}

function mismatch(a, b) {
  if (!a?.values || !b?.values) return 'Missing or invalid trial';
  if (a.matchingIssues?.length || b.matchingIssues?.length) return 'Invalid capacity evidence';
  if (a.semanticLayout !== b.semanticLayout || a.exportLayout !== b.exportLayout) return 'Layout differs';
  if (a.version !== b.version || a.driver !== b.driver || a.runtimeSample !== b.runtimeSample) return 'Runtime differs';
  if (a.outputRate !== b.outputRate || a.outputChannels !== b.outputChannels) return 'Output differs';
  return null;
}

function compare(rows, pair) {
  const { kind, target, count } = rows[0];
  const pairs = [], excluded = [];
  const n = kind === 'capacity' ? 4 : 3;
  for (let trial = 1; trial <= n; trial++) {
    const [a,b] = [...pair].map(arm => rows.find(x => x.trial === trial && x.arm === arm));
    const reason = mismatch(a,b);
    if (reason) excluded.push({ trial, reason });
    else pairs.push([a,b]);
  }
  const metrics = Object.keys(pairs[0]?.[0].values ?? {});
  const deltas = Object.fromEntries(metrics.map(key => [key, difference(key,pairs)]));
  const cpu = deltas.totalCpuPct;
  const clean = pairs.every(group => group.every(r => r.fromStart === 'clean' && r.within40 !== false));
  const wavMatches = pairs.filter(([a,b]) => a.wav && a.wav === b.wav).length;
  return {
    kind, target, count, pair, matched:pairs.length, excluded, deltas,
    regressions:metrics.filter(k => deltas[k].regression),
    wavMatches:kind === 'capacity' ? null : wavMatches,
    // This flag never decides acceptance. Safety, machine state, exact PCM,
    // capacity and latency across points are reviewed together by the operator.
    cpuThresholdOnly:kind === 'capacity' && clean && cpu?.n === 4 &&
      cpu.medianImprovementPct >= 5 && cpu.faster >= 3,
  };
}

export function pairedDeltas(rows) {
  const cells = new Map();
  for (const row of rows.filter(r => r.arm)) {
    const key = [row.kind,row.target,row.count].join('/');
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(row);
  }
  return [...cells.values()].flatMap(cell => {
    const pairs = cell[0].kind === 'capacity'
      ? ['AD','CD','DE','DF','AB','BC','AE','AF','CE','CF'] : ['AD','CD','AC'];
    return pairs.map(pair => compare(cell,pair));
  });
}
