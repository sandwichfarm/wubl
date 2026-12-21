// Summarize sweep JSONL without mixing configurations or discarding failures.
import { validGrooveMeters } from './groove.mjs';
import { metricSummary } from './metrics.mjs';
import { scopeOf, throttleEvidence } from './throttle-targets.mjs';
import { readInputs } from './read-results.mjs';
import { pathToFileURL } from 'node:url';
import { nativeTimingStatus } from './native-timing.mjs';
import { openCounters, validClockProof, droppedOutput } from './clock-proof.mjs';
import { legacyPrototype, routingEvidence } from './production-config.mjs';

const val = x => x === undefined || x === null ? '?' : typeof x === 'object' ? JSON.stringify(x) : String(x);
const md = x => val(x).replaceAll('|','\\|').replaceAll('\n',' ');
const target = r => r.target ?? r.channel;
const channel = r => r.channel ?? r.target;
const layout = r => r.layout ?? r.scenario;
const EXPERIMENT_FIELDS = ['QUERY','WUBL_SINK_WORKER','WUBL_RUNTIME_WORKER','PROFILE'];
const experiment = r => r.experiment && typeof r.experiment === 'object' && !legacyPrototype(r.experiment) && EXPERIMENT_FIELDS.every(k => typeof r.experiment[k] === 'string')
  ? {...Object.fromEntries(EXPERIMENT_FIELDS.map(k => [k,r.experiment[k]])), WEB_TIMING:r.experiment.WEB_TIMING ?? ''} : null;
const configuration = r => ({ driver:r.driver, flags:experiment(r) ?? 'unsupported',
  startupProfile:r.startupProfile ?? false, hashFormat:r.hashFormat, desktopHost:r.desktopHostHash,
  executable:r.executableHash, runtimeSampleFormat:r.runtimeSampleFormat, runtimeSample:r.runtimeSampleHash });
const key = r => [r.arm ?? null,target(r) ?? null,channel(r) ?? null,r.throttle ?? null,scopeOf(r),r.trackLimit ?? null,layout(r) ?? null,r.mode ?? null,r.secs ?? null,r.N ?? null,r.built?.tracks ?? null,r.layoutHash ?? null,r.buildHash ?? null,r.nativeBuildHash ?? null,r.helperHash ?? null,r.version ?? null,configuration(r)];
const scenario = r => [target(r) ?? null,channel(r) ?? null,r.throttle ?? null,scopeOf(r),r.trackLimit ?? null,layout(r) ?? 'default',r.mode ?? null,r.secs ?? null];
const med = values => { const s=values.filter(Number.isFinite).sort((a,b)=>a-b); return s.length ? s[Math.floor((s.length-1)/2)] : null; };
const f = (x,d=1) => Number.isFinite(x) ? x.toFixed(d) : '–';
const counter = (r,name) => r[name] ?? r.probe?.[name];
const array = v => Array.isArray(v) ? v : [];
const stopped = r => !!r.stopped || Number(r.statuses?.stopped ?? 0)>0 || Number(r.mount?.statuses?.stopped ?? 0)>0;
export const failed = r => !!r.failed || !!r.readyErr || !!r.error || (Array.isArray(r.invalid) && r.invalid.length>0) || (Array.isArray(r.pageErrors) && r.pageErrors.length>0) || stopped(r);
const zeroCounters = (source, keys) => !!source && keys.every(k=>Number.isFinite(source[k]) && source[k]===0);
function hasCleanEvidence(row) {
  const drainKeys=['xruns','lost','skipped','nativeLost','late','dropped'];
  const measuredCounters=['xruns','lost','skipped','overdueIncomplete','missingModuleReplies','duplicateModuleReplies'];
  const countersComplete=measuredCounters.every(k=>Number.isFinite(row[k]) && row[k]===0);
  // Older baseline builds report schedulerSkipped as null when that diagnostic is unavailable.
  const scheduledSkips=Object.hasOwn(row,'schedulerSkipped') &&
    (row.schedulerSkipped===null || Number.isFinite(row.schedulerSkipped) && row.schedulerSkipped===0);
  return typeof row.clean === 'boolean' &&
    countersComplete && scheduledSkips &&
    counter(row,'latePcmReplies') === 0 && (counter(row,'postCallbackReceipts') == null || counter(row,'postCallbackReceipts') === 0) &&
    !!row.drain && drainKeys.every(k=>Object.hasOwn(row.drain,k)) && Array.isArray(row.silentTracks) &&
    !!row.trackPeaks && typeof row.trackPeaks === 'object';
}
// Match the sweep's rendered-time floor and cross-check the engine clock.
// Dense songs include sustained parts with no new note-on during the window.
function activePlayback(row) {
  const tracks=row.built?.tracks;
  const samples=row.secs * 48000 * 0.96;
  if (!Number.isSafeInteger(tracks) || tracks<=0 || !Number.isFinite(samples) || samples<=0 ||
      !Number.isFinite(row.audioSec) || row.audioSec*48000<samples ||
      !Number.isSafeInteger(row.scheduled) || row.scheduled!==row.expectedReplies || row.scheduled*512<samples) return false;
  const peaks=row.trackPeaks, notes=row.noteOns;
  return Array.isArray(peaks) && peaks.length===tracks && peaks.every(p=>Number.isFinite(p) && p>0) &&
    Array.isArray(notes) && notes.length===tracks && notes.every(n=>Number.isSafeInteger(n) && n>=0) &&
    notes.some(n=>n>0);
}
// Require a complete accounting for every module. Older receipts stay readable.
function playbackEvidence(row) {
  if (layout(row) === 'groove' && !validGrooveMeters(row.groove,row.built?.tracks)) return false;
  if (row.hashFormat === undefined) return true;
  if (row.hashFormat !== 'tree-v1') return false;
  const expected = row.N * row.expectedReplies;
  if (!(row.peak > 0) || row.streaming !== row.N || row.built?.modules !== row.N ||
      row.modulesExpected !== row.N || row.adaptiveQuality !== false || row.reduced !== 0) return false;
  if (!activePlayback(row) || !completeDelivery(row,expected)) return false;
  if (row.route && !zeroCounters(row.route, ['sinkErrors','sinkWorkerFailures'])) return false;
  if (row.mode === 'lock' && row.horizonMax !== 40) return false;
  return routingEvidence(row,row.experiment,expected);
}
function completeDelivery(row,expected) {
  return Number.isSafeInteger(expected) && expected > 0 && row.moduleSends === expected && row.moduleReplies === expected &&
    row.reply?.n === row.expectedReplies && row.overdueMissingModuleReplies === 0;
}
function nativeCleanEvidence(row) {
  const keys=['nativeLost','late','dropped'];
  return zeroCounters(row.drain,keys) && zeroCounters(row.native,['late','lost','dropped']);
}
function startupCleanEvidence(row) {
  if (row.clean !== true || !zeroCounters(row.startup,['xruns','lost','skipped'])) return false;
  if (row.route && row.hashFormat === 'tree-v1' && !zeroCounters(row.startup,['sinkErrors','sinkWorkerFailures'])) return false;
  return channel(row)!=='electron-native' || zeroCounters(row.startup,['nativeLost','late','dropped']);
}
function browserTimingEvidence(row) {
  const observation=row.webOutput;
  if (observation?.status==='dirty' || observation?.trace?.output?.overBudget>0 || observation?.underrunEvents>0) return 'dirty';
  return observation?.status==='observed-clean' && observation.trace?.complete && observation.trace.output?.overBudget===0
    && observation.underrunEvents===0 && channel(row)!=='electron-native' ? 'clean' : 'unverifiable';
}
function timingEvidence(row, field) {
  if (row.experiment?.WEB_TIMING === '1' || row.webOutput) return browserTimingEvidence(row);
  if (channel(row) !== 'electron-native') return 'clean';
  const phases = field === 'cleanFromStart' ? ['startup','steady','drain'] : ['steady','drain'];
  const states = phases.map(phase=>nativeTimingStatus(row.nativeTiming?.[phase]));
  if (states.includes('dirty')) return 'dirty';
  return states.includes('incomplete') ? 'unverifiable' : 'clean';
}
function observedClock(row) {
  const lock=row.mode==='lock' ? 40 : row.mode==='adaptive' ? null : undefined;
  return validClockProof(row.clockProof,channel(row)==='electron-native',lock);
}
function observedDropout(row,field) {
  const phases=field==='cleanFromStart' ? ['startup','steady','drain'] : ['steady','drain'];
  return row[field]===false || Number.isFinite(row.drain?.skipped) && row.drain.skipped>0 || droppedOutput(row.clockProof,...phases);
}
export function validTrialIdentity(row) {
  return typeof row.arm==='string' && row.arm.trim().length>0 &&
    Number.isInteger(row.N) && row.N>=16 && row.N<=128 && Number.isSafeInteger(row.trial) && row.trial>=0;
}

export function classification(row, field='clean') {
  if (failed(row)) return 'failed';
  if (legacyPrototype(row.experiment) || !validTrialIdentity(row) || !throttleEvidence(row)) return 'unverifiable';
  if (observedDropout(row,field)) return 'dirty';
  if (!observedClock(row)) return 'unverifiable';
  if (!openCounters(row.clockProof,'steady','drain')) return 'unverifiable';
  if (field==='cleanFromStart' && !openCounters(row.clockProof,'startup')) return 'unverifiable';
  const timing = timingEvidence(row,field);
  if (timing !== 'clean') return timing;
  if (!hasCleanEvidence(row) || !playbackEvidence(row)) return 'unverifiable';
  if (typeof row[field] !== 'boolean') return 'unverifiable';
  if (!zeroCounters(row.drain,['xruns','lost','skipped']) || row.silentTracks.length) return 'unverifiable';
  if (channel(row)==='electron-native' && !nativeCleanEvidence(row)) return 'unverifiable';
  if (field === 'cleanFromStart' && !startupCleanEvidence(row)) return 'unverifiable';
  return row[field] ? 'clean' : 'dirty';
}
const tally = (rows, field) => {
  const counts={clean:0,dirty:0,failed:0,unverifiable:0};
  for(const row of rows)counts[classification(row,field)]++;
  return `${counts.clean}/${counts.dirty}/${counts.failed}/${counts.unverifiable}`;
};
const list = (rows, fn) => rows.map(r => { const v=fn(r); return md(v == null ? '–' : v); }).join('/');

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
function checkNativeArtifacts(r,issues) {
  if (!hash(r.nativeBuildHash)) issues.push('missing or invalid packaged build hash');
  if (!hash(r.helperHash)) issues.push('missing or invalid native helper hash');
  if (!hash(r.executableHash)) issues.push('missing executable hash');
  if (r.runtimeSampleFormat!=='sample-v1' || !hash(r.runtimeSampleHash)) issues.push('missing runtime sample fingerprint');
  if (hash(r.buildHash) && hash(r.nativeBuildHash) && r.buildHash.toLowerCase() !== r.nativeBuildHash.toLowerCase())
    issues.push('DIST and packaged build hashes differ');
  if (r.hashFormat === 'tree-v1' && !hash(r.desktopHostHash)) issues.push('missing desktop host hash');
}
/** Missing evidence makes a row readable, but not a reproducible matched comparison. */
export function matchingIssues(r) {
  const issues=[];
  if (r.hashFormat!=='tree-v1') issues.push('missing full tree-v1 artifact proof');
  if (!hash(r.layoutHash)) issues.push('missing or invalid layoutHash');
  if (!hash(r.buildHash)) issues.push('missing or invalid web build hash');
  if (channel(r) === 'electron-native') checkNativeArtifacts(r,issues);
  if (!Number.isFinite(r.secs) || r.secs <= 0) issues.push('missing measurement duration');
  if (!validTrialIdentity(r)) issues.push('invalid arm, module count or trial number');
  if (!Number.isInteger(r.built?.tracks)) issues.push('missing track count');
  if (!r.version) issues.push('missing browser version');
  if (!r.driver) issues.push('missing output driver');
  if (!observedClock(r)) issues.push('missing or invalid clock proof');
  if (r.experiment?.WEB_TIMING === '1' || r.webOutput) issues.push('audio callback tracing changes measurement overhead');
  if (r.experiment?.PROFILE==='1') issues.push('profiling changes measurement overhead');
  if (r.startupProfile) issues.push('startup tracing changes playback overhead');
  if (!throttleEvidence(r)) issues.push('unknown or unverified slowdown scope');
  if (!experiment(r)) issues.push('missing or unsupported worker/profile configuration');
  return issues;
}
const fingerprint = r => JSON.stringify([r.buildHash,r.nativeBuildHash ?? null,r.helperHash ?? null,r.driver ?? null,
  r.version ?? null,r.hashFormat ?? null,r.desktopHostHash ?? null,r.executableHash ?? null,r.runtimeSampleHash ?? null,experiment(r)]);
function scenarioGroups(rows) {
  const groups = new Map();
  for (const r of rows) {
    const k=JSON.stringify(scenario(r));
    const group=groups.get(k) ?? {scenario:scenario(r), rows:[]}; group.rows.push(r); groups.set(k,group);
  }
  return [...groups.values()];
}
function matchedAt(rows, arms, trial) {
  const sample=rows.filter(r=>r.trial===trial);
  if (arms.some(arm=>sample.filter(r=>r.arm===arm).length!==1)) return null;
  const selected=arms.map(arm=>sample.find(r=>r.arm===arm));
  if (selected.some(r=>matchingIssues(r).length)) return null;
  if (new Set(selected.map(r=>r.layoutHash)).size!==1 || new Set(selected.map(r=>r.built.tracks)).size!==1 ||
      new Set(selected.map(r=>r.version)).size!==1 || new Set(selected.map(r=>r.driver)).size!==1 ||
      (selected.some(r=>channel(r)==='electron-native') && new Set(selected.map(r=>r.runtimeSampleHash)).size!==1) ||
      new Set(selected.map(r=>JSON.stringify(experiment(r)))).size!==1) return null;
  return selected;
}

/** A success requires every arm in the scenario to have one clean, fully matched row for a trial. */
export function pairedEvidence(rows, field='clean') {
  const out=[];
  for(const group of scenarioGroups(rows)) {
    if(group.scenario.some(x => x === null) || !group.rows.every(validTrialIdentity)) continue;
    const arms=[...new Set(group.rows.map(r=>r.arm))].sort();
    if(arms.length<2)continue;
    const counts=[...new Set(group.rows.map(r=>r.N))].sort((a,b)=>a-b);
    const perCount=counts.map(N=>{
      const at=group.rows.filter(r=>r.N===N);
      const trials=[...new Set(at.filter(r=>Number.isInteger(r.trial)).map(r=>r.trial))];
      const pairs=trials.map(trial=>({trial,selected:matchedAt(at,arms,trial)})).filter(p=>p.selected);
      const clean=pairs.filter(p=>p.selected.every(r=>classification(r,field)==='clean'));
      // Changes to the layout, track count, build, version, or experiment invalidate aggregation.
      const sameLayout=new Set(at.map(r=>r.layoutHash)).size === 1;
      const sameTracks=new Set(at.map(r=>r.built?.tracks)).size === 1;
      const stable=sameLayout && sameTracks && arms.every(arm=>new Set(pairs.map(p=>fingerprint(p.selected.find(r=>r.arm===arm)))).size===1);
      const allPaired=stable && pairs.length===trials.length && at.length===trials.length*arms.length;
      return {N,pairs,allPaired,clean:allPaired && clean.length===pairs.length ? clean : []};
    });
    for(let i=0;i<perCount.length-1;i++) {
      const lower=perCount[i], upper=perCount[i+1];
      if(lower.clean.length<3) continue;
      const baseline=lower.clean[0].selected;
      const dirty=upper.pairs.filter(p=>p.selected.some(r=>['dirty','failed'].includes(classification(r,field))) &&
        p.selected.every(r=>fingerprint(r)===fingerprint(baseline.find(x=>x.arm===r.arm)) && r.version===baseline[0].version));
      if(!upper.allPaired || dirty.length<3 || dirty.length!==upper.pairs.length)continue;
      out.push({scenario:group.scenario,arms,N:lower.N,trials:lower.clean.map(p=>p.trial),nextN:upper.N,nextTrial:dirty[0].trial,nextTrials:dirty.map(p=>p.trial)});
    }
  }
  return out;
}

/** Explain missing or unequal within-round evidence instead of silently omitting it. */
function pointIssues(sample, arms) {
  const reasons=[];
  for(const arm of arms) if(sample.filter(r=>r.arm===arm).length!==1) reasons.push(`${arm}: missing or duplicate trial`);
  for(const r of sample) {
    for(const reason of matchingIssues(r)) reasons.push(`${r.arm}: ${reason}`);
    if(!failed(r) && r.clean === true && classification(r) === 'unverifiable') reasons.push(`${r.arm}: clean result lacks consistent drain, native or per-track evidence`);
  }
  const layouts=sample.map(r=>r.layoutHash).filter(hash);
  if(layouts.length>1 && new Set(layouts).size>1) reasons.push('layoutHash mismatch');
  const tracks=sample.map(r=>r.built?.tracks).filter(Number.isInteger);
  if(tracks.length>1 && new Set(tracks).size>1) reasons.push('track count mismatch');
  if (new Set(sample.map(r=>r.driver)).size>1) reasons.push('output driver mismatch');
  if (sample.some(r=>channel(r)==='electron-native') && new Set(sample.map(r=>r.runtimeSampleHash)).size>1) reasons.push('packaged runtime sample mismatch');
  if (new Set(sample.map(r=>JSON.stringify(experiment(r)))).size>1) reasons.push('experiment flags mismatch');
  const versions=sample.map(r=>r.version).filter(Boolean);
  if(versions.length>1 && new Set(versions).size>1) reasons.push('browser version mismatch');
  return [...new Set(reasons)];
}
function crossTrialIssues(group, arms, N) {
  const out=[], at=group.rows.filter(r=>r.N===N && matchingIssues(r).length===0);
  if(new Set(at.map(r=>r.layoutHash)).size>1) out.push('layoutHash changed across trials');
  if(new Set(at.map(r=>r.version)).size>1) out.push('browser version changed across trials');
  if(new Set(at.map(r=>r.built.tracks)).size>1) out.push('track count changed across trials');
  for(const arm of arms) if(new Set(at.filter(r=>r.arm===arm).map(fingerprint)).size>1)
    out.push(`${arm}: build, helper, driver, version or experiment changed across trials`);
  return out;
}
export function pairInvalidations(rows) {
  const out=[];
  for (const group of scenarioGroups(rows)) {
    if (!group.rows.every(validTrialIdentity)) {
      out.push({scenario:group.scenario,N:'?',trial:'?',reasons:['invalid arm, module count or trial number prevents threshold comparison']});
    }
    const arms=[...new Set(group.rows.map(r=>r.arm).filter(Boolean))].sort();
    if(arms.length<2) { out.push({scenario:group.scenario,N:'?',trial:'?',reasons:['only one arm present; no matched comparison']}); continue; }
    const points=[...new Set(group.rows.map(r=>JSON.stringify([r.N,r.trial ?? null])))];
    for(const point of points) {
      const [N,trial]=JSON.parse(point), sample=group.rows.filter(r=>r.N===N && (r.trial ?? null)===trial);
      const reasons=pointIssues(sample,arms);
      if(reasons.length)out.push({scenario:group.scenario,N,trial,reasons});
    }
    for (const N of [...new Set(group.rows.map(r=>r.N))]) {
      for (const reason of crossTrialIssues(group,arms,N)) out.push({scenario:group.scenario,N,trial:'multiple',reasons:[reason]});
    }
  }
  return out;
}

function descriptiveGroups(rows) {
  const groups=new Map();
  for(const r of rows) {
    const k=key(r), id=JSON.stringify(k);
    const group=groups.get(id) ?? {key:k,rows:[]};
    group.rows.push(r);
    groups.set(id,group);
  }
  return [...groups.values()].sort((a,b)=>JSON.stringify(a.key).localeCompare(JSON.stringify(b.key),undefined,{numeric:true}));
}

export function summarizeMetrics(rows) {
  return descriptiveGroups(rows).map(({key:k,rows:group})=>{
    const [arm,target,channel,throttle,throttleScope,trackLimit,layout,mode,seconds,N,tracks,layoutHash,buildHash,nativeBuildHash,helperHash,version,config]=k;
    return {arm,target,channel,throttle,throttleScope,trackLimit,layout,mode,seconds,N,tracks,layoutHash,buildHash,nativeBuildHash,helperHash,version,config,
      trials:group.map(r=>({trial:r.trial,steady:classification(r),fromPlay:classification(r,'cleanFromStart')})),
      metrics:metricSummary(group.filter(r=>!failed(r)))};
  });
}

export function renderReport(rows) {
  const lines=[
    'Status counts are clean / dirty / failed / unverifiable. Window and from-start classifications are separate.',
    'A clean result requires playback counters, PCM delivery timing, a drain check and per-track sound evidence. The late PCM count includes worker completions checked against the visible mixer frame. The separate post-callback column exists only in older logs. Missing values appear as –. Rates and percentiles describe observed runs.',
    'CPU and confirmed maximum renderer medians include only process samples explicitly marked complete. Historical renderer samples without a complete process sample appear separately as unverified.',
    'Native runtime fingerprint samples fixed file regions; it is not a full runtime integrity hash. Native timing lists per-phase interval maxima and callback budget. A positive over-budget sample or counter is dirty; missing cumulative callback evidence is incomplete. Windows may cross phase boundaries.',
    '',
    '| arm | target | channel | slowdown | scope | track limit | layout | mode | seconds | modules | tracks | layout hash | web hash | native hash | helper hash | version | driver, flags and runtime | trials | window C/D/F/U | from start C/D/F/U | startup XRUN | measured XRUN | bad seconds | native timing startup / steady / drain | drain counters | silent tracks | track peak min/max | late PCM | post-callback receipts | reply p99 ms | margin p5 ms | dispatch-clock margin p5 ms | main ms/s | max renderer ms/s | historical renderer ms/s (unverified) | CPU % |',
    '|' + Array(36).fill('---').join('|') + '|',
  ];
  for(const {key:k,rows:g} of descriptiveGroups(rows)) {
    const [arm,tgt,ch,slow,scope,limit,layoutName,mode,seconds,N,tracks,layoutHash,webHash,nativeHash,helperHash,version,flags]=k;
    const measured=g.filter(r=>!failed(r));
    const trackPeaks=r=>{
      const p=r.trackPeaks; if(!p || typeof p !== 'object') return null;
      const v=(Array.isArray(p)?p:Object.values(p)).filter(Number.isFinite);
      return v.length ? `${v.length}: ${Math.min(...v).toFixed(4)}–${Math.max(...v).toFixed(4)}` : null;
    };
    const historicalRenderer=r=>{
      const values=Array.isArray(r.renderers) ? r.renderers.map(x=>x.all == null || x.all === '' ? NaN : Number(x.all)).filter(Number.isFinite) : [];
      return values.length ? Math.max(...values) : null;
    };
    const complete=measured.filter(r=>r.cpu?.complete===true);
    const maxRenderer=r=>Number.isFinite(r.cpu?.maxRendererMsPerSec) ? r.cpu.maxRendererMsPerSec : historicalRenderer(r);
    const unverified=measured.filter(r=>r.cpu?.complete!==true);
    const nativeTiming = r => r.nativeTiming && Object.fromEntries(['startup','steady','drain'].map(phase=>[phase,r.nativeTiming[phase]]));
    lines.push(`| ${[arm,tgt,ch,slow,scope,limit,layoutName,mode,seconds,N,tracks,layoutHash,webHash,nativeHash,helperHash,version,flags].map(md).join(' | ')} | ${list(g,r=>r.trial)} | ${tally(g,'clean')} | ${tally(g,'cleanFromStart')} | ${list(g,r=>r.startupXruns)} | ${list(g,r=>r.xruns)} | ${list(g,r=>r.badSeconds)} | ${list(g,nativeTiming)} | ${list(g,r=>r.drain)} | ${list(g,r=>r.silentTracks)} | ${list(g,trackPeaks)} | ${list(g,r=>counter(r,'latePcmReplies'))} | ${list(g,r=>counter(r,'postCallbackReceipts'))} | ${f(med(measured.map(r=>r.reply?.p99)))} | ${f(med(measured.map(r=>r.margin?.p05)))} | ${f(med(measured.map(r=>r.dispatchClockMargin?.p05)))} | ${f(med(measured.map(r=>r.renderer?.mainMsPerSec)),0)} | ${f(med(complete.map(maxRenderer)),0)} | ${f(med(unverified.map(historicalRenderer)),0)} | ${f(med(complete.map(r=>r.cpu?.pct)),0)} |`);
  }
  const bad=rows.filter(failed);
  if(bad.length) {
    lines.push('','Failed or stopped trials:');
    for(const r of bad) {
      const reasons=[r.readyErr,r.error,...array(r.invalid),...array(r.pageErrors),...(stopped(r)?['stopped module(s)']:[])].filter(Boolean).map(x=>String(x).replaceAll('\n',' '));
      lines.push(`- ${key(r).map(md).join(' / ')} / trial ${md(r.trial)}: ${md(reasons.join('; ') || 'failed (no reason recorded)')}`);
    }
  }
  const invalidations=pairInvalidations(rows);
  if(invalidations.length) {
    lines.push('','Unmatched or unverifiable comparison evidence:');
    for(const item of invalidations) lines.push(`- ${item.scenario.map(md).join(' / ')} / ${md(item.N)} modules / trial ${md(item.trial)}: ${item.reasons.map(md).join('; ')}`);
  }
  for(const [field,label] of [['clean','measured window'],['cleanFromStart','from start']]) {
    const evidence=pairedEvidence(rows,field);
    lines.push('',`Near-threshold observations (${label}):`);
    if(!evidence.length)lines.push('- None: need at least three uniquely matched clean trials per arm, matching layout hashes, durations, versions and track counts, stable per-arm build/helper hashes and experiment flags, and at least three consistently dirty or failed matched trials at the next tested count, with no contradictory or unmatched trials.');
    else for(const e of evidence)lines.push(`- ${e.scenario.map(md).join(' / ')}: ${e.N} modules, ${e.trials.length} matched clean trials (${e.trials.join(', ')}) across ${e.arms.map(md).join(', ')}; ${e.nextN} modules has ${e.nextTrials.length} matched dirty or failed trials (${e.nextTrials.join(', ')}). This is a tested bracket, not a maximum.`);
  }
  return lines.join('\n')+'\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args=process.argv.slice(2), files=args.filter(x=>x!=='--metrics');
    const rows=readInputs(files.length ? files : ['test-results/sweep/sweep.jsonl']);
    process.stdout.write(args.includes('--metrics') ? JSON.stringify(summarizeMetrics(rows))+'\n' : renderReport(rows));
  } catch(e) { console.error(String(e)); process.exitCode=1; }
}
