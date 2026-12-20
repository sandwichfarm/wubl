import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recover, waitForRecovery } from './dsp-recovery.mjs';

function fixture({faultError=false,tailSilent=false}={}) {
  const calls=[];
  const peaks=Array(1125).fill(.1);
  peaks.fill(0,24,27);
  if(tailSilent) peaks.fill(0,60);
  const replies={
    prepareHeld:{quietPeak:0,playing:false,projection:{voices:[{note:69,stage:'sustain'}]}},
    startCapture:undefined,
    injectFault:{frame:5120,counters:{frame:5120,xruns:1,lost:2,native:{callbacks:100,late:0,lost:0,dropped:0,overBudgetCallbacks:0}},
      diagnostics:{dspErrors:0}},
    waitForRecovery:{detected:true,progressed:true,elapsedMs:50},
    finishCapture:{frame:0,binFrames:256,frameCount:288000,peaks,invalid:0,analysisMs:1,
      endBeforeAnalysis:{frame:101120,xruns:1,lost:2,devices:[{status:'streaming'},{status:'streaming'}],
        diagnostics:{dspErrors:1},
        native:{callbacks:200,late:0,lost:0,dropped:0,overBudgetCallbacks:0}}},
    recoveryState:{frame:101120,xruns:1,lost:2,devices:[{status:'streaming'},{status:'streaming'}],
      diagnostics:{dspErrors:1},
      native:{callbacks:200,late:0,lost:0,dropped:0,overBudgetCallbacks:0}},
    releaseAndRetrigger:{releaseTailPeak:0,retriggerPeak:.1},
  };
  const page={evaluate:async(fn)=>{
    calls.push(fn.name);
    if(fn.name==='injectFault' && faultError) throw Error('worker unavailable');
    return replies[fn.name];
  },waitForTimeout:async()=>{}};
  return {page,calls};
}

test('measures a held-note dropout separately from the fresh retrigger',async()=>{
  const f=fixture(), result=await recover(f.page,'pool',{maxGapMs:100});
  assert.deepEqual(result.errors,[]);
  assert.equal(result.continuity.heldRecovered,true);
  assert.equal(result.continuity.continuous,false);
  assert.equal(result.continuity.withinLimit,true);
  assert.equal(result.continuity.longestQuietMs,16);
  assert.equal(result.routeDelta.dspErrors,1);
  assert.equal(result.delta.xruns,0);
  assert.equal(result.delta.native.callbacks,100);
  assert.equal(result.frameAdvance,96000);
  assert.ok(f.calls.indexOf('injectFault')<f.calls.indexOf('releaseAndRetrigger'));
});

test('quiet held-note tail is not rescued by a later successful retrigger',async()=>{
  const f=fixture({tailSilent:true}), result=await recover(f.page,'pool');
  assert.equal(result.audible,true);
  assert.equal(result.continuity.heldRecovered,false);
  assert.equal(result.continuity.withinLimit,false);
});

test('preserves partial evidence and releases a held note after injection failure',async()=>{
  const f=fixture({faultError:true}), result=await recover(f.page,'pool');
  assert.match(result.errors[0],/worker unavailable/);
  assert.equal(result.pre.playing,false);
  assert.ok(f.calls.includes('releaseNote'));
  assert.ok(f.calls.includes('finishFaultPhase'));
});

test('frame mode has no injected worker fault',async()=>{
  const f=fixture();
  assert.equal(await recover(f.page,'frame'),null);
  assert.deepEqual(f.calls,[]);
});

test('requires detected fault and progress from both real stages',async()=>{
  const previousWindow=globalThis.window, previousTimeout=globalThis.setTimeout;
  const devices=[1,2].map(n=>({info:{instanceId:String(n),status:'streaming'},blocks:10}));
  const before=devices.map(session=>({session,id:session.info.instanceId,blocks:10}));
  const diagnostics={dspErrors:0}; let ticks=0;
  globalThis.window={__wubl:{studio:{devices:new Map(devices.map(s=>[s.info.instanceId,s])),routingDiagnostics:diagnostics}},__dspRecoveryBefore:before};
  globalThis.setTimeout=fn=>{ ticks++; if(ticks>1) diagnostics.dspErrors=1;
    devices[0].blocks=11; if(ticks>2) devices[1].blocks=11; fn(); return 0; };
  try { const result=await waitForRecovery({baseline:{dspErrors:0}});
    assert.equal(result.detected,true); assert.equal(result.progressed,true); assert.equal(ticks,3);
  } finally { globalThis.window=previousWindow; globalThis.setTimeout=previousTimeout; }
});

test('worklet failure follows the same held-note observation path',async()=>{
  const f=fixture(), result=await recover(f.page,'sync');
  assert.equal(result.continuity.heldRecovered,true);
  assert.equal(result.recovery.progressed,true);
  assert.ok(f.calls.includes('injectFault'));
});
