import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recover, recoverKey, waitForRecovery } from './sink-recovery.mjs';
import { installNoteProbe } from './sink-note.mjs';

function fixture({faultError=false,tailSilent=false}={}) {
  const calls=[];
  const peaks=Array(1125).fill(.1);
  peaks.fill(0,24,27);
  if(tailSilent) peaks.fill(0,60);
  const replies={
    prepareHeld:{quietPeak:0,playing:false},
    startCapture:undefined,
    injectFault:{frame:5120,terminatedAt:45,counters:{frame:5120,xruns:1,lost:2,native:{callbacks:100,late:0,lost:0,dropped:0,overBudgetCallbacks:0}},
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
  const page={evaluate:async(fn,input)=>{
    calls.push(fn.name);
    if(fn.name==='waitForRecovery') assert.equal(input.terminatedAt,replies.injectFault.terminatedAt);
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
test('requires detection and progress, including the delay from termination to the polling loop',async(t)=>{
  let now=500;
  t.mock.method(performance,'now',()=>now);
  const previousWindow=globalThis.window, previousTimeout=globalThis.setTimeout;
  const devices=[1,2].map(n=>({info:{instanceId:String(n),status:'streaming'},blocks:10,recovery:{resumed:0}}));
  const before=devices.map(session=>({session,id:session.info.instanceId,blocks:10,resumed:0}));
  const diagnostics={sinkWorkerFailures:0}; let ticks=0;
  globalThis.window={__wubl:{studio:{devices:new Map(devices.map(s=>[s.info.instanceId,s])),routingDiagnostics:diagnostics}},__sinkRecoveryBefore:before};
  globalThis.setTimeout=(fn,ms)=>{ now+=ms; ticks++; if(ticks>1) diagnostics.sinkWorkerFailures=1;
    devices[0].blocks=11; devices[0].recovery.resumed=1;
    if(ticks>2){devices[1].blocks=11;devices[1].recovery.resumed=1;} fn(); return 0; };
  try { const result=await waitForRecovery({baseline:{sinkWorkerFailures:0},terminatedAt:458});
    assert.equal(result.kind,'resumed'); assert.equal(result.detected,true); assert.equal(ticks,3);
    assert.equal(result.elapsedMs,300);
    assert.equal(result.pollMs,100);
    assert.equal(result.observedAt,800);
    assert.equal(result.lastNegativeAt,700);
    assert.equal(result.lowerMs,242);
    assert.equal(result.upperMs,342);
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
  try { const result=await waitForRecovery({baseline:{sinkWorkerFailures:0},terminatedAt:0});
    assert.equal(result.kind,'remount'); assert.ok(result.devices.every(s=>!s.same));
    assert.equal(result.lastNegativeAt,null);
    assert.equal(result.lowerMs,0);
    assert.equal(result.upperMs,result.observedAt);
  } finally { globalThis.window=previousWindow; globalThis.setTimeout=previousTimeout; }
});

test('a detected worker failure without resumption yields no recovery time',async(t)=>{
  let now=200;
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{ now+=ms; fn(); });
  const previousWindow=globalThis.window;
  globalThis.window={__wubl:{studio:{devices:new Map(),routingDiagnostics:{sinkWorkerFailures:1}}},__sinkRecoveryBefore:[]};
  try {
    const baseline={sinkWorkerFailures:0};
    await assert.rejects(waitForRecovery({baseline,terminatedAt:201}),/timestamp/);
    const result=await waitForRecovery({baseline,terminatedAt:180});
    assert.equal(result.detected,true);
    assert.equal(result.kind,null);
    assert.equal(result.elapsedMs,4000);
    assert.equal(result.lowerMs,4020);
    assert.equal(result.upperMs,null);
  } finally { globalThis.window=previousWindow; }
});

// Execute the actual browser callbacks against known mixer frames. Termination
// itself takes 37 ms, before the next page evaluation can start the poll.
function interruptedKey(t) {
  let now=1000, held=false, stopped=false, captures=0;
  const actions=[], scheduler={frontier:512*123};
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{
    if (ms>=1000) return 0; // Deadline guards are never reached in this fixture.
    now+=ms;
    scheduler.frontier+=512*Math.floor(ms*48/512);
    fn();
    return 0;
  });
  const devices=new Map([1,2].map(id=>[id,{info:{instanceId:id,status:'streaming'},blocks:100,recovery:{resumed:0}}]));
  const worker={
    postMessage() {},
    terminate() {
      actions.push('terminate');
      stopped=true;
      now+=37;
      for (const session of devices.values()) { session.blocks++; session.recovery.resumed++; }
    },
  };
  function key(kind,note) {
    actions.push(kind+note);
    held=kind==='on';
    if (!stopped) worker.postMessage({t:'chain',block:{t0:scheduler.frontier},stages:[{events:[{kind,note}]}]});
  }
  function listen(seconds) {
    const pcm=new Float32Array(seconds*48000*2);
    if (held) pcm.fill(.125);
    if (seconds===.45 && ++captures===2) pcm.fill(.125,2*(9*512+21),2*20*512);
    return {frame:scheduler.frontier,pcm,missingFrames:0};
  }
  const studio={scheduler,devices,host:{worker},audio:{native:true},listen,xruns:0,
    get audibleFrame() { return scheduler.frontier-2560; },
    get lostBlocks() { return Number(stopped); },
    get routingDiagnostics() { return {sinkWorkerFailures:Number(stopped),reconciledEvents:Number(stopped)}; }};
  const target={__wubl:{studio,noteOn:note=>key('on',note),noteOff:note=>key('off',note)}};
  installNoteProbe(target);
  return {target,actions,page:{evaluate:async(fn,arg)=>fn(arg)}};
}

for (const kind of ['on','off']) test('interrupted key '+kind+' timestamps termination and checks a fresh complete note',async(t)=>{
  const previousWindow=globalThis.window;
  const {target,actions,page}=interruptedKey(t);
  globalThis.window=target;
  try {
    const result=await recoverKey(page,kind);
    assert.deepEqual(result.errors,[]);
    assert.equal(result.recovery.kind,'resumed');
    assert.equal(result.recovery.upperMs,137);
    assert.equal(result.recovery.elapsedMs,100);
    assert.equal(result.fault.beforeTailPeak,kind==='off' ? .125 : 0);
    assert.equal(result.audio.tailPeak,kind==='on' ? .125 : 0);
    assert.equal(result.release.releaseTailPeak,0);
    assert.equal(result.release.retrigger.valid,true);
    const before=kind==='off' ? ['on69','off69'] : ['on69'];
    assert.deepEqual(actions,[...before,'terminate','off69','on60','off60','off69']);
  } finally { globalThis.window=previousWindow; }
});
