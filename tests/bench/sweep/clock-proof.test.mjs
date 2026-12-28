import {test} from 'node:test';
import {metricSummary} from './metrics.mjs';
import assert from 'node:assert/strict';
import {installClockProof, browserOutputStatus, droppedOutput, validClockProof, awaitOpenCounters, openCounters} from './clock-proof.mjs';

function run(t, native, lock, mutate) {
  const ctx = {state:'running',playbackStats:{underrunEvents:0,underrunDuration:0,totalDuration:4}};
  const original = ()=>{};
  const st = {audio:{native}, ctx, onAudio:original, horizonMs:40, leadFrames:2432};
  globalThis.window = {__wubl:{studio:st, setHorizonLock(n){ st.horizonLock=n; }}};
  globalThis.document = {visibilityState:'visible'};
  t.after(()=>{ delete globalThis.window; delete globalThis.document; });
  installClockProof(lock);
  for (const phase of ['startup','steady','drain']) {
    window.__clockProof.mark(phase);
    const m = {t:'clock',frame:512,horizon:90,target:lock===40?3072:5632};
    mutate?.(m,phase,ctx);
    st.onAudio(m);
    ctx.playbackStats.totalDuration++;
  }
  const proof = window.__clockProof.finish();
  assert.equal(st.onAudio,original);
  return proof;
}

test('the native target proves the effective lock even if the adaptive estimate differs', t=>{
  assert.equal(run(t,true,40).complete,true);
  assert.equal(run(t,true,null).complete,true);
  const mismatch=run(t,true,40,(m,phase)=>{if(phase==='drain')m.target=5632;});
  assert.equal(mismatch.complete,false);
  assert.equal(mismatch.phases.drain.mismatches,1);
});

test('capture the observed scheduling range and never reuse a stale native delay', t=>{
  const delays = [];
  const proof=run(t,true,null,(m,phase)=>{
    delays.push(window.__clockProof.nativeDelay());
    if (phase==='startup') m.delay=0;
  });
  assert.deepEqual(delays,[null,0,null]);
  assert.equal(proof.phases.steady.minHorizon,90);
  assert.equal(proof.phases.steady.maxHorizon,90);
  const locked=run(t,true,40);
  assert.equal(locked.phases.steady.minHorizon,40);
  assert.equal(locked.phases.steady.maxHorizon,40);
});

test('one late device underrun vetoes a clean mixer even in drain', t=>{
  const proof=run(t,false,40,(_,phase,ctx)=>{
    if (phase==='drain') ctx.playbackStats.underrunEvents++;
  });
  assert.equal(proof.complete,true);
  assert.equal(droppedOutput(proof,'startup','steady'),false);
  assert.equal(droppedOutput(proof,'steady','drain'),true);
});

test('missing browser statistics stay unavailable', t=>{
  const proof=run(t,false,null,(_,phase,ctx)=>{
    if (phase==='steady') ctx.playbackStats.underrunDuration=NaN;
  });
  assert.equal(proof.phases.steady.output.durationMs,null);
  assert.equal(proof.phases.steady.output.events,0);
});

test('a browser denying access to playback statistics does not synthesize a healthy zero',t=>{
  const st={audio:{native:false},ctx:{get playbackStats(){ throw Error('forbidden'); }},onAudio(){}};
  globalThis.window={__wubl:{studio:st,setHorizonLock(v){st.horizonLock=v;}}};
  t.after(()=>{delete globalThis.window;});
  installClockProof(40);
  window.__clockProof.mark('steady');
  const proof=window.__clockProof.finish();
  assert.equal(browserOutputStatus(proof,'steady'),'unavailable');
});


test('validates every phase and the requested native and lock identity', t=>{
  const proof=run(t,true,40);
  assert.equal(validClockProof(proof,true,40),true);
  assert.equal(validClockProof(proof,false,40),false);
  assert.equal(validClockProof(proof,true,null),false);
  assert.equal(validClockProof({...proof,complete:false},true,40),false);
  assert.equal(validClockProof({...proof,phases:{...proof.phases,drain:{...proof.phases.drain,clocks:0}}},true,40),false);
  assert.equal(validClockProof({...proof,phases:{...proof.phases,steady:{...proof.phases.steady,minLead:1}}},true,40),false);
  assert.equal(validClockProof(null,true,40),false);
});


test('a missing duration or event counter does not hide a different observed dropout', t=>{
  const events=run(t,false,40,(_,phase,ctx)=>{
    if(phase==='steady') { ctx.playbackStats.underrunDuration=NaN; ctx.playbackStats.underrunEvents++; }
  });
  assert.equal(droppedOutput(events,'steady'),true);
  const duration=run(t,false,40,(_,phase,ctx)=>{
    if(phase==='steady') { ctx.playbackStats.underrunEvents=NaN; ctx.playbackStats.underrunDuration=.01; }
  });
  assert.equal(droppedOutput(duration,'steady'),true);
});

test('waits for the last load to end in audio frames without touching the transport',async t=>{
  const st={audibleFrame:256,quiet:{depth:1,until:512}};
  globalThis.window={__wubl:{studio:st}};
  t.after(()=>{delete globalThis.window;});
  let disposed=false;
  await awaitOpenCounters({waitForFunction(test){
    assert.equal(test(),false);
    st.audibleFrame=512;
    assert.equal(test(),false);
    st.quiet.depth=0;
    st.audibleFrame=511;
    assert.equal(test(),false);
    st.audibleFrame++;
    assert.equal(test(),true);
    return {dispose(){disposed=true;}};
  }});
  assert.equal(disposed,true);
  assert.deepEqual(st.quiet,{depth:0,until:512});
});

test('records grace periods and later suppression commands even if no XRUN was reported',t=>{
  const sent=[];
  const send=function(m){assert.equal(this,st.audio);sent.push(m);};
  const st={audio:{native:true,send}, onAudio(){}, audibleFrame:2048, quiet:{depth:0,until:2048}};
  globalThis.window={__wubl:{studio:st,setHorizonLock(v){st.horizonLock=v;}}};
  t.after(()=>{delete globalThis.window;});
  installClockProof(40);
  const proof=window.__clockProof;
  proof.mark('startup');
  st.audio.send({t:'blk'});
  st.onAudio({t:'clock',frame:2048,target:4608});
  proof.mark('steady');
  st.quiet.depth=1;
  st.onAudio({t:'clock',frame:2560,target:5120});
  st.quiet.depth=0;
  proof.mark('drain');
  st.audio.send({t:'quiet',until:4096});
  st.onAudio({t:'clock',frame:3072,target:5632});
  const result=proof.finish();
  assert.equal(validClockProof(result,true,40),true);
  assert.equal(openCounters(result,'startup'),true);
  assert.equal(openCounters(result,'steady'),false);
  assert.equal(openCounters(result,'drain'),false);
  assert.equal(openCounters(result,'startup','steady','drain'),false);
  assert.equal(openCounters(result,'unknown'),false);
  assert.equal(sent.length,2);
  assert.equal(st.audio.send,send);
  result.phases.startup.counters.at=2047;
  assert.equal(openCounters(result,'startup'),false);
});

test('browser output evidence distinguishes fresh zeros from unavailable counters', t=>{
  const proof=run(t,false,40);
  const phase=proof.phases.steady;
  const status=()=>browserOutputStatus(proof,'steady');
  assert.equal(status(),'zero-reported');
  const reported=()=>metricSummary([{clockProof:proof}]).browserUnderruns;
  assert.equal(reported().median,0);
  phase.output.visible=false;
  assert.equal(reported().n,0);
  assert.equal(status(),'unavailable');
  phase.output.visible=true;
  phase.output.advanced=false;
  assert.equal(status(),'unavailable');
  phase.output.events=1;
  assert.equal(status(),'dropout');
  assert.equal(reported().median,1);
  phase.output=null;
  assert.equal(status(),'unavailable');
  assert.equal(browserOutputStatus({native:true},'steady'),null);
});
