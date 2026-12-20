import { droppedOutput, openCounters, validClockProof } from '../../../tests/bench/sweep/clock-proof.mjs';
import { nativeTimingStatus } from '../../../tests/bench/sweep/native-timing.mjs';
import { redactDiagnostic, redactObject } from './benchmark-privacy.mjs';

/** Null means the recorded evidence cannot establish cleanliness. */
function trackEvidence(dense) {
  return Array.isArray(dense.trackPeaks) && Array.isArray(dense.noteOns) && Array.isArray(dense.silentTracks) &&
    dense.trackPeaks.length===dense.noteOns.length && dense.noteOns.some(n=>n>0) &&
    dense.noteOns.every(n=>Number.isFinite(n) && n>=0) && dense.trackPeaks.every(n=>Number.isFinite(n) && n>=0);
}
function nativePhaseStatus(phase) {
  const status=nativeTimingStatus(phase);
  if(status!=='clean') return status;
  if(!Array.isArray(phase.buffers) || !phase.buffers.length || !phase.buffers.every(n=>Number.isFinite(n) && n>0) ||
    !Array.isArray(phase.rates) || !phase.rates.length || !phase.rates.every(n=>Number.isFinite(n) && n>0)) return 'incomplete';
  return 'clean';
}
function sameQuality(dense,config) {
  // Main predates the governor. Require an explicit live capability check for
  // that baseline, never infer fixed quality from missing telemetry alone.
  if (dense.fixedQuality===true) return ['baseline','desktop-baseline'].includes(config.mode) &&
    dense.qualitySamples===0 && dense.adaptiveQuality===null && dense.reduced===null;
  return dense.qualitySamples>0 && dense.qualityMissing===0 && dense.adaptiveQuality===false && dense.reduced===0;
}
function requiredCounters(dense,native) {
  const names=['xruns','lost','skipped','missingModuleReplies','latePcmReplies','duplicateModuleReplies','overdueIncomplete','overdueMissingModuleReplies'];
  const values=names.map(k=>dense[k]);
  values.push(dense.drain?.xruns,dense.drain?.lost,dense.drain?.skipped);
  if(native) values.push(...['late','dropped','lost'].map(k=>dense.native?.[k]),
    ...['nativeLost','late','dropped'].map(k=>dense.drain?.[k]));
  return values;
}
function routeStatus(route,config) {
  const names=['sinkErrors','sinkWorkerFailures'];
  const errors=route ? names.map(name=>route[name]) : [];
  if(errors.some(v=>Number.isFinite(v) && v>0)) return false;
  const experimental=config.sinkWorker || config.runtimeWorker;
  if(route && errors.some(v=>!Number.isFinite(v) || v<0)) return null;
  if(!experimental) return true;
  if(!route || (config.sinkWorker && !(route.sinkBlocks>0))) return null;
  if(config.runtimeWorker && route.runtime!=='worker') return null;
  return true;
}
function completeReplies(dense) {
  const expected=dense.expectedReplies;
  if(!Number.isSafeInteger(expected) || expected<=0 || dense.modulesExpected!==16) return false;
  if(dense.moduleSends!==expected*16 || dense.moduleReplies!==expected*16 || dense.reply?.n!==expected) return false;
  // Legacy callback-only receipts cannot establish production PCM timeliness.
  if(dense.postCallbackReceipts != null && dense.postCallbackReceipts !== 0) return false;
  if(!Number.isSafeInteger(dense.lateModuleReplies) || dense.lateModuleReplies!==dense.latePcmReplies) return false;
  return dense.horizon===40 && Number.isFinite(dense.horizonMax) && dense.horizonMax<=40;
}
function nativeStatus(dense,native) {
  if(!native) return 'clean';
  const timings=['steady','drain'].map(phase=>nativePhaseStatus(dense.nativeTiming?.[phase]));
  if(timings.includes('dirty')) return 'dirty';
  if(timings.includes('incomplete') || !(dense.native?.calls>0)) return 'incomplete';
  return typeof dense.outputName==='string' && dense.outputName ? 'clean' : 'incomplete';
}
export function playbackClean(dense,native,config={}) {
  if(!dense || (config.dsp != null && config.dsp!=='' && config.dsp!=='frame') ||
    (config.dspBuffer != null && config.dspBuffer!=='')) return null;
  const values=requiredCounters(dense,native);
  const route=routeStatus(dense.route,config);
  const timing=nativeStatus(dense,native);
  const silent=trackEvidence(dense) && dense.noteOns.some((n,i)=>n>0 && !(dense.trackPeaks[i]>0));
  if(droppedOutput(dense.clockProof,'steady','drain')) return false;
  if(values.some(v=>Number.isFinite(v) && v>0) || route===false || timing==='dirty' || dense.silentTracks?.length || silent) return false;
  if(values.some(v=>!Number.isFinite(v) || v<0) || route===null || timing==='incomplete') return null;
  if(!validClockProof(dense.clockProof,native,40) || !openCounters(dense.clockProof,'steady','drain')) return null;
  if(!trackEvidence(dense) || dense.streaming!==16 || !sameQuality(dense,config) || !completeReplies(dense)) return null;
  return true;
}

export function startupClean(dense,native) {
  const counters=[dense?.startupXruns,dense?.startupLost,dense?.startupSkipped];
  if(native) counters.push(...['late','dropped','lost'].map(k=>dense?.startupNative?.[k]));
  const timing=native ? nativePhaseStatus(dense?.nativeTiming?.startup) : 'clean';
  if(droppedOutput(dense?.clockProof,'startup')) return false;
  if(timing==='dirty' || counters.some(v=>Number.isFinite(v) && v>0)) return false;
  if(!validClockProof(dense?.clockProof,native,40) || !openCounters(dense?.clockProof,'startup')) return null;
  if(timing==='incomplete' || counters.some(v=>!Number.isFinite(v) || v<0) ||
    (native && !(dense?.startupNative?.callbacks>0))) return null;
  return true;
}

const median=values=>{
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  if(!sorted.length)return null;
  const i=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[i] : (sorted[i-1]+sorted[i])/2;
};
const onset=row=>median((row.live ?? []).map(x=>x.ms));
const percent=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&a!==0 ? (b-a)*100/a : null;
function qualitySummary(ok) {
  return {callbackBuffers:[...new Set(ok.flatMap(r=>r.dense?.native?.buffer ?? []))],
    xruns:ok.map(r=>r.dense?.xruns),startupXruns:ok.map(r=>r.dense?.startupXruns),
    nativeLate:ok.map(r=>r.dense?.native?.late ?? null),nativeDropped:ok.map(r=>r.dense?.native?.dropped ?? null),nativeLost:ok.map(r=>r.dense?.native?.lost ?? null),
    nativeStartup:ok.map(r=>r.dense?.startupNative ?? null),outputNames:ok.map(r=>r.dense?.outputName ?? null),
    actualRouting:ok.map(r=>r.dense?.route ?? null),quality:ok.map(r=>({fixed:r.dense?.fixedQuality ?? null,adaptive:r.dense?.adaptiveQuality ?? null,reduced:r.dense?.reduced ?? null}))};
}
function armSummary(results,mode) {
  const all=results.filter(r=>r.mode===mode),ok=all.filter(r=>!r.failed);
  const verified=ok.filter(r=>artifactProof(r,mode) && r.dense?.clean===true && playbackClean(r.dense,mode.startsWith('desktop'),r.config)===true);
  return {trials:all.length,failed:all.filter(r=>r.failed).length,
    clean:verified.length,cleanFromStart:verified.filter(r=>r.dense?.cleanFromStart===true && startupClean(r.dense,mode.startsWith('desktop'))===true).length,
    unverifiable:ok.filter(r=>!artifactProof(r,mode) || r.dense?.clean==null || playbackClean(r.dense,mode.startsWith('desktop'),r.config)===null).length,
    cpuPct:median(verified.filter(r=>r.dense?.cpuComplete===true && Number.isFinite(r.dense?.cpuPct) && r.dense.cpuPct>=0).map(r=>r.dense.cpuPct)),rssMiB:median(verified.map(r=>r.dense?.rssMiB)),
    replyP99Ms:median(verified.map(r=>r.dense?.reply?.p99)),marginP5Ms:median(verified.map(r=>r.dense?.margin?.p05)),
    onsetMs:median(verified.map(onset)),callbackP99MaxMicros:median(verified.map(r=>r.dense?.native?.workMicros?.p99)),
    ...qualitySummary(ok),nativeTiming:ok.map(r=>r.dense?.nativeTiming ?? null),errors:all.filter(r=>r.failed).map(r=>({round:r.round,error:redactDiagnostic(r.error)}))};
}
const buffers = r => [...new Set(r.dense?.native?.buffer ?? [])].sort((x,y)=>x-y);
function nativeMismatch(a,b) {
  const outputsDiffer=a.dense?.outputName && b.dense?.outputName && a.dense.outputName!==b.dense.outputName;
  const rates=r=>[...new Set(r.dense?.nativeTiming?.steady?.rates ?? [])].sort((x,y)=>x-y);
  return outputsDiffer || !buffers(a).length || !buffers(b).length ||
    JSON.stringify(buffers(a))!==JSON.stringify(buffers(b)) || !rates(a).length || !rates(b).length ||
    JSON.stringify(rates(a))!==JSON.stringify(rates(b));
}
const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
function artifactProof(row,mode) {
  const p=row.artifactIdentity;
  if (!p || p.hashFormat!=='tree-v1' || !hash(p.buildHash)) return false;
  if (!mode.startsWith('desktop')) return true;
  return hash(p.nativeBuildHash) && p.buildHash===p.nativeBuildHash && hash(p.helperHash) && hash(p.desktopHostHash) &&
    hash(row.config?.executable) && p.executableHash===row.config.executable && p.runtimeSampleFormat==='sample-v1' && hash(p.runtimeSampleHash);
}
function configComplete(config) {
  return Number.isFinite(config.throttle) && config.throttle>=1 && typeof config.channel==='string' && !!config.channel &&
    (config.dsp == null || config.dsp==='' || config.dsp==='frame') && (config.dspBuffer == null || config.dspBuffer==='') &&
    typeof config.sinkWorker==='boolean' && typeof config.runtimeWorker==='boolean' &&
    typeof config.profile==='string' && typeof config.startupProfile==='string';
}
function pairIdentity({a,b,before,after,exportParity}) {
  if (!artifactProof(a,before) || !artifactProof(b,after)) return {reason:'missing, unequal or incomplete full artifact identity',exportParity};
  if(exportParity!==true) return {reason:'offline export parity missing or mismatched',exportParity};
  if(!hash(a.layoutHash) || !hash(b.layoutHash) || a.layoutHash!==b.layoutHash) return {reason:'missing or mismatched workload identity',exportParity};
  if(!configComplete(a.config) || !configComplete(b.config)) return {reason:'run configuration is incomplete',exportParity};
  if([a,b].some(r=>r.config.profile==='1' || r.config.startupProfile==='1')) return {reason:'profiling changes measurement overhead',exportParity};
  if(!a.version || !b.version || !a.info?.driver || !b.info?.driver) return {reason:'browser version or driver missing',exportParity};
  const keys=['throttle','channel','sinkWorker','runtimeWorker','profile','startupProfile'];
  if(keys.some(k=>a.config[k]!==b.config[k])) return {reason:'run configuration differs',exportParity};
  if((before.startsWith('desktop-') || before==='baseline' && after==='web') && (a.version!==b.version || a.info?.driver!==b.info?.driver))
    return {reason:'Browser version or audio driver differs',versions:[a.version,b.version],drivers:[a.info?.driver,b.info?.driver],exportParity};
  if(before.startsWith('desktop-') && a.artifactIdentity.runtimeSampleHash!==b.artifactIdentity.runtimeSampleHash)
    return {reason:'Electron runtime sample differs',exportParity};
  if(before.startsWith('desktop-') && nativeMismatch(a,b))
    return {reason:'Native output device or observed callback buffer differs',exportParity,outputs:[a.dense?.outputName,b.dense?.outputName],buffers:[buffers(a),buffers(b)]};
  return null;
}
function pairStatus(a,b) {
  const start=r=>r.dense?.cleanFromStart===false || startupClean(r.dense,r.mode.startsWith('desktop'))===false ? false
    : r.dense?.cleanFromStart===true && startupClean(r.dense,r.mode.startsWith('desktop'))===true ? true : null;
  return {clean:[a.dense?.clean ?? null,b.dense?.clean ?? null],cleanFromStart:[start(a),start(b)]};
}
function replyDelta(a,b) {
  return Number.isFinite(a.dense?.reply?.p99)&&Number.isFinite(b.dense?.reply?.p99) ? b.dense.reply.p99-a.dense.reply.p99 : null;
}
function pairMetrics(a,b) {
  return {cpuChangePct:a.dense?.cpuComplete===true && b.dense?.cpuComplete===true && a.dense?.cpuPct>=0 && b.dense?.cpuPct>=0 ? percent(a.dense?.cpuPct,b.dense?.cpuPct) : null,
    rssChangePct:percent(a.dense?.rssMiB,b.dense?.rssMiB),
    replyP99DeltaMs:replyDelta(a,b),
    onsetDeltaMs:Number.isFinite(onset(a))&&Number.isFinite(onset(b)) ? onset(b)-onset(a) : null,
    ...pairStatus(a,b)};
}
function pairPlaybackClean({a,b,before,after}) {
  return a.dense?.clean===true && b.dense?.clean===true && playbackClean(a.dense,before.startsWith('desktop'),a.config)===true && playbackClean(b.dense,after.startsWith('desktop'),b.config)===true;
}
function describePair({results,before,after,round}) {
  const common={before,after,round};
  const as=results.filter(r=>r.mode===before&&r.round===round),bs=results.filter(r=>r.mode===after&&r.round===round);
  if(as.length!==1 || bs.length!==1 || as[0].failed || bs[0].failed) return {...common,comparable:false,reason:'missing, duplicate or failed trial'};
  const [a]=as,[b]=bs;
  if(!a.config||!b.config) return {...common,comparable:false,reason:'legacy trial lacks run identity'};
  const hashes=[...(a.exports ?? []),...(b.exports ?? [])].map(x=>x?.sha);
  const exportParity=a.exports?.length===2 && b.exports?.length===2 && hashes.every(hash) ? hashes.every(value=>value===hashes[0]) : null;
  const mismatch=pairIdentity({a,b,before,after,exportParity});
  if(mismatch) return {...common,comparable:false,...mismatch};
  if(!pairPlaybackClean({a,b,before,after}))
    return {...common,comparable:false,reason:'measured playback was unclean or unverifiable',exportParity,...pairStatus(a,b)};
  return {...common,comparable:true,exportParity,...pairMetrics(a,b)};
}
/** Pure summary for deterministic fixtures; measured deltas require clean, matched rounds. */
export function summarizeDesktop(results,modes,build,commonConfig,repetitions) {
  const arms=Object.fromEntries(modes.map(mode=>[mode,armSummary(results,mode)]));
  const definitions=[['baseline','web'],['baseline','desktop'],['desktop-baseline','desktop-feature']];
  const pairs=[];
  for(const [before,after] of definitions) {
    if(!modes.includes(before)||!modes.includes(after))continue;
    for(let round=0;round<repetitions;round++) pairs.push(describePair({results,before,after,round}));
  }
  return redactObject({build,config:commonConfig,arms,pairs,
    notes:['CPU includes the 250 ms reply drain; it is unavailable if process membership changed. Callback time is a sampled reported maximum, not per-callback latency.',
      'CDP CPU throttling applies to the page target only, not the native helper. Null means unavailable.',
      'Trial numbers match execution rounds; elapsed time and environmental drift can still differ.',
      'Actual worker route and quality observations are recorded per trial; unavailable baseline diagnostics remain null.']});
}
