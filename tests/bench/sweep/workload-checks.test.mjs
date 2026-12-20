import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchingExports,pathChecks} from './workload-checks.mjs';

test('requested execution requires observed completions and placement',()=>{
  const request={runtimeWorker:true,sinkWorker:true};
  const route={sinkBlocks:100,sinkErrors:0,sinkWorkerFailures:0};
  assert.ok(pathChecks(request,route,'worker',100).every(c=>c.ok));
  assert.ok(pathChecks(request,{...route,sinkWorkerFailures:1},'worker',100).some(c=>!c.ok));
  assert.ok(pathChecks(request,{...route,sinkBlocks:99},'worker',100).some(c=>!c.ok));
  assert.ok(pathChecks(request,route,'main',100).some(c=>!c.ok));
  assert.ok(pathChecks(request,route,'worker',0).some(c=>!c.ok));
  assert.deepEqual(pathChecks({runtimeWorker:false,sinkWorker:false},null,'main',100),[]);
});

test('matching export bytes require an unchanged identified source',()=>{
  const hash='a'.repeat(64), other='b'.repeat(64), wav={sha:hash};
  assert.equal(matchingExports(wav,wav,[hash,hash,hash]),true);
  assert.equal(matchingExports(wav,wav,[hash,other,hash]),false);
  assert.equal(matchingExports(wav,{sha:other},[hash,hash,hash]),false);
  assert.equal(matchingExports(wav,wav,[hash,hash]),false);
  assert.equal(matchingExports({}, {}, [hash,hash,hash]),false);
});
