import test from 'node:test';
import assert from 'node:assert/strict';
import { cpuDelta } from './lib.mjs';

const proc = (pid,type,cpu) => ({pid,type,cpu});
const a = { now:0, procs:[proc(0,'browser',1), proc(1,'renderer',2), proc(2,'renderer',1)] };
test('renderer CPU is the busiest individual process across a stable interval', () => {
  const b = { now:2000, procs:[proc(2,'renderer',1.5), proc(1,'renderer',3), proc(0,'browser',1.25)] };
  assert.deepEqual(cpuDelta(a,b), {
    complete:true, pct:87.5, per:{browser:12.5,renderer:75}, procs:3, joined:[],left:[], maxRendererMsPerSec:500,
  });
});
test('a replaced process makes a maximum renderer figure unavailable', () => {
  const b = { now:2000, procs:[proc(0,'browser',2),proc(3,'renderer',0.1),proc(1,'renderer',2.2)] };
  const sample = cpuDelta(a,b);
  assert.equal(sample.complete,false);
  assert.equal(sample.maxRendererMsPerSec,null);
  assert.deepEqual(sample.joined,['renderer']);
  assert.deepEqual(sample.left,['renderer']);
});

test('host counters keep app work separate from other activity across a complete interval',()=>{
  const start = {...a,host:{n:4,total:20000,idle:15000}};
  const end = {now:2000,host:{n:4,total:28000,idle:20000},
    procs:[proc(0,'browser',1),proc(1,'renderer',3),proc(2,'renderer',1)]};
  const result = cpuDelta(start,end);
  assert.equal(result.hostPct,150);
  assert.equal(result.pct,50);
  assert.equal(result.backgroundPct,100);
  assert.deepEqual(result.clock,{cores:4,totalMs:8000,idleMs:5000,wallMs:2000});
  assert.equal(cpuDelta(start,{...end,procs:end.procs.slice(1)}).backgroundPct,null);
  assert.equal(cpuDelta(start,{...end,host:start.host}).hostPct,undefined);
  assert.equal(cpuDelta(start,{...end,host:{...end.host,n:2}}).hostPct,undefined);
  assert.equal(cpuDelta(start,{...end,host:{...end.host,idle:30000}}).hostPct,undefined);
});
