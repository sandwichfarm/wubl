// Keep raw trials available. These per-trial metrics are descriptive and never
// substitute for the counter and matching checks in report.mjs and capacity.mjs.
import {browserOutputStatus} from './clock-proof.mjs';

const mib = x => Number.isFinite(x) ? x / 1048576 : null;
const sum = values => values.length && values.every(Number.isFinite) ? values.reduce((a,b)=>a+b,0) : null;

function traced(profile) {
  const valid = profile?.trace?.partial === false && !profile.errors?.length;
  const threads = valid ? profile.trace.threads ?? [] : [];
  const cpu = role => sum(threads.filter(t=>t.role===role).map(t=>t.cpuMsPerSec));
  const main = threads.filter(t=>t.role==='main-renderer').map(t=>t.cpuCategoriesMsPerSec);
  return {
    tracedMainMsPerSec:cpu('main-renderer'), otherRendererMsPerSec:cpu('renderer-other'),
    workerMsPerSec:cpu('worker'), audioWorkletMsPerSec:cpu('audio-worklet'),
    mainGcMsPerSec:sum(main.map(x=>x?.gc)),
    styleLayoutPaintMsPerSec:sum(main.flatMap(x=>[x?.style,x?.layout,x?.paint])),
    sampledMiBPerSec:valid ? mib(profile.allocations?.sampledBytesPerSec) : null,
  };
}

function outputs(r) {
  const timing = r.nativeTiming?.steady;
  const evidence = browserOutputStatus(r.clockProof,'steady');
  const output = evidence && evidence !== 'unavailable' ? r.clockProof.phases.steady.output : null;
  return {
    nativeLate:r.native?.late, nativeDropped:r.native?.dropped,
    browserUnderruns:output?.events, browserUnderrunMs:output?.durationMs,
    nativeCallbackP99Us:timing?.complete ? timing.maxMicros?.p99 : null, overBudget:timing?.overBudgetCallbacks,
  };
}

function resources(r) {
  const complete = r.cpu?.complete;
  return {
    totalCpuPct:complete ? r.cpu.pct : null, backgroundPct:complete ? r.cpu.backgroundPct : null,
    mainMsPerSec:r.renderer?.mainMsPerSec, rssMiB:complete ? r.rssMiB : null,
    pageHeapMiB:mib(r.heapBytes?.median),
    ...traced(r.profile),
  };
}

export function metrics(r) {
  return {
    ready16Ms:r.ready16Ms, playToPlanMs:r.firstPlan?.toPlanMs,
    startupOverBudget:r.nativeTiming?.startup?.overBudgetCallbacks, drainOverBudget:r.nativeTiming?.drain?.overBudgetCallbacks,
    startupXruns:r.startupXruns, xruns:r.xruns, affectedSeconds:r.badSeconds, drainXruns:r.drain?.xruns,
    missingModuleReplies:r.missingModuleReplies, lateModuleReplies:r.lateModuleReplies, latePcm:r.latePcmReplies,
    skipped:r.skipped, lost:r.lost,
    ...outputs(r),
    replyP50Ms:r.reply?.median, replyP95Ms:r.reply?.p95, replyP99Ms:r.reply?.p99, marginP5Ms:r.margin?.p05,
    scheduledLiveMs:r.liveLatencyMs, horizonP50Ms:r.horizon?.median, horizonFinalMs:r.horizonFinal, horizonMaxMs:r.horizonMax,
    timerDelayP95Ms:r.uiDelay?.p95, timerDelayP99Ms:r.uiDelay?.p99, frameGapP95Ms:r.rafGaps?.p95,
    ...resources(r),
  };
}

function summarize(values) {
  const samples = values.filter(Number.isFinite).sort((a,b)=>a-b);
  const n = samples.length;
  if (!n) return {n,median:null};
  const median = (samples[Math.floor((n-1)/2)] + samples[Math.floor(n/2)]) / 2;
  return {n,median,min:samples[0],max:samples[n-1]};
}

export function metricSummary(measured) {
  const records = measured.map(metrics);
  return Object.fromEntries(Object.keys(records[0] ?? {}).map(k=>[k,summarize(records.map(r=>r[k]))]));
}
