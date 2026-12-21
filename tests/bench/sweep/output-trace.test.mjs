import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeOutput } from './output-trace.mjs';

const quantum=(dur,tid=21) => ({name:'RealtimeAudioDestinationHandler::Render',pid:1,tid,ph:'X',args:{frames:128},dur});
const callback=dur => ({name:'AudioDestination::Render',pid:1,tid:44,ph:'X',args:{frames:256},dur});

test('measures wall duration independently for graph quanta and device callbacks',()=>{
  const events=[quantum(3100),quantum(440),callback(3700),quantum(800),quantum(1400),callback(5600)];
  const r=summarizeOutput({events,partial:false},48000,512/48);
  assert.equal(r.complete,true);
  assert.equal(r.graph.calls,4);
  assert.equal(r.graph.overBudget,1);
  assert.equal(r.graph.elapsedMicros.p99,3100);
  assert.equal(r.output.overBudget,1);
  assert.ok(r.output.marginP05Micros<0);
  assert.equal(r.output.calls,2);
  assert.deepEqual(r.output.bufferFrames,[256]);
});

test('does not certify missing, partial, unrelated or ambiguous traces',()=>{
  const valid=[quantum(190),callback(450)];
  const summarize=(events,partial=false)=>summarizeOutput({events,partial},48000,256/48);
  assert.equal(summarize([]).graph.overBudget,null);
  assert.equal(summarize(valid,true).complete,false);
  assert.equal(summarize([callback(30)]).complete,false);
  assert.equal(summarize(valid.concat(quantum(40,2))).complete,false);
  assert.equal(summarize([{...quantum(30),args:{}},callback(40)]).complete,false);
  assert.equal(summarizeOutput({events:valid},48000,8000).complete,false);
  assert.equal(summarizeOutput({events:valid},undefined,10).graph.overBudget,null);
});
