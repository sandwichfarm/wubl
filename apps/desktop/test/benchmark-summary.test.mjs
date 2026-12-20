import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDesktop, playbackClean } from './benchmark.mjs';
import { startupClean } from './benchmark-assessment.mjs';
import { redactDiagnostic, redactObject } from './benchmark-privacy.mjs';

const timing={complete:true,samples:10,callbacks:100,overBudgetCallbacks:0,overBudgetWindows:0,observedMaxMicros:350,lowestBudgetMicros:2666,buffers:[128],rates:[48000]};
const counters={depth:0,at:4000,until:3000,maskedClocks:0,quietCommands:0};
const phase={counters,clocks:24,minLead:2432,maxLead:2816,mismatches:0};
const clockProof={native:true,lock:40,complete:true,phases:{startup:phase,steady:phase,drain:phase}};
const sample=(mode,round,extra={})=>({mode,round,config:{mode,executable:'a'.repeat(64),throttle:1,channel:'headless-shell',sinkWorker:false,runtimeWorker:false,profile:'',startupProfile:''},artifactIdentity:{executableHash:'a'.repeat(64),runtimeSampleFormat:'sample-v1',runtimeSampleHash:'9'.repeat(64),hashFormat:'tree-v1',buildHash:'b'.repeat(64),nativeBuildHash:'b'.repeat(64),helperHash:'c'.repeat(64),desktopHostHash:'d'.repeat(64)},layoutHash:'f'.repeat(64),version:'electron 1',info:{driver:'native'},
  dense:{clockProof,clean:true,cleanFromStart:true,cpuComplete:true,cpuPct:mode==='desktop-baseline'?40:30,rssMiB:100,reply:{n:10,p99:8},margin:{p05:4},
    startupXruns:0,startupLost:0,startupSkipped:0,startupNative:{callbacks:20,late:0,dropped:0,lost:0},adaptiveQuality:false,reduced:0,qualitySamples:5,qualityMissing:0,horizon:40,horizonMax:40,expectedReplies:10,modulesExpected:16,moduleSends:160,moduleReplies:160,lateModuleReplies:0,xruns:0,lost:0,skipped:0,missingModuleReplies:0,latePcmReplies:0,duplicateModuleReplies:0,overdueIncomplete:0,overdueMissingModuleReplies:0,streaming:16,outputName:'Simulated Speakers',
    nativeTiming:{startup:timing,steady:timing,drain:timing},
    drain:{skipped:0,xruns:0,lost:0,nativeLost:0,late:0,dropped:0},noteOns:[1],trackPeaks:[0.1],silentTracks:[],
    native:{calls:10,buffer:[128],late:0,dropped:0,lost:0,workMicros:{p99:350}}},
  live:[{ms:12}],exports:[{sha:'e'.repeat(64)},{sha:'e'.repeat(64)}],...extra});
test('desktop assessments never infer clean playback from masked or missing counters',()=>{
  const d=sample('desktop-feature',1).dense;
  for(const name of ['startup','steady','drain']) {
    for(const window of [undefined,{...counters,maskedClocks:1},{...counters,depth:1},{...counters,quietCommands:1},{...counters,at:2000}]) {
      const phases={...clockProof.phases,[name]:{...phase,counters:window}};
      const masked={...d,clockProof:{...clockProof,phases}};
      assert.equal(startupClean(masked,true),name==='startup'?null:true);
      assert.equal(playbackClean(masked,true),name==='startup'?true:null);
      assert.equal(startupClean({...masked,startupXruns:1},true),false);
      assert.equal(playbackClean({...masked,xruns:1},true),false);
    }
  }
});

const modes=['desktop-baseline','desktop-feature'];
const summary=rows=>summarizeDesktop(rows,modes,{baseline:'a'},{throttle:1},2);

test('matches trial numbers and computes only clean paired deltas',()=>{
  const r=summary([sample(modes[0],0),sample(modes[1],0),sample(modes[0],1),sample(modes[1],1)]);
  assert.equal(r.arms[modes[0]].clean,2);
  assert.equal(r.pairs[0].cpuChangePct,-25);
  assert.equal(r.pairs[0].exportParity,true);
  assert.equal(r.pairs[0].replyP99DeltaMs,0);
});

test('preserves failures and refuses dirty or unverifiable comparisons',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0);
  b.dense.clean=false;
  b.dense.xruns=1;
  const r=summary([a,b,sample(modes[0],1,{failed:true,error:'device stopped'})]);
  assert.equal(r.pairs[0].comparable,false);
  assert.match(r.pairs[0].reason,/unclean/);
  assert.equal(r.arms[modes[0]].failed,1);
  assert.equal(r.arms[modes[0]].errors[0].error,'device stopped');
  assert.equal(r.pairs[1].reason,'missing, duplicate or failed trial');
});

test('flags export differences and incompatible native identities',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0,{exports:[{sha:'d'.repeat(64)},{sha:'d'.repeat(64)}]});
  assert.equal(summary([a,b]).pairs[0].exportParity,false);
  assert.equal(summary([a,{...b,version:'other'}]).pairs[0].comparable,false);
  assert.equal(summary([a,{...b,config:undefined}]).pairs[0].reason,'legacy trial lacks run identity');
});

test('requires complete drain and track sound evidence for a clean comparison',()=>{
  const d=sample(modes[0],0).dense;
  assert.equal(playbackClean(d,true),true);
  assert.equal(playbackClean({...d,clockProof:undefined},true),null);
  const proof=drain=>({...clockProof,phases:{...clockProof.phases,drain}});
  assert.equal(playbackClean({...d,clockProof:proof({...phase,mismatches:1})},true),null);
  assert.equal(playbackClean({...d,clockProof:proof({...phase,output:{events:1}})},true),false);
  assert.equal(playbackClean({...d,drain:{...d.drain,skipped:1}},true),false);
  assert.equal(playbackClean({...d,drain:{...d.drain,dropped:1}},true),false);
  assert.equal(playbackClean({...d,drain:undefined},true),null);
  assert.equal(playbackClean({...d,trackPeaks:[0]},true),false);
  assert.equal(playbackClean({...d,noteOns:[]},true),null);
  assert.equal(playbackClean({...d,native:{...d.native,lost:undefined}},true),null);
  const b=sample(modes[1],0,{dense:{...d,drain:undefined}});
  assert.equal(summary([sample(modes[0],0),b]).pairs[0].comparable,false);
});

test('rejects mismatched layout, duplicate trials and export parity; omits incomplete CPU',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0);
  assert.match(summary([a,{...b,layoutHash:'other'}]).pairs[0].reason,/workload/);
  assert.match(summary([a,a,b]).pairs[0].reason,/duplicate/);
  assert.match(summary([a,{...b,exports:[]}]).pairs[0].reason,/parity/);
  const result=summary([a,{...b,dense:{...b.dense,cpuComplete:false}}]);
  assert.equal(result.pairs[0].comparable,true);
  assert.equal(result.pairs[0].cpuChangePct,null);
});


test('requires complete native timing and rejects every observed callback overrun',()=>{
  const d=sample(modes[0],0).dense;
  assert.equal(playbackClean({...d,nativeTiming:undefined},true),null);
  assert.equal(playbackClean({...d,nativeTiming:{...d.nativeTiming,steady:{...timing,overBudgetCallbacks:1}}},true),false);
  assert.equal(playbackClean({...d,nativeTiming:{...d.nativeTiming,drain:{...timing,complete:false,overBudgetWindows:1}}},true),false);
  assert.equal(playbackClean({...d,nativeTiming:{...d.nativeTiming,drain:{...timing,complete:false}}},true),null);
  assert.equal(playbackClean({...d,overdueMissingModuleReplies:1},true),false);
  assert.equal(playbackClean({...d,route:{sinkWorkerFailures:1}},true),false);
  assert.equal(playbackClean({...d,streaming:15},true),null);
});

test('rejects absent, mismatched and partial full package identity and export repetitions',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0);
  assert.match(summary([a,{...b,artifactIdentity:{...b.artifactIdentity,runtimeSampleHash:'8'.repeat(64)}}]).pairs[0].reason,/runtime sample/);
  assert.match(summary([a,{...b,artifactIdentity:undefined}]).pairs[0].reason,/artifact/);
  assert.match(summary([a,{...b,artifactIdentity:{...b.artifactIdentity,nativeBuildHash:'other'}}]).pairs[0].reason,/artifact/);
  assert.match(summary([a,{...b,artifactIdentity:{...b.artifactIdentity,helperHash:null}}]).pairs[0].reason,/artifact/);
  assert.match(summary([a,{...b,exports:[{sha:'e'.repeat(64)},{sha:'d'.repeat(64)}]}]).pairs[0].reason,/parity/);
});

test('requires proof requested routes were active and free of errors',()=>{
  const d=sample(modes[0],0).dense;
  assert.equal(playbackClean(d,true,{sinkWorker:true}),null);
  const route={sinkBlocks:1,sinkErrors:0,sinkWorkerFailures:0};
  assert.equal(playbackClean({...d,route},true,{sinkWorker:true}),true);
  assert.equal(playbackClean({...d,route:{...route,sinkErrors:1}},true,{sinkWorker:true}),false);
});


test('does not present dirty or incomplete startup callback evidence as clean from start',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0);
  const dirty={...a,dense:{...a.dense,nativeTiming:{...a.dense.nativeTiming,startup:{...timing,overBudgetCallbacks:1}}}};
  const missing={...b,dense:{...b.dense,nativeTiming:{...b.dense.nativeTiming,startup:undefined}}};
  const r=summary([dirty,missing]);
  assert.equal(r.arms[modes[0]].cleanFromStart,0);
  assert.equal(r.arms[modes[1]].cleanFromStart,0);
  assert.deepEqual(r.pairs[0].cleanFromStart,[false,null]);
});


test('requires matching measured native callback rates and complete phase metadata',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0);
  const missing={...b.dense,nativeTiming:{...b.dense.nativeTiming,steady:{...timing,rates:[]}}};
  assert.equal(playbackClean(missing,true),null);
  const different={...b,dense:{...b.dense,nativeTiming:{...b.dense.nativeTiming,steady:{...timing,rates:[44100]}}}};
  assert.match(summary([a,different]).pairs[0].reason,/Native output/);
});

test('requires a positive fixed-quality capability check on pre-governor builds',()=>{
  const base=sample(modes[0],0);
  const old={...base.dense,adaptiveQuality:null,reduced:null,qualitySamples:0};
  assert.equal(playbackClean(old,true,base.config),null);
  const fixed={...old,fixedQuality:true};
  assert.equal(playbackClean(fixed,true,base.config),true);
  assert.equal(playbackClean(fixed,true,{mode:'desktop-feature'}),null);
  assert.equal(playbackClean({...fixed,reduced:1},true,base.config),null);
  assert.equal(playbackClean({...fixed,qualitySamples:3},true,base.config),null);
});


test('requires complete module replies, no late posts and no expanded horizon',()=>{
  const d=sample(modes[0],0).dense;
  assert.equal(playbackClean({...d,moduleReplies:159},true),null);
  assert.equal(playbackClean({...d,moduleSends:159},true),null);
  assert.equal(playbackClean({...d,reply:{n:9}},true),null);
  assert.equal(playbackClean({...d,latePcmReplies:1,lateModuleReplies:1},true),false);
  assert.equal(playbackClean({...d,lateModuleReplies:1},true),null);
  assert.equal(playbackClean({...d,horizonMax:41},true),null);
  assert.equal(playbackClean({...d,horizonMax:undefined},true),null);
  assert.equal(playbackClean({...d,qualityMissing:1},true),null);
});

test('excludes incomplete or non-finite CPU measurements from comparisons',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0);
  assert.equal(summary([a,{...b,dense:{...b.dense,cpuComplete:false}}]).pairs[0].cpuChangePct,null);
  assert.equal(summary([a,{...b,dense:{...b.dense,cpuPct:Infinity}}]).pairs[0].cpuChangePct,null);
  assert.equal(summary([a,{...b,dense:{...b.dense,cpuPct:-1}}]).pairs[0].cpuChangePct,null);
});

test('redacts private path prefixes in diagnostics and legacy summary errors',()=>{
  assert.equal(redactDiagnostic('Error /Users/alice/.worktrees/project/file.mjs:4:2'), 'Error <private>/file.mjs:4:2');
  assert.equal(redactDiagnostic('failed /private/tmp/session/fixture.json:7'), 'failed <private>/fixture.json:7');
  assert.deepEqual(redactObject({nested:['/home/alice/private/secret.txt:9']}),{nested:['<private>/secret.txt:9']});
  const failed=sample(modes[0],0,{failed:true,error:'at /Users/alice/.worktrees/project/file.mjs:9'});
  assert.equal(summary([failed]).arms[modes[0]].errors[0].error,'at <private>/file.mjs:9');
});


test('requires complete literal configuration and valid layout and export hashes',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0);
  assert.match(summary([a,{...b,layoutHash:'bad'}]).pairs[0].reason,/workload/);
  assert.match(summary([a,{...b,config:{...b.config,runtimeWorker:undefined}}]).pairs[0].reason,/configuration/);
  assert.match(summary([a,{...b,exports:[{sha:'fake'},{sha:'fake'}]}]).pairs[0].reason,/parity/);
});


test('requires complete profile flags and rejects legacy experimental configurations',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0),d=a.dense;
  assert.match(summary([a,{...b,config:{...b.config,profile:undefined}}]).pairs[0].reason,/configuration/);
  assert.match(summary([a,{...b,config:{...b.config,profile:'1'}}]).pairs[0].reason,/profiling/);
  assert.match(summary([a,{...b,config:{...b.config,dsp:'sync'}}]).pairs[0].reason,/configuration/);
  assert.equal(playbackClean(d,true,{dsp:'sync'}),null);
  assert.equal(playbackClean({...d,postCallbackReceipts:1},true),null);
  assert.equal(summary([a,{...b,config:{...b.config,dsp:'frame',dspBuffer:null}}]).pairs[0].comparable,true);
});

test('historical sampled rows stay incomplete without horizon and quality continuity evidence',()=>{
  const a=sample(modes[0],0),b=sample(modes[1],0);
  const olderBase={...a.dense,fixedQuality:true,qualitySamples:0,qualityMissing:undefined,adaptiveQuality:null,reduced:null,horizonMax:undefined};
  const olderFeature={...b.dense,qualityMissing:undefined,horizonMax:undefined};
  assert.equal(playbackClean(olderBase,true,a.config),null);
  assert.equal(playbackClean(olderFeature,true,b.config),null);
  assert.equal(playbackClean({...olderBase,horizonMax:40},true,a.config),true);
});
