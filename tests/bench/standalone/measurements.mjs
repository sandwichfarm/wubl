import { metrics } from '../sweep/metrics.mjs';
import { matchingIssues, classification } from '../sweep/report.mjs';
import { withinForty } from '../sweep/capacity.mjs';
import { deliveryIssues, lockedPlayback } from './delivery.mjs';
import { resources } from './resources.mjs';

function distribution(prefix, values) {
  const valid = values.length && values.every(Number.isFinite);
  const sorted = valid ? values.toSorted((a,b) => a-b) : [];
  const at = p => sorted[Math.ceil(sorted.length*p)-1] ?? null;
  return quantiles(prefix, { p50:at(.5), p95:at(.95), p99:at(.99), max:at(1) });
}

function quantiles(prefix, timing) {
  return {
    [prefix+'P50Ms']:timing?.p50 ?? timing?.median,
    [prefix+'P95Ms']:timing?.p95, [prefix+'P99Ms']:timing?.p99, [prefix+'MaxMs']:timing?.max,
  };
}

function editTiming(row) {
  const s = row.sustained;
  const { first, second } = row.exports;
  return {
    mountMs:row.setup.setupMs?.deviceWait, playToPlanMs:s.probe.firstPlan?.toPlanMs,
    startupXruns:s.startupXruns, xruns:s.xruns, skipped:s.probe.skipped, lost:s.lost,
    drainXruns:s.probe.drain?.xruns, latePcm:s.probe.latePcmReplies,
    ...quantiles('reply', s.probe.reply), marginP5Ms:s.probe.margin?.p05, horizonMaxMs:s.horizon.max,
    ...quantiles('editor', s.editorAfterFrameMs), ...quantiles('editorJs', s.editorJsMs),
    ...quantiles('uiRoundTrip', s.uiRoundTripMs), editorMissed:s.editorMissed,
    ...quantiles('lateness', s.editorLatenessMs), editorJsOverBudget:s.editor.jsOverBudget,
    exportFirstVerificationMs:first.elapsedMs, exportSecondVerificationMs:second.elapsedMs,
    exportFirstMs:first.productMs, exportSecondMs:second.productMs,
    firstFramesPerSec:1000 * first.frames / first.productMs,
    secondFramesPerSec:1000 * second.frames / second.productMs,
  };
}

function timing(job, row) {
  if (job.kind === 'input') return {
    ...distribution('engine', row.results.map(r => r.engineMs)),
    ...distribution('output', row.results.map(r => r.outputMs)), xruns:row.xruns, lost:row.lost,
  };
  if (!lockedPlayback(job)) return editTiming(row);
  const values = metrics(row);
  // Never reuse survivor CPU, RSS or page-only renderer estimates from the
  // historical sweep scripts. Accounting below supplies independent windows.
  for (const name of ['totalCpuPct','rssMiB','backgroundPct','mainMsPerSec']) delete values[name];
  return {
    ...values, mountMs:row.mountMs, replyMaxMs:row.reply?.max,
    ...quantiles('timerDelay', row.uiDelay), ...quantiles('frameGap', row.rafGaps),
  };
}

function graphTiming(o) {
  return {
    dispatchP50Ms:o.p50DispatchMs, dispatchP95Ms:o.p95DispatchMs,
    dispatchP99Ms:o.p99DispatchMs, dispatchMaxMs:o.maxDispatchMs,
    headroomP01Frames:o.p01HeadroomFrames, headroomMinFrames:o.minHeadroomFrames,
    firstAudioMs:o.firstAudioMs, firstResultMs:o.firstResultMs, readyMs:o.readyMs,
  };
}

function cleanState(job, row) {
  const o = row.observation;
  const clean = ok => ok === true ? 'clean' : ok === false ? 'dirty' : 'unverifiable';
  if (!lockedPlayback(job)) {
    const s = job.kind === 'input' ? o : row.sustained;
    return {
      steady:clean(s.clean ?? o.coverageComplete),
      fromStart:clean(s.cleanFromStart), ...editorHealth(row),
    };
  }
  const issues = deliveryIssues(job, o);
  const loss = phase => Object.values(phase.failures).some(count => count > 0);
  const steadyLoss = loss(o.phases.steady) || loss(o.phases.drain);
  const startupLoss = steadyLoss || loss(o.phases.startup) ||
    o.flags.some(flag => ['degraded','scheduler','graph-failure','excess-lead'].includes(flag));
  const qualify = (status, verified, dirty) => {
    if (dirty) return 'dirty';
    if (status !== 'clean') return status;
    return issues.length || verified !== true ? 'unverifiable' : status;
  };
  return {
    steady:qualify(classification(row), o.coverageComplete, steadyLoss),
    fromStart:qualify(classification(row,'cleanFromStart'), o.cleanFromStart, startupLoss),
    within40:withinForty(row) && o.actualLeadFrames >= 0 && o.actualLeadFrames <= (job.target==='desktop'?2560:2432),
    matchingIssues:matchingIssues(row), deliveryIssues:issues,
  };
}

function editorHealth(row) {
  const editor = row.sustained?.editor;
  if (!editor) return {};
  const complete = editor.complete === true && editor.missed === 0;
  return {
    checksPassed:complete && row.checks.every(check => check.ok === true),
    uiBudgetPassed:complete && editor.jsOverBudget === 0,
  };
}

export function detail(record) {
  const { job, status, dir, row, issue, external, artifacts, process } = record;
  const basic = { ...job, status, dir, issue, external, failure:record.failure, accounting:process };
  if (!row || issue) return basic;
  const o = row.observation;
  const health = cleanState(job, row);
  const seconds = lockedPlayback(job) && health.steady === 'clean' ? o.consumedFrames / 48000 : null;
  const window = job.kind === 'workload' || job.kind === 'startup' ? 'full' : 'steady';
  const measured = { ...timing(job, row), ...graphTiming(o), ...resources(process, window, seconds) };
  const values = Object.entries(measured).map(([key,value]) => [key, Number.isFinite(value) ? value : null]);
  return {
    ...basic, version:row.version, driver:row.driver, outputRate:row.outputRate,
    experiment:row.experiment,
    outputChannels:row.outputChannels, artifacts, rawLayout:row.layoutHash,
    semanticLayout:row.semanticLayoutHash, exportLayout:row.exportSemanticLayoutHash,
    wav:row.exports?.first?.sha ?? row.offline?.[0]?.sha, runtimeSample:row.runtimeSampleHash,
    exportPcm:row.exports?.first?.pcmSha256, inputPcm:row.sampleSha256, outputStatus:row.outputStatus,
    placement:o.placement, startupPcm:o.pcm?.sha256, consumedFrames:o.consumedFrames,
    stages:o.stages, stageFrames:o.stageFrames, failures:o.failures, coverageComplete:o.coverageComplete,
    actualLeadFrames:o.actualLeadFrames, graphFlags:o.flags, graphFaults:o.faults,
    graphCleanFromStart:o.cleanFromStart,
    precision:{ clockStepMs:o.clockStepMs, cursorStepFrames:o.cursorStepFrames, skewBoundMs:o.skewBoundMs },
    ...health, values:Object.fromEntries(values),
  };
}
