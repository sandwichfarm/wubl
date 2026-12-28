import test from 'node:test';
import assert from 'node:assert/strict';
import { cpuDelta, endingCpu } from './lib.mjs';

const proc = (pid,type,cpu) => ({pid,type,cpu});
const a = { now:0, procs:[proc(0,'browser',1), proc(1,'renderer',2), proc(2,'renderer',1)] };
test('renderer CPU is the busiest individual process across a stable interval', () => {
  const b = { now:2000, procs:[proc(2,'renderer',1.5), proc(1,'renderer',3), proc(0,'browser',1.25)] };
  assert.deepEqual(cpuDelta(a,b), {
    complete:true, pct:87.5, per:{browser:12.5,renderer:75}, procs:3, joined:[],left:[], maxRendererMsPerSec:500,
  });
});
test('empty samples and unusable counters cannot be mistaken for an idle app', () => {
  const empty = { now:0, procs:[] };
  assert.equal(cpuDelta(empty,{...empty,now:2000}).complete,false);
  assert.equal(cpuDelta(a,a).complete,false);
  const old = {now:1,procs:[proc(0,'browser',2)]};
  for (const cpu of [1,Number.NaN]) {
    const current = {now:2,procs:[proc(0,'browser',cpu)]};
    assert.equal(cpuDelta(old,current).complete,false);
  }
  const reset = {now:2000,procs:[proc(0,'browser',1),proc(1,'renderer',1),proc(2,'renderer',8)]};
  assert.equal(cpuDelta(a,reset).complete,false);
  assert.equal(cpuDelta(old,{...old,now:2}).complete,true);
});
test('a replaced process makes a maximum renderer figure unavailable', () => {
  const b = { now:2000, procs:[proc(0,'browser',2),proc(3,'renderer',0.1),proc(1,'renderer',2.2)] };
  const sample = cpuDelta(a,b);
  assert.equal(sample.complete,false);
  assert.equal(sample.maxRendererMsPerSec,null);
  assert.deepEqual(sample.joined,['renderer']);
  assert.deepEqual(sample.left,['renderer']);
});

test('an optional later CPU interval accounts for its own process tree only',()=>{
  const later={now:15000,procs:[proc(0,'browser',2),proc(1,'renderer',5)]};
  const end={now:25000,procs:[proc(0,'browser',3),proc(1,'renderer',9)]};
  assert.equal(cpuDelta(a,end).complete,false);
  const window=endingCpu(a,later,end);
  assert.equal(window.complete,true);
  assert.equal(window.pct,50);
  assert.equal(window.offsetMs,later.now-a.now);
  assert.equal(window.durationMs,10000);
  assert.equal(endingCpu(a,later,{...end,procs:end.procs.slice(1)}).complete,false);
  assert.equal(endingCpu(a,later,{...end,now:later.now+4999}),null);
  assert.equal(endingCpu(a,a,end),null);
  assert.equal(endingCpu(a,null,end),null);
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
