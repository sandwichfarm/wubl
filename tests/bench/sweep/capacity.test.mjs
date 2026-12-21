import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeCapacity, renderCapacity, readInputs } from './capacity.mjs';
import { rowsAtPoint } from './read-results.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';

const hash=n=>n.toString(16).padStart(64,'0');
const flags={QUERY:'',WUBL_DSP:'',WUBL_SINK_WORKER:'',WUBL_RUNTIME_WORKER:'',WUBL_DSP_BUFFER:'',PROFILE:''};
const proof = {native:false,lock:40,complete:true,phases:Object.fromEntries(['startup','steady','drain'].map(k=>[k,{clocks:2,mismatches:0,counters:{at:512,until:512,depth:0,maskedClocks:0,quietCommands:0},minLead:2432,maxLead:2432}]))};
function row(arm,N,trial,secs=15,extra={}) {
  const blocks=Math.round(secs*48000/512);
  return {arm,N,trial,secs,clockProof:proof,channel:'chromium',throttle:1,trackLimit:64,layout:'dense',mode:'lock',
    hashFormat:'tree-v1',buildHash:hash(arm==='baseline'?1:2),layoutHash:hash(N),version:'160',driver:'muted-web',experiment:{...flags},
    built:{tracks:N/2,modules:N},peak:.1,streaming:N,modulesExpected:N,adaptiveQuality:false,reduced:0,
    audioSec:secs,scheduled:blocks,expectedReplies:blocks,moduleSends:N*blocks,moduleReplies:N*blocks,reply:{n:blocks},horizonMax:40,
    clean:true,cleanFromStart:true,xruns:0,lost:0,skipped:0,schedulerSkipped:0,
    overdueIncomplete:0,overdueMissingModuleReplies:0,missingModuleReplies:0,duplicateModuleReplies:0,
    latePcmReplies:0,postCallbackReceipts:0,drain:{xruns:0,lost:0,skipped:0,nativeLost:null,late:null,dropped:null},
    silentTracks:[],trackPeaks:Array(N/2).fill(.1),noteOns:Array(N/2).fill(1),startup:{xruns:0,lost:0,skipped:0},...extra};
}
const pair=(N,trial,secs=15,overrides={})=>['baseline','feature'].map(arm=>row(arm,N,trial,secs,overrides[arm] ?? {}));
const get=(rows,arm='feature')=>summarizeCapacity(rows)[0].arms.find(x=>x.arm===arm);

test('matches trials across durations and reports a repeatedly dirty higher tested bracket',()=>{
  const rows=[...pair(64,1,3),...pair(64,2),...pair(64,3),...pair(64,4),
    ...[1,2,3].flatMap(t=>pair(96,t,15,{feature:{clean:false,cleanFromStart:false}}))];
  const summary=summarizeCapacity(rows), feature=summary[0].arms.find(a=>a.arm==='feature');
  assert.equal(feature.highestTestedClean,64);
  assert.equal(feature.firstHigherRepeatedDirty,96);
  assert.deepEqual(feature.untestedRanges,[[65,95]]);
  assert.deepEqual(feature.durations,[3,15]);
  assert.equal(summary[0].points[0].arms.feature.matchedClean,4);
  assert.match(renderCapacity(summary),/tested bracket/i);
});

test('different durations and layouts remain separate when appending and interpreting results',()=>{
  const lower=[1,2,3].flatMap(t=>pair(64,t,3));
  const other=[...pair(64,1,15),...pair(64,1,3).map(r=>({...r,trackLimit:32}))];
  const point={N:64,secs:3,trial:1,layout:'dense',trackLimit:64};
  assert.deepEqual(rowsAtPoint([...lower,...other],['baseline','feature'],point),lower.slice(0,2));
  const higher=[1,2,3].flatMap(t=>pair(96,t,15,{feature:{clean:false,cleanFromStart:false}}));
  const evidence=get([...lower,...higher]);
  assert.deepEqual(evidence.cleanSeconds,[3]);
  assert.deepEqual(evidence.dirtySeconds,[15]);
  assert.deepEqual(evidence.commonSeconds,[]);
  assert.match(evidence.uncertainty,/Different durations/);
});

test('never hides an invalid, incomplete or dirty broad observation',()=>{
  const clean=[1,2,3].flatMap(t=>pair(64,t,15));
  for(const extra of [{failed:true,error:'device stopped'}, {clean:null}, {clean:false,cleanFromStart:false}]) {
    const rows=[...clean,...pair(64,4,3,{feature:extra})];
    assert.equal(get(rows).highestTestedClean,null);
    const point=summarizeCapacity(rows)[0].points[0].arms.feature;
    assert.equal(point.total,4);
    assert.equal(point.matchedClean,3);
  }
});

test('rejects unmatched, mixed identities and partial artifact proofs',()=>{
  const clean=[1,2,3].flatMap(t=>pair(64,t));
  assert.equal(get(clean.filter(r=>!(r.arm==='baseline' && r.trial===2))).highestTestedClean,null);
  assert.equal(get(clean.map(r=>r.arm==='feature' && r.trial===2 ? {...r,layoutHash:hash(999)} : r)).highestTestedClean,null);
  assert.equal(get(clean.map(r=>r.arm==='feature' && r.trial===2 ? {...r,buildHash:hash(777)} : r)).highestTestedClean,null);
  assert.equal(get(clean.map(r=>r.arm==='feature' && r.trial===2 ? {...r,hashFormat:undefined} : r)).highestTestedClean,null);
  assert.equal(get(clean.map(r=>r.arm==='feature' && r.trial===2 ? {...r,experiment:{...flags,PROFILE:'1'}} : r)).highestTestedClean,null);
});

test('reports nonmonotone outcomes, gaps and distinct startup cleanliness',()=>{
  const low=pair(32,1,3,{feature:{clean:false,cleanFromStart:false}});
  const high=[1,2,3].flatMap(t=>pair(64,t,15,{feature:{cleanFromStart:false}}));
  const result=summarizeCapacity([...low,...high]);
  assert.deepEqual(result[0].arms.find(a=>a.arm==='feature').nonmonotone,[32]);
  assert.equal(result[0].points[1].arms.feature.startupClean,0);
  assert.equal(result[0].points[1].arms.feature.confirmedClean,true);
});

test('can require clean playback from the first frame in the same matched trials',()=>{
  const rows=[1,2,3].flatMap(t=>[
    ...pair(32,t),
    ...pair(64,t,15,{feature:{cleanFromStart:false,startup:{xruns:t,lost:0,skipped:0}}}),
    ...pair(80,t,15,{baseline:{startup:undefined}}),
  ]);
  assert.equal(get(rows).highestTestedClean,80);
  const result=summarizeCapacity(rows,{fromStart:true});
  assert.equal(result[0].window,'from play');
  const feature=result[0].arms.find(x=>x.arm==='feature');
  assert.equal(feature.highestTestedClean,32);
  assert.equal(feature.firstHigherRepeatedDirty,64);
  assert.equal(result[0].points[2].arms.feature.matched,0);
  assert.equal(result[0].points[2].arms.baseline.incomplete,3);
  assert.match(renderCapacity(result),/from play/);
});

test('a later startup miss disqualifies a from-play success across durations',()=>{
  const rows=[1,2,3].flatMap(t=>pair(64,t,15));
  rows.push(...pair(64,1,10,{feature:{cleanFromStart:false,startup:{xruns:1,lost:0,skipped:0}}}));
  const arm=opts=>summarizeCapacity(rows,opts)[0].points[0].arms.feature;
  assert.equal(arm({}).confirmedClean,true);
  assert.equal(arm({fromStart:true}).matchedClean,3);
  assert.equal(arm({fromStart:true}).confirmedClean,false);
});

test('does not count the same pair twice or silently combine overlapping files',()=>{
  const r=pair(64,1);
  assert.throws(()=>summarizeCapacity([...r,...r]),/Overlapping records/);
});

test('reports malformed records with input file and line',()=>{
  const dir=mkdtempSync(join(tmpdir(),'wubl-capacity-'));
  try {
    const a=join(dir,'a.jsonl'), b=join(dir,'b.jsonl');
    writeFileSync(a,JSON.stringify(row('baseline',64,1))+'\n');
    const gz=join(dir,'b.jsonl.gz');
    writeFileSync(gz,gzipSync(JSON.stringify(row('feature',64,1))+'\n'));
    assert.deepEqual(readInputs([a,gz]),pair(64,1));
    writeFileSync(b,'\nnot-json\n');
    assert.throws(()=>readInputs([a,b]),/b\.jsonl:2/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});


test('requires three repeats at one duration without discarding the broad sweep',()=>{
  const separate=[...pair(64,1,3),...pair(64,2,15),...pair(64,3,15)];
  assert.equal(get(separate).highestTestedClean,null);
  assert.equal(get([...separate,...pair(64,4,15)]).highestTestedClean,64);
});

test('requires matching experiment flags unless a routing experiment is explicit',()=>{
  const rows=[1,2,3].flatMap(t=>pair(64,t,15,{feature:{
    sinkStageRequests:64*Math.round(15*48000/512),route:{sinkBlocks:32*Math.round(15*48000/512),sinkErrors:0,sinkWorkerFailures:0},
    experiment:{...flags,QUERY:'?sink=worker',WUBL_SINK_WORKER:'1'}}}));
  const normal=summarizeCapacity(rows);
  assert.equal(normal[0].arms.find(x=>x.arm==='feature').highestTestedClean,null);
  assert.match(renderCapacity(normal),/experiment flags differ between arms/);
  const experimental=summarizeCapacity(rows,{allowRoutingDifference:true});
  assert.equal(experimental[0].arms.find(x=>x.arm==='feature').highestTestedClean,64);
  assert.match(renderCapacity(experimental),/routing experiment/);
  assert.match(renderCapacity(experimental),/sink=worker/);
  const other=rows.map(r=>r.arm==='feature' ? {...r,experiment:{...r.experiment,QUERY:'?sink=worker&other=1'}} : r);
  assert.equal(summarizeCapacity(other,{allowRoutingDifference:true})[0].arms.find(x=>x.arm==='feature').highestTestedClean,null);
});


test('clock proof and drain skip evidence cannot be omitted from capacity',()=>{
  const rows=[1,2,3].flatMap(t=>pair(64,t));
  assert.equal(get(rows).highestTestedClean,64);
  assert.equal(get(rows.map((r,i)=>i===0?{...r,clockProof:undefined}:r)).highestTestedClean,null);
  assert.equal(get(rows.map((r,i)=>i===1?{...r,drain:{...r.drain,skipped:1}}:r)).highestTestedClean,null);
  assert.equal(get(rows.map((r,i)=>i===0?{...r,drain:{...r.drain,skipped:1}}:r)).highestTestedClean,64);
});


test('native matching requires the same runtime sample but permits different applications',()=>{
  const phase={complete:true,samples:2,callbacks:10,overBudgetCallbacks:0,overBudgetWindows:0,observedMaxMicros:1200,lowestBudgetMicros:2666};
  const rows=[1,2,3].flatMap(t=>pair(64,t)).map(r=>({...r,channel:'electron-native',driver:'simulated',
    nativeBuildHash:r.buildHash,helperHash:hash(r.arm==='baseline'?3:4),desktopHostHash:hash(r.arm==='baseline'?5:6),
    executableHash:hash(r.arm==='baseline'?7:8),runtimeSampleFormat:'sample-v1',runtimeSampleHash:hash(9),
    clockProof:{...proof,native:true,phases:Object.fromEntries(['startup','steady','drain'].map(k=>[k,{clocks:2,mismatches:0,counters:{at:512,until:512,depth:0,maskedClocks:0,quietCommands:0},minLead:2432,maxLead:2943}]))},
    native:{late:0,lost:0,dropped:0},drain:{xruns:0,lost:0,skipped:0,nativeLost:0,late:0,dropped:0},
    startup:{xruns:0,lost:0,skipped:0,nativeLost:0,late:0,dropped:0},nativeTiming:{startup:phase,steady:phase,drain:phase}}));
  assert.equal(get(rows).highestTestedClean,64);
  assert.equal(get(rows.map(r=>r.arm==='feature'?{...r,runtimeSampleHash:hash(10)}:r)).highestTestedClean,null);
  assert.match(renderCapacity(summarizeCapacity(rows.map(r=>r.arm==='feature'?{...r,runtimeSampleHash:hash(10)}:r))),/runtime sample differs/);
});

test('a malformed trial blocks capacity for its scenario even at a different module count',()=>{
  for(const bad of [{arm:undefined},{arm:' '},{N:999},{trial:null},{trial:-1}]) {
    const rows=[...pair(64,1),...pair(64,2),...pair(64,3),row('feature',80,4,15,bad)];
    assert.equal(get(rows).highestTestedClean,null);
    assert.match(summarizeCapacity(rows)[0].issues.join(' '),/valid arm, module count or trial number/);
  }
});

test('can require longer matched runs without discarding short contrary observations',()=>{
  const results=rows=>summarizeCapacity(rows,{minSeconds:30,fromStart:true})[0].arms[1];
  const short=[1,2,3].flatMap(t=>pair(64,t,10)), long=[1,2,3].flatMap(t=>pair(64,t,30));
  assert.equal(results(short).highestTestedClean,null);
  assert.deepEqual(results([...short,...long]).cleanSeconds,[30]);
  short[1].cleanFromStart=false;
  assert.equal(results([...short,...long]).highestTestedClean,null);
  assert.throws(()=>summarizeCapacity(long,{minSeconds:-1}),/duration/);
});

test('excludes latency from a 40 ms claim even if only one startup clock exceeds the budget',()=>{
  const rows=[1,2,3].flatMap(t=>pair(64,t).map(r=>({...r,mode:'adaptive',clockProof:{...structuredClone(proof),lock:null}})));
  const result=()=>summarizeCapacity(rows,{within40:true,fromStart:true})[0];
  assert.equal(result().arms[1].highestTestedClean,64);
  rows[1].clockProof.phases.startup.maxLead=2912;
  assert.equal(result().arms[1].highestTestedClean,null);
  assert.equal(result().arms[0].highestTestedClean,64);
  assert.equal(result().points[0].arms.feature.outside40,1);
  assert.equal(get(rows).highestTestedClean,64);
  rows[1].clockProof.phases.startup.maxLead=2432;
  rows[1].horizonMax=50;
  assert.equal(result().arms[1].highestTestedClean,null);
});

test('a different slowdown scope cannot complete a pair even in placement comparisons',()=>{
  const config={throttleScope:'frames',throttleTargets:{scope:'frames',frames:36,sessions:3,unchanged:true}};
  const rows=[1,2,3].flatMap(i=>pair(32,i,15,{feature:config}));
  const arms=['feature','baseline'];
  assert.equal(rowsAtPoint(rows,arms,{throttleScope:'page',trial:2})[0].arm,'baseline');
  assert.equal(rowsAtPoint(rows,arms,{throttleScope:'frames',trial:2})[0].arm,'feature');
  const groups=summarizeCapacity(rows,{allowRoutingDifference:true});
  assert.equal(groups.length,2);
  assert.ok(groups.every(g=>g.arms.every(a=>a.highestTestedClean===null)));
  assert.equal(get(rows.map(r=>({...r,...config}))).highestTestedClean,32);
});
