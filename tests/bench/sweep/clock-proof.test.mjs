import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installClockProof, droppedOutput, validClockProof} from './clock-proof.mjs';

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
