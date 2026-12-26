import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchingExports,pathChecks,streamingThroughout,validMatrixExport} from './workload-checks.mjs';
import { syntheticExport } from '../acid-flow/test-inputs.mjs';

test('requested execution requires observed completions and placement',()=>{
  const request={runtimeWorker:true,sinkWorker:true};
  const route={sinkBlocks:100,sinkErrors:0,sinkWorkerFailures:0};
  const probe={route,expectedReplies:100,sinkStageRequests:200};
  const setup={trackCount:3,vocoders:[{track:1},{track:2}],loaded:[0,0,1,2,66,72].map(track=>({track}))};
  const ok=(change={},runtime='worker')=>pathChecks(request,{...probe,...change},runtime,setup).every(c=>c.ok);
  assert.ok(ok());
  assert.ok(!ok({route:{...route,sinkWorkerFailures:1}}));
  assert.ok(!ok({route:{...route,sinkBlocks:99}}));
  assert.ok(!ok({sinkStageRequests:199}));
  assert.ok(!ok({sinkStageRequests:600}));
  assert.ok(!ok({},'main'));
  assert.ok(!ok({expectedReplies:0,sinkStageRequests:0}));
  assert.deepEqual(pathChecks({runtimeWorker:false,sinkWorker:false},probe,'main',setup),[]);
});

test('matching export bytes require an unchanged identified source',()=>{
  const hash='a'.repeat(64), other='b'.repeat(64), wav={sha:hash};
  assert.equal(matchingExports(wav,wav,[hash,hash,hash]),true);
  assert.equal(matchingExports(wav,wav,[hash,other,hash]),false);
  assert.equal(matchingExports(wav,{sha:other},[hash,hash,hash]),false);
  assert.equal(matchingExports(wav,wav,[hash,hash]),false);
  assert.equal(matchingExports({}, {}, [hash,hash,hash]),false);
});

test('equal WAV hashes cannot certify a partial render, padding or an ambiguous timer',()=>{
  const valid = syntheticExport();
  assert.ok(validMatrixExport(valid));
  for (const change of [{ complete:false }, { frames:839224 }, { requestedFrames:839226 }, { bytes:3356948 },
    { productMs:Infinity }, { productMs:-12 }, { digestMs:-1 }, { elapsedMs:100 }, { pcmSha256:'' },
    { sha:'f'.repeat(64) }, { channels:1 }, { clipped:1 }, { rms:NaN }, { peak:0 }]) {
    assert.equal(validMatrixExport({ ...valid, ...change }), false);
  }
});

test('the configured modules must stay present and streaming through the last observation',()=>{
  const one={id:'a',kind:'poly',status:'streaming',track:0,slot:0};
  const two={...one,id:'b',kind:'fx-saturate',slot:1};
  const loaded=[one,two], snapshots=[{statuses:{streaming:2}}];
  const check=(final, samples=snapshots)=>streamingThroughout(loaded,samples,final);
  assert.ok(check([two,one]));
  assert.equal(check([one,{...two,status:'stopped'}]),false);
  assert.equal(check([one,{...two,id:'another'}]),false);
  assert.equal(check([one,{...two,slot:2}]),false);
  assert.equal(check([one,one]),false);
  assert.equal(check([one]),false);
  assert.equal(check(loaded,[]),false);
  assert.equal(check(loaded,[...snapshots,{statuses:{streaming:1}}]),false);
  assert.equal(check(loaded,[{statuses:{streaming:1,starved:1}},...snapshots]),false);
});
