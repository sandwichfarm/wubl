import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {classification,matchingIssues,pairedEvidence,renderReport,summarizeMetrics} from './report.mjs';

const digest = n => n.toString(16).padStart(64,'0');
const flags = {QUERY:'',WUBL_DSP:'',WUBL_SINK_WORKER:'',WUBL_RUNTIME_WORKER:'',WUBL_DSP_BUFFER:'',PROFILE:''};
const timing = () => ({complete:true,samples:2,callbacks:10,overBudgetCallbacks:0,overBudgetWindows:0,observedMaxMicros:1200,lowestBudgetMicros:2666});
const proof = native => ({native,lock:40,complete:true,phases:Object.fromEntries(['startup','steady','drain'].map(k=>[k,{clocks:2,mismatches:0,counters:{at:512,until:512,depth:0,maskedClocks:0,quietCommands:0},minLead:2432,maxLead:native?2943:2432}]))});
const blocks=Math.round(15*48000/512);
const row=(arm,N,trial,extra={})=>({arm,N,trial,channel:'chromium',throttle:4,trackLimit:64,layout:'dense',mode:'lock',secs:15,
  clockProof:proof(false),hashFormat:'tree-v1',peak:.1,streaming:N,modulesExpected:N,adaptiveQuality:false,reduced:0,audioSec:15,scheduled:blocks,expectedReplies:blocks,moduleSends:N*blocks,moduleReplies:N*blocks,reply:{n:blocks},horizonMax:40,overdueMissingModuleReplies:0,version:'160',driver:'muted-web',buildHash:digest(arm==='baseline'?1:2),layoutHash:digest(N),experiment:{...flags},built:{tracks:N/2,modules:N},
  clean:true,cleanFromStart:true,latePcmReplies:0,postCallbackReceipts:0,drain:{xruns:0,lost:0,skipped:0,nativeLost:null,late:null,dropped:null},trackPeaks:Array(N/2).fill(.1),noteOns:Array(N/2).fill(1),silentTracks:[],
  startup:{xruns:0,lost:0,skipped:0,nativeLost:null,late:null,dropped:null},startupXruns:0,xruns:0,lost:0,skipped:0,schedulerSkipped:null,
  overdueIncomplete:0,missingModuleReplies:0,duplicateModuleReplies:0,...extra});
const matched = () => ['baseline','feature'].flatMap(a=>[0,1,2].map(t=>row(a,64,t)));
const upper = () => [0,1,2].flatMap(t=>[row('baseline',96,t),row('feature',96,t,{clean:false,cleanFromStart:false})]);

test('measured window and startup are separate and old records remain readable',()=>{
  const startup=row('baseline',64,0,{clean:true,cleanFromStart:false,startupXruns:2});
  assert.equal(classification(startup),'clean');
  assert.equal(classification(startup,'cleanFromStart'),'dirty');
  assert.equal(classification({xruns:0}),'unverifiable');
  assert.equal(classification({clean:true,cleanFromStart:true}),'unverifiable');
  assert.equal(classification({...row('a',16,0),drain:undefined}),'unverifiable');
  assert.equal(classification({...row('a',16,0),silentTracks:undefined}),'unverifiable');
  assert.equal(classification({...row('a',16,0),drain:{xruns:-1,lost:0,nativeLost:null,late:null,dropped:null}}),'unverifiable');
  for(const key of ['xruns','lost','skipped','overdueIncomplete','missingModuleReplies','duplicateModuleReplies','schedulerSkipped']) {
    assert.equal(classification({...row('a',16,0),[key]:undefined}),'unverifiable',`${key} is required for a clean row`);
  }
  assert.equal(classification(row('legacy-baseline',16,0,{schedulerSkipped:null})),'clean');
  assert.equal(classification(row('legacy-baseline',16,0,{schedulerSkipped:0})),'clean');
  assert.equal(classification(row('legacy-baseline',16,0,{schedulerSkipped:1})),'unverifiable');
  assert.equal(classification({...row('a',16,0),channel:'electron-native'}),'unverifiable');
  assert.equal(classification({...row('a',16,0),startup:undefined},'cleanFromStart'),'unverifiable');
  assert.equal(classification(row('feature',64,1,{clean:true,statuses:{stopped:1}})),'failed');
  assert.match(renderReport([{arm:'old',N:16,xruns:0}]),/unverifiable/);
});

test('tree receipts need active output, complete stages, consistent counters and a locked horizon',()=>{
  const base=row('feature',16,0);
  assert.equal(classification(base),'clean');
  const {WUBL_DSP,WUBL_DSP_BUFFER,...productionFlags}=flags;
  assert.equal(classification({...base,experiment:productionFlags,postCallbackReceipts:undefined}),'clean');
  for(const entry of [{streaming:15},{peak:0},{moduleSends:145},{moduleReplies:159},{overdueMissingModuleReplies:1},
    {reduced:1},{horizonMax:41},{latePcmReplies:1},{route:{sinkWorkerFailures:1}},{hashFormat:'unknown'}]) {
    assert.equal(classification({...base,...entry}),'unverifiable');
  }
  const groove={...base,layout:'groove'};
  const readings={expected:10,bars:10,lit:6,mismatches:0};
  assert.equal(classification({...groove,groove:readings}),'clean');
  assert.equal(classification(groove),'unverifiable');
  for(const entry of [{expected:11},{bars:9},{lit:0},{lit:11},{mismatches:1}]) {
    assert.equal(classification({...groove,groove:{...readings,...entry}}),'unverifiable');
  }
  for (const song of [base, {...base,layout:'reference'}, {...groove,groove:readings}]) {
    const sink={...song,experiment:{...flags,QUERY:'?sink=worker'},route:{sinkBlocks:8*blocks,sinkErrors:0,sinkWorkerFailures:0}};
    assert.equal(classification(sink),'unverifiable');
    assert.equal(classification({...sink,sinkStageRequests:16*blocks-1}),'unverifiable');
    assert.equal(classification({...sink,sinkStageRequests:16*blocks}),'clean');
    assert.equal(classification({...sink,sinkStageRequests:16*blocks,route:{...sink.route,sinkBlocks:0}}),'unverifiable');
  }
  const runtime={...base,experiment:{...flags,QUERY:'?kehto=worker'},placement:'worker',worker:{msgPerSec:1600}};
  assert.equal(classification({...runtime,placement:'main'}),'unverifiable');
  assert.equal(classification({...runtime,worker:{msgPerSec:0}}),'unverifiable');
  assert.equal(classification(runtime),'clean');
  assert.equal(classification({...base,experiment:{...flags, WUBL_DSP:'pool'}}),'unverifiable');
  assert.ok(matchingIssues({...base,experiment:{...flags, WUBL_DSP:'pool'}}).length);
  assert.deepEqual(matchingIssues({...base,experiment:{...flags, WUBL_DSP:'frame'}}),matchingIssues(base));
  assert.match(matchingIssues({...base,channel:'electron-native'}).join(' '),/desktop host/);
});

test('near threshold needs three matched trials and a fully matched dirty next point',()=>{
  const lower=matched(), bad=upper();
  assert.equal(pairedEvidence([...lower,...bad]).length,1);
  assert.equal(pairedEvidence([...lower,...bad.slice(0,2)]).length,0);
  assert.equal(pairedEvidence([...lower,...bad,row('feature',64,4,{clean:false})]).length,0);
  assert.equal(pairedEvidence([...lower.slice(0,5),...bad]).length,0);
  assert.equal(pairedEvidence([...lower,bad[1]]).length,0);
  assert.equal(pairedEvidence([...lower,...bad,{...lower[0]}]).length,0);
  assert.equal(pairedEvidence([...lower,...bad.map(r=>({...r,throttle:2}))]).length,0);
  assert.equal(pairedEvidence([...lower,...bad.map(r=>({...r,clean:true,cleanFromStart:true}))]).length,0);
  assert.equal(pairedEvidence([...lower.map(r=>({...r,cleanFromStart:false})),...bad],'cleanFromStart').length,0);
  const failedUpper=upper().map(r=>r.arm==='feature'?{...r,failed:true,error:'device stopped',missingModuleReplies:undefined,overdueIncomplete:undefined}:r);
  assert.equal(pairedEvidence([...lower,...failedUpper]).length,1,'failed upper outcomes remain eligible when identity metadata matches');
});

test('requires complete matching layout hashes across arms and trials',()=>{
  const lower=matched(), bad=upper();
  for(const changed of [{layoutHash:undefined},{layoutHash:'bad'},{layoutHash:digest(999)},{built:{tracks:31}},{version:'other'},{driver:undefined},{driver:'simulated'},{buildHash:undefined},{secs:3}]) {
    const rows=[...lower.map((r,i)=>i===0?{...r,...changed}:r),...bad];
    assert.equal(pairedEvidence(rows).length,0);
  }
  assert.equal(pairedEvidence([...lower.map(r=>r.trial===1?{...r,layoutHash:digest(900)}:r),...bad]).length,0);
  assert.match(renderReport([...lower.map((r,i)=>i===0?{...r,layoutHash:digest(900)}:r),...bad]),/layoutHash mismatch/);
  assert.match(renderReport([...lower.map((r,i)=>i===0?{...r,layoutHash:undefined}:r),...bad]),/missing or invalid layoutHash/);
  const versionChanged=[...lower.map(r=>r.trial===1?{...r,version:'161'}:r),...bad];
  assert.equal(pairedEvidence(versionChanged).length,0,'all arms changing together still mixes browser versions across trials');
  assert.match(renderReport(versionChanged),/browser version changed across trials/);
  const trackCountChanged=[...lower.map(r=>r.trial===1?{...r,built:{tracks:r.built.tracks+1}}:r),...bad];
  assert.equal(pairedEvidence(trackCountChanged).length,0);
  assert.match(renderReport(trackCountChanged),/track count changed across trials/);
  const upperVersionChanged=[...lower,...bad.map(r=>({...r,version:'161'}))];
  assert.equal(pairedEvidence(upperVersionChanged).length,0,'a failed next point must match the clean lower point version');
});

test('a threshold requires the same upper workload and unprofiled measurements',()=>{
  for (const change of [{layoutHash:digest(740)},{built:{tracks:22,modules:96}}]) {
    const changed=upper().map(r=>r.trial===0?{...r,...change}:r);
    assert.deepEqual(pairedEvidence([...matched(),...changed]),[]);
  }
  const traced=[...matched(),...upper()].map(r=>({...r,experiment:{...flags,PROFILE:'1'}}));
  assert.deepEqual(pairedEvidence(traced),[]);
});

test('descriptive metrics keep driver, runtime and startup tracing groups distinct',()=>{
  const base=row('a',16,0);
  for(const change of [{driver:'simulated'},{desktopHostHash:digest(81)},{executableHash:digest(82)},
    {runtimeSampleHash:digest(83)},{runtimeSampleFormat:'other'},{startupProfile:true}]) {
    const text=renderReport([base,{...base,...change,trial:1}]);
    assert.equal(text.split('\n').filter(l=>l.startsWith('| a |')).length,2);
  }
});

test('comparison invalidations use only arms in the same scenario',()=>{
  const rows=[
    row('baseline',16,0,{channel:'headless-shell'}), row('feature',16,0,{channel:'headless-shell'}),
    row('baseline',16,0,{channel:'chromium'}), row('feature',16,0,{channel:'chromium'}),
  ];
  assert.doesNotMatch(renderReport(rows),/Unmatched or unverifiable comparison evidence/);
});

test('keeps worker flag changes and native helper changes out of paired evidence',()=>{
  const lower=matched(), bad=upper();
  const change={...flags,WUBL_RUNTIME_WORKER:'1'};
  const rows=[...lower.map((r,i)=>i===0?{...r,experiment:change}:r),...bad];
  assert.equal(pairedEvidence(rows).length,0);
  assert.match(renderReport(rows),/experiment changed across trials/);
  assert.ok(matchingIssues({...lower[0],experiment:{...flags,WUBL_RUNTIME_WORKER:undefined}}).some(x=>x.includes('worker')));
  const native=[...lower,...bad].map(r=>({...r,channel:'electron-native',clockProof:proof(true),executableHash:digest(r.arm==='baseline'?31:32),runtimeSampleFormat:'sample-v1',runtimeSampleHash:digest(55),desktopHostHash:digest(r.arm==='baseline'?41:42),nativeBuildHash:r.buildHash,helperHash:digest(r.arm==='baseline'?11:21),drain:{xruns:0,lost:0,skipped:0,nativeLost:0,late:0,dropped:0},startup:{xruns:0,lost:0,skipped:0,nativeLost:0,late:0,dropped:0},native:{late:0,lost:0,dropped:0},nativeTiming:{startup:timing(),steady:timing(),drain:timing()}}));
  assert.equal(pairedEvidence(native).length,1);
  assert.equal(pairedEvidence(native.map((r,i)=>i===0?{...r,helperHash:digest(99)}:r)).length,0);
  const differentRuntime=native.map(r=>r.arm==='feature'?{...r,runtimeSampleHash:digest(99)}:r);
  assert.equal(pairedEvidence(differentRuntime).length,0);
  assert.match(renderReport(differentRuntime),/runtime sample mismatch/);
  assert.equal(pairedEvidence(native.map((r,i)=>i===0?{...r,nativeBuildHash:digest(99)}:r)).length,0);
  assert.ok(matchingIssues({...native[0],nativeBuildHash:digest(99)}).some(x=>x.includes('hashes differ')));
  assert.ok(matchingIssues({...native[0],helperHash:undefined}).some(x=>x.includes('helper')));
  assert.equal(matchingIssues({...native[0],buildHash:'A'.repeat(64),nativeBuildHash:'a'.repeat(64)}).length,0);
});

test('a load grace period can invalidate startup without hiding valid steady measurements',()=>{
  const base=row('a',16,0,{clockProof:proof(false)});
  const phases=base.clockProof.phases;
  const previous = structuredClone(base);
  for (const p of Object.values(previous.clockProof.phases)) delete p.counters;
  assert.equal(classification(previous),'unverifiable');
  assert.equal(classification(previous,'cleanFromStart'),'unverifiable');
  assert.equal(classification(base,'cleanFromStart'),'clean');
  phases.startup.counters.at=511;
  assert.equal(classification(base,'cleanFromStart'),'unverifiable');
  assert.equal(classification(base),'clean');
  assert.equal(classification({...base,cleanFromStart:null}),'clean');
  assert.equal(classification({...base,cleanFromStart:null},'cleanFromStart'),'unverifiable');
  phases.drain.counters.quietCommands=1;
  assert.equal(classification(base),'unverifiable');
  assert.equal(classification({...base,clean:false}),'dirty');
});

test('native callback overruns are dirty and missing evidence is incomplete',()=>{
  const base=row('a',16,0,{channel:'electron-native',clockProof:proof(true),native:{late:0,lost:0,dropped:0},
    drain:{xruns:0,lost:0,skipped:0,nativeLost:0,late:0,dropped:0},startup:{xruns:0,lost:0,skipped:0,nativeLost:0,late:0,dropped:0},
    nativeTiming:{startup:timing(),steady:timing(),drain:timing()}});
  assert.equal(classification(base),'clean');
  assert.equal(classification({...base,nativeTiming:undefined}),'unverifiable');
  assert.equal(classification({...base,nativeTiming:{...base.nativeTiming,steady:{...timing(),complete:false}}}),'unverifiable');
  assert.equal(classification({...base,nativeTiming:{...base.nativeTiming,steady:{...timing(),overBudgetWindows:1}}}),'dirty');
  const startDirty={...base,nativeTiming:{...base.nativeTiming,startup:{...timing(),overBudgetCallbacks:1}}};
  assert.equal(classification(startDirty),'clean');
  assert.equal(classification(startDirty,'cleanFromStart'),'dirty');
  assert.match(renderReport([base]),/native timing startup \/ steady \/ drain/);
});

test('CPU and renderer medians exclude incomplete or unknown process samples',()=>{
  const rows=[
    row('a',16,0,{cpu:{complete:true,pct:24,maxRendererMsPerSec:120},renderers:[{all:900}]}),
    row('a',16,1,{cpu:{complete:false,pct:800,maxRendererMsPerSec:800},renderers:[{all:500}]}),
    row('a',16,2,{cpu:{pct:900,maxRendererMsPerSec:900},renderers:[{all:'600'}]}),
  ];
  const line=renderReport(rows).split('\n').find(s=>s.startsWith('| a |'));
  assert.match(line,/\| 120 \| 500 \| 24 \|$/);
  const absent=renderReport([rows[2]]).split('\n').find(s=>s.startsWith('| a |'));
  assert.match(absent,/\| – \| 600 \| – \|$/);
  const historical=renderReport([row('a',16,0,{cpu:{complete:true,pct:10},renderers:[{all:'75'}]})]).split('\n').find(s=>s.startsWith('| a |'));
  assert.match(historical,/\| 75 \| – \| 10 \|$/);
});

test('report preserves failures, target boundaries, probe counters and unknown values',()=>{
  const report=renderReport([row('a',16,0,{channel:'headless-shell',clean:true,cleanFromStart:false,latePcmReplies:undefined,postCallbackReceipts:undefined,probe:{latePcmReplies:3,postCallbackReceipts:7}}),row('a',16,1,{channel:'chromium',failed:true,error:'device stopped'}),{arm:'old',N:16,xruns:0}]);
  assert.match(report,/headless-shell/); assert.match(report,/chromium/); assert.match(report,/device stopped/);
  assert.match(report,/\| 3 \| 7 \|/); assert.match(report,/drain counters/); assert.match(report,/silent tracks/); assert.match(report,/unverifiable/); assert.match(report,/failed/i);
  assert.doesNotMatch(report,/maximum\s+\d/i);
});

test('metrics retain separate verdicts and only summarize observed values',()=>{
  const base=row('a',16,0,{reply:{n:blocks,median:2,p95:3,p99:6},cpu:{complete:true,pct:15},rssMiB:342,xruns:0});
  const other={...base,trial:1,clean:false,cleanFromStart:false,reply:{n:blocks,median:4,p95:8,p99:13},
    cpu:{complete:false,pct:100},rssMiB:509,xruns:1};
  const [result]=summarizeMetrics([base,other,{...base,trial:2,failed:true}]);
  assert.deepEqual(result.trials.map(t=>t.steady),['clean','dirty','failed']);
  assert.deepEqual(result.metrics.replyP50Ms,{n:2,median:3,min:2,max:4});
  assert.equal(result.metrics.replyP99Ms.median,9.5);
  assert.equal(result.metrics.xruns.max,1);
  assert.equal(result.metrics.rssMiB.n,1);
  assert.equal(result.metrics.totalCpuPct.median,15);
  assert.deepEqual(result.metrics.workerMsPerSec,{n:0,median:null});
});

test('trace metrics require full coverage and distinguish unavailable worker CPU from zero',()=>{
  const threads=[{role:'main-renderer',cpuMsPerSec:435,cpuCategoriesMsPerSec:{gc:6,style:1,layout:2,paint:0}},
    {role:'worker',cpuMsPerSec:3},{role:'worker',cpuMsPerSec:1},{role:'audio-worklet',cpuMsPerSec:0}];
  const sample=(trial,partial)=>row('a',64,trial,{experiment:{...flags,PROFILE:'1'},
    profile:{trace:{threads,partial},allocations:{sampledBytesPerSec:2*1048576},errors:[]}});
  const [result]=summarizeMetrics([sample(0,false),sample(1,true)]);
  assert.deepEqual(result.metrics.workerMsPerSec,{n:1,median:4,min:4,max:4});
  assert.equal(result.metrics.audioWorkletMsPerSec.median,0);
  assert.equal(result.metrics.mainGcMsPerSec.median,6);
  assert.equal(result.metrics.styleLayoutPaintMsPerSec.median,3);
  assert.equal(result.metrics.sampledMiBPerSec.median,2);
  assert.equal(result.metrics.tracedMainMsPerSec.median,435);
});

test('the scan chart displays each outcome and rejects duplicate trials',()=>{
  const dir=mkdtempSync(join(tmpdir(),'wubl-chart-'));
  try {
    const file=join(dir,'scan.jsonl');
    const edits=[{}, {cleanFromStart:false}, {clean:false,cleanFromStart:false}, {failed:true}];
    const records=edits.map((extra,i)=>row(i===3?'baseline':'feature',16,i%3+1,{secs:10,...extra}));
    writeFileSync(file,records.map(r=>JSON.stringify(r)).join('\n'));
    const draw=(...files)=>spawnSync(process.execPath,['tests/bench/sweep/chart.mjs',...files],{encoding:'utf8'});
    const svg=draw(file);
    assert.equal(svg.status,0,svg.stderr);
    const marks=[...svg.stdout.matchAll(/<use href="#(\w+)"/g)].map(m=>m[1]).slice(5);
    assert.equal(marks.length,864);
    for(const id of ['start','steady','miss','invalid']) assert.equal(marks.filter(x=>x===id).length,1);
    assert.equal(marks.filter(x=>x==='unknown').length,860);
    assert.match(draw(file,file).stderr,/Duplicate trial/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('CLI reports malformed JSON with file and line',()=>{
  const dir=mkdtempSync(join(tmpdir(),'wubl-report-'));
  try {const file=join(dir,'bad.jsonl');writeFileSync(file,'{}\nnot-json\n');const p=spawnSync(process.execPath,['tests/bench/sweep/report.mjs',file],{encoding:'utf8'});assert.equal(p.status,1);assert.match(p.stderr,/bad\.jsonl:2/);}
  finally {rmSync(dir,{recursive:true,force:true});}
});

test('callback traces require complete evidence and stay separate from unprofiled capacity',()=>{
  const base=row('feature',32,1,{experiment:{...flags,WEB_TIMING:'1'}});
  const webOutput={status:'observed-clean',underrunEvents:0,trace:{complete:true,output:{overBudget:0}}};
  assert.equal(classification(base),'unverifiable');
  assert.equal(classification({...base,webOutput}),'clean');
  assert.equal(classification({...base,webOutput:{...webOutput,underrunEvents:1}}),'dirty');
  assert.equal(classification({...base,webOutput:{...webOutput,trace:{complete:false}}}),'unverifiable');
  assert.equal(classification({...base,webOutput:{...webOutput,trace:{complete:true,output:{overBudget:1}}}}),'dirty');
  assert.ok(matchingIssues({...base,webOutput}).some(x=>x.includes('tracing')));
});


test('clock and drain proof are required; actual output misses disqualify a row',()=>{
  const base=row('baseline',16,0);
  assert.equal(classification({...base,clockProof:undefined}),'unverifiable');
  assert.equal(classification({...base,clockProof:{...base.clockProof,complete:false}}),'unverifiable');
  assert.equal(classification({...base,drain:{...base.drain,skipped:undefined}}),'unverifiable');
  assert.equal(classification({...base,drain:{...base.drain,skipped:1}}),'dirty');
  const proofWithDrop={...base.clockProof,phases:{...base.clockProof.phases,steady:{...base.clockProof.phases.steady,output:{events:1,durationMs:0}}}};
  assert.equal(classification({...base,clockProof:proofWithDrop}),'dirty');
});

test('unidentified observations cannot disappear from a threshold comparison',()=>{
  for (const bad of [{arm:undefined},{arm:' '},{N:null},{N:129},{trial:null},{trial:-1}]) {
    const unidentified = {...row('baseline',64,3),...bad};
    const rows = [...matched(),...upper(),unidentified];
    assert.equal(classification(unidentified),'unverifiable');
    assert.equal(pairedEvidence(rows).length,0);
    assert.match(renderReport(rows),/invalid arm, module count or trial number/);
  }
});

test('requires a full run on the audio clock and a sounding signal on every track',()=>{
  const base=row('feature',16,1);
  const short={scheduled:4,expectedReplies:4,moduleSends:64,moduleReplies:64,reply:{n:4}};
  for (const bad of [short,{scheduled:blocks-1},{audioSec:1},{audioSec:undefined},{trackPeaks:{}},
    {trackPeaks:[0.5]},{trackPeaks:base.trackPeaks.with(7,0)},{noteOns:[]},{noteOns:Array(8).fill(0)}]) {
    assert.equal(classification({...base,...bad}),'unverifiable');
  }
  assert.equal(classification({...base,noteOns:base.noteOns.with(7,0)}),'clean');
});

test('page and all-frame rates stay separate and incomplete coverage fails closed',()=>{
  const base=row('baseline',64,1);
  const proof={scope:'frames',frames:68,sessions:2,unchanged:true};
  const all={...base,throttleScope:'frames',throttleTargets:proof};
  assert.equal(classification(all),'clean');
  assert.equal(classification({...all,throttleScope:'target'}),'unverifiable');
  assert.equal(classification({...all,throttleTargets:undefined}),'unverifiable');
  for (const change of [{unchanged:false},{sessions:69},{frames:63},{scope:'page'}]) {
    const bad={...all,throttleTargets:{...proof,...change}};
    assert.equal(classification(bad),'unverifiable');
    assert.ok(matchingIssues(bad).some(v=>v.includes('slowdown scope')));
  }
  assert.deepEqual(summarizeMetrics([base,all]).map(m=>m.throttleScope).sort(),['frames','page']);
  assert.match(renderReport([base,all]),/\| 4 \| frames \|/);
});
