import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recover, waitForRecovery } from './sink-recovery.mjs';

function fixture({faultError=false,tailSilent=false}={}) {
  const calls=[];
  const peaks=Array(1125).fill(.1);
  peaks.fill(0,24,27);
  if(tailSilent) peaks.fill(0,60);
  const replies={
    prepareHeld:{quietPeak:0,playing:false},
    startCapture:undefined,
    injectFault:{frame:5120,counters:{frame:5120,xruns:1,lost:2,native:{callbacks:100,late:0,lost:0,dropped:0,overBudgetCallbacks:0}},
      diagnostics:{sinkErrors:0,sinkWorkerFailures:0}},
    waitForRecovery:{detected:true,elapsedMs:50},
    finishCapture:{frame:0,binFrames:256,frameCount:288000,peaks,invalid:0,analysisMs:1,
      endBeforeAnalysis:{frame:101120,xruns:1,lost:2,devices:[{status:'streaming'},{status:'streaming'}],
        diagnostics:{sinkErrors:0,sinkWorkerFailures:1},
        native:{callbacks:200,late:0,lost:0,dropped:0,overBudgetCallbacks:0}}},
    recoveryState:{frame:101120,xruns:1,lost:2,devices:[{status:'streaming'},{status:'streaming'}],
      diagnostics:{sinkErrors:0,sinkWorkerFailures:1},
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
  const f=fixture(), result=await recover(f.page,'sink',{maxGapMs:100});
  assert.deepEqual(result.errors,[]);
  assert.equal(result.continuity.heldRecovered,true);
  assert.equal(result.continuity.continuous,false);
  assert.equal(result.continuity.withinLimit,true);
  assert.equal(result.continuity.longestQuietMs,16);
  assert.equal(result.routeDelta.sinkWorkerFailures,1);
  assert.equal(result.delta.xruns,0);
  assert.equal(result.delta.native.callbacks,100);
  assert.equal(result.frameAdvance,96000);
  assert.ok(f.calls.indexOf('injectFault')<f.calls.indexOf('releaseAndRetrigger'));
});

test('quiet held-note tail is not rescued by a later successful retrigger',async()=>{
  const f=fixture({tailSilent:true}), result=await recover(f.page,'sink');
  assert.equal(result.audible,true);
  assert.equal(result.continuity.heldRecovered,false);
  assert.equal(result.continuity.withinLimit,false);
});

test('preserves partial evidence and releases a held note after injection failure',async()=>{
  const f=fixture({faultError:true}), result=await recover(f.page,'sink');
  assert.match(result.errors[0],/worker unavailable/);
  assert.equal(result.pre.playing,false);
  assert.ok(f.calls.includes('releaseNote'));
  assert.ok(f.calls.includes('finishFaultPhase'));
});

test('control mode has no injected worker fault',async()=>{
  const f=fixture();
  assert.equal(await recover(f.page,'control'),null);
  assert.deepEqual(f.calls,[]);
});

// Exercise the serialized browser function with fake sessions and a controlled clock.
test('requires detected failure and progress on every original session before accepting resume',async()=>{
  const previousWindow=globalThis.window, previousTimeout=globalThis.setTimeout;
  const devices=[1,2].map(n=>({info:{instanceId:String(n),status:'streaming'},blocks:10,recovery:{resumed:0}}));
  const before=devices.map(session=>({session,id:session.info.instanceId,blocks:10,resumed:0}));
  const diagnostics={sinkWorkerFailures:0}; let ticks=0;
  globalThis.window={__wubl:{studio:{devices:new Map(devices.map(s=>[s.info.instanceId,s])),routingDiagnostics:diagnostics}},__sinkRecoveryBefore:before};
  globalThis.setTimeout=fn=>{ ticks++; if(ticks>1) diagnostics.sinkWorkerFailures=1;
    devices[0].blocks=11; devices[0].recovery.resumed=1;
    if(ticks>2){devices[1].blocks=11;devices[1].recovery.resumed=1;} fn(); return 0; };
  try { const result=await waitForRecovery({baseline:{sinkWorkerFailures:0}});
    assert.equal(result.kind,'resumed'); assert.equal(result.detected,true); assert.equal(ticks,3);
    assert.ok(result.devices.every(s=>s.same && s.blocks>s.beforeBlocks && s.resumed>s.beforeResumed));
  } finally { globalThis.window=previousWindow; globalThis.setTimeout=previousTimeout; }
});

test('records destructive remount separately after real streaming progress',async()=>{
  const previousWindow=globalThis.window, previousTimeout=globalThis.setTimeout;
  const old=[1,2].map(n=>({info:{instanceId:String(n),status:'streaming'},blocks:5}));
  const fresh=old.map(s=>({info:{...s.info},blocks:1}));
  globalThis.window={__wubl:{studio:{devices:new Map(fresh.map(s=>[s.info.instanceId,s])),routingDiagnostics:{sinkWorkerFailures:1}}},
    __sinkRecoveryBefore:old.map(session=>({session,id:session.info.instanceId,blocks:5,resumed:0}))};
  globalThis.setTimeout=fn=>{fn();return 0;};
  try { const result=await waitForRecovery({baseline:{sinkWorkerFailures:0}});
    assert.equal(result.kind,'remount'); assert.ok(result.devices.every(s=>!s.same));
  } finally { globalThis.window=previousWindow; globalThis.setTimeout=previousTimeout; }
});
