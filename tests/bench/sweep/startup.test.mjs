import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installStartup,installStartupFormatting} from './startup.mjs';

function fixture(t) {
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
  const oldPerformance=Object.getOwnPropertyDescriptor(globalThis,'performance');
  const oldObserver=Object.getOwnPropertyDescriptor(globalThis,'PerformanceObserver');
  Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>t.now}});
  Object.defineProperty(globalThis,'PerformanceObserver',{configurable:true,value:undefined});
  const sessions=[{info:{instanceId:'i',track:0,slot:0,kind:'poly',status:'streaming'}},
    {info:{instanceId:'f',track:0,slot:1,kind:'fx-saturate',status:'streaming'}}];
  const scheduler={next:()=>({playing:true,t0:512})};
  const st={scheduler,audibleFrame:0,meters:{starved:Array(73).fill(0)},jobs:new Map(),
    sendRender(){},onBlock(){},onAudio(m){if(m.t==='clock')this.audibleFrame=m.frame;if(m.t==='meters')this.meters.starved=m.starved;},
    chainRequested(){},chainCompleted(){}};
  Object.defineProperty(globalThis,'window',{configurable:true,value:{__wubl:{studio:st,devices:sessions.map(x=>x.info),project:{tracks:[{}]}}}});
  installStartupFormatting();
  return {st,sessions,restore(){
    if(globalThis.window?.__wublStartupTrace) globalThis.window.__wublStartupTrace.finish();
    for(const [name,old] of [['window',oldWindow],['performance',oldPerformance],['PerformanceObserver',oldObserver]]) {
      if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];
    }
  }};
}

test('measures startup replies and reports starvation observation bounds',()=>{
  const t={now:0}, f=fixture(t), {st,sessions}=f;
  try {
    const original=st.scheduler.next;
    const checked=new Float32Array(1024);
    let forwarded;
    st.onBlock=(_s,_m,pcm)=>{forwarded=pcm;};
    installStartup();
    st.onAudio({t:'meters',frame:256,starved:Array(73).fill(0)});
    t.now=100; st.scheduler.next();
    st.jobs.set('0:512',{stage:0});
    t.now=101; st.sendRender(sessions[0],{t0:512});
    t.now=110; st.onBlock(sessions[0],{t0:512,frames:512,ms:3},checked);
    assert.equal(forwarded,checked);
    st.jobs.set('0:512',{stage:1});
    t.now=111; st.sendRender(sessions[1],{t0:512});
    t.now=115; st.onBlock(sessions[1],{t0:512,frames:512,ms:2});
    t.now=120; st.onAudio({t:'clock',frame:512});
    const starved=Array(73).fill(0);starved[0]=1;
    t.now=130; st.onAudio({t:'meters',frame:1024,starved});
    const r=window.__wublStartupTrace.finish();
    assert.equal(r.firstPlanDelayMs,100); assert.equal(r.replies.completeBlocks,1);
    assert.equal(r.replies.firstStageMs.p50,10); assert.equal(r.replies.lastStageMs.p50,15);
    assert.deepEqual(r.firstStarvation.rings,[{ring:0,track:0,delta:1}]);
    assert.equal(r.firstStarvation.previousReportFrame,256); assert.equal(r.firstStarvation.observedFrame,1024);
    assert.equal(r.kinds.find(x=>x.kind==='poly').nonDspRoundTripMs.p50,6);
    assert.equal(st.scheduler.next,original);
  } finally {f.restore();}
});

test('attributes batched stage DSP and chain residual without inventing per-stage queue',()=>{
  const t={now:0}, f=fixture(t), {st,sessions}=f;
  try {
    installStartup();t.now=1;st.scheduler.next();
    t.now=2;st.chainRequested(sessions,512,true);
    t.now=11;st.chainCompleted(sessions,512,[1,2],true);
    const r=window.__wublStartupTrace.finish();
    assert.equal(r.chainResidual[0].roundTripMs,9);assert.equal(r.chainResidual[0].dspMs,3);
    assert.equal(r.chainResidual[0].residualMs,6);
    assert.equal(r.kinds[0].nonDspRoundTripMs.n,0);
    assert.ok(r.replies.timeline.every(x=>x.source==='chain-completion'));
  } finally {f.restore();}
});

test('does not replace another wrapper and becomes inert after finish',()=>{
  const t={now:0}, f=fixture(t), {st}=f;
  try {
    installStartup(); const startup=st.scheduler.next;
    const outer=function(...args){return startup.apply(this,args);}; st.scheduler.next=outer;
    t.now=10;outer();const trace=window.__wublStartupTrace.finish();
    assert.equal(st.scheduler.next,outer);t.now=20;outer();assert.equal(trace.scheduled,1);
  } finally {f.restore();}
});
