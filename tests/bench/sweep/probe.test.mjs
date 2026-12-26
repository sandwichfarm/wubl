import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installProbe, prepareStartupProbe } from './probe.mjs';

test('counts repeated replies after a stage advances and after the block completes',()=>{
  const previousWindow=globalThis.window;
  const sessions=[0,1].map(slot=>({info:{instanceId:String(slot),track:0,slot,status:'streaming'}}));
  const job={stage:0};
  const checked=new Float32Array(1024);
  const forwarded=[];
  const st={scheduler:{next:()=>({playing:true,t0:512,notes:[[]]})},jobs:new Map([['0:512',job]]),
    audio:{native:false},ctx:{currentTime:0},xruns:0,lostBlocks:0,audibleFrame:0,
    sendRender(){},onBlock(_s,_m,pcm){forwarded.push(pcm); job.stage++;},onAudio(){}};
  globalThis.window={__wubl:{studio:st,devices:sessions.map(s=>({instanceId:s.info.instanceId})),project:{tracks:[{}]}}};
  try {
    installProbe(1); st.scheduler.next();
    st.sendRender(sessions[0],{t0:512}); st.onBlock(sessions[0],{t0:512,frames:512},checked);
    assert.equal(forwarded[0],checked);
    st.onBlock(sessions[0],{t0:512,frames:512});
    job.stage=1; st.sendRender(sessions[1],{t0:512}); st.onBlock(sessions[1],{t0:512,frames:512});
    st.onBlock(sessions[0],{t0:512,frames:512});
    window.__wublProbe.pause();
    const result=window.__wublProbe.finish();
    assert.equal(result.moduleReplies,2);
    assert.equal(result.duplicateModuleReplies,2);
    assert.equal(result.duplicateWindowBlocks,256);
  } finally {globalThis.window=previousWindow;}
});

test('counts an initial jump past the requested frame even when the mixer has no skip counter',()=>{
  const prior=globalThis.window;
  const scheduler={frontier:4096,next:t0=>({playing:true,t0})};
  globalThis.window={__wubl:{studio:{scheduler,audibleFrame:1664}}};
  try {
    prepareStartupProbe();
    window.__watchPlaybackStart();
    scheduler.next(5120);
    scheduler.next(5632);
    const {skipped,first}=window.__finishPlaybackStart();
    assert.equal(skipped,2);
    assert.equal(first.requested,4096);
    assert.equal(first.scheduled,5120);
    assert.equal(first.clock,1664);
    assert.ok(first.toPlanMs>=0);
  } finally {globalThis.window=prior;}
});

test('counts gaps crossing startup and drain while freezing measured send totals',()=>{
  const previousWindow=globalThis.window;
  const next=t0=>({playing:true,t0,notes:[[]]});
  const st={scheduler:{next},audio:{native:false},ctx:{currentTime:0},xruns:0,lostBlocks:0,audibleFrame:0};
  globalThis.window={__wubl:{studio:st,devices:[],project:{tracks:[{}]}}};
  try {
    prepareStartupProbe();
    window.__watchPlaybackStart();
    st.scheduler.next(0);
    st.scheduler.next(1024);
    installProbe(1);
    st.scheduler.next(2560);
    window.__wublProbe.pause();
    st.scheduler.next(4608);
    assert.equal(window.__wublProbe.startupSkipped,1);
    const result=window.__wublProbe.finish();
    assert.equal(result.skipped,2);
    assert.equal(result.expectedReplies,1);
    assert.equal(result.drain.skipped,3);
    assert.equal(st.scheduler.next,next);

    st.skippedBlocks=4;
    installProbe(1);
    st.scheduler.next(5120);
    window.__wublProbe.pause();
    st.scheduler.next(5632);
    st.skippedBlocks++;
    assert.equal(window.__wublProbe.finish().drain.skipped,1);

    installProbe(1);
    window.__wublProbe.pause();
    assert.equal(window.__wublProbe.finish().drain.skipped,null);
  } finally {globalThis.window=previousWindow;}
});
