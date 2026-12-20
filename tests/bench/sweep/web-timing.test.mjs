import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { startWebTiming } from './web-timing.mjs';

const context=(id,state='running',type='realtime')=>({contextId:id,contextState:state,contextType:type,sampleRate:48000,callbackBufferSize:128,renderQuantumSize:128});
const snapshot=(total,generation=1,over=0)=>({generation,present:true,state:'running',visibility:'visible',
  counters:{underrunEvents:over,underrunDuration:over*.01,totalDuration:total}});
function fixture({unavailable=false,stats=[snapshot(0),snapshot(2),snapshot(4),snapshot(6)]}={}) {
  const session=new EventEmitter();
  let time=0, pending, disabled=0, detached=0;
  session.send=async name=>{
    if(name==='WebAudio.enable' && unavailable) throw Error('unsupported domain');
    if(name==='WebAudio.disable') disabled++;
    if(name==='WebAudio.getRealtimeData') return {realtimeData:{currentTime:++time,renderCapacity:25,
      callbackIntervalMean:.0027,callbackIntervalVariance:.00001}};
  };
  session.detach=async()=>{detached++;};
  const timers={setTimeout(fn){pending=fn; return fn;},clearTimeout(fn){if(pending===fn) pending=undefined;}};
  const page={context:()=>({newCDPSession:async()=>session}),evaluate:async fn=>fn.name==='snapshotPage' ? stats.shift() ?? null : undefined};
  const tick=async()=>{const fn=pending; assert.ok(fn,'timer is scheduled'); pending=undefined; fn(); await new Promise(setImmediate);};
  return {page,session,timers,tick,counts:()=>({disabled,detached,pending:!!pending})};
}

test('collects independent startup, steady and drain diagnostics and cleans up',async()=>{
  const f=fixture(), monitor=await startWebTiming(f.page,{timers:f.timers});
  f.session.emit('WebAudio.contextCreated',{context:context('a')});
  await monitor.mark('startup'); await f.tick(); await f.tick();
  await monitor.mark('steady'); await f.tick(); await f.tick();
  await monitor.mark('drain'); await f.tick(); await f.tick();
  const result=await monitor.finish();
  assert.equal(result.cdpAvailable,true);
  assert.equal(result.phases.steady.cdp.complete,true);
  assert.equal(result.phases.steady.cdp.renderCapacityRaw.max,25);
  assert.equal(result.phases.steady.playbackStats.complete,true);
  assert.deepEqual(result.phases.steady.playbackStats.deltas,{underrunEvents:0,underrunDuration:0,totalDuration:2});
  assert.match(result.note,/zero is not proof/);
  assert.deepEqual(f.counts(),{disabled:1,detached:1,pending:false});
});

test('keeps pre-context, offline, suspended and multiple-context samples incomplete',async()=>{
  const f=fixture(), monitor=await startWebTiming(f.page,{timers:f.timers});
  await monitor.mark('startup'); await f.tick();
  f.session.emit('WebAudio.contextCreated',{context:context('offline','running','offline')});
  f.session.emit('WebAudio.contextCreated',{context:context('a','suspended')}); await f.tick();
  f.session.emit('WebAudio.contextChanged',{context:context('a')});
  f.session.emit('WebAudio.contextCreated',{context:context('b')}); await f.tick();
  const result=await monitor.finish();
  assert.equal(result.phases.startup.cdp.complete,false);
  assert.match(result.phases.startup.cdp.reasons.join(' '),/no realtime context/);
  assert.match(result.phases.startup.cdp.reasons.join(' '),/multiple realtime contexts/);
  assert.equal(result.phases.startup.cdp.renderCapacityRaw.max,null);
});

test('does not compare counters across context replacement or counter reset',async()=>{
  const f=fixture({stats:[snapshot(10,1,1),snapshot(1,2,0),snapshot(0,2,0)]});
  const monitor=await startWebTiming(f.page,{timers:f.timers});
  f.session.emit('WebAudio.contextCreated',{context:context('a')});
  await monitor.mark('startup'); await f.tick();
  f.session.emit('WebAudio.contextWillBeDestroyed',{contextId:'a'});
  f.session.emit('WebAudio.contextCreated',{context:context('b')}); await f.tick();
  await monitor.mark('steady'); await f.tick(); await f.tick();
  const result=await monitor.finish();
  assert.equal(result.phases.startup.playbackStats.complete,false);
  assert.equal(result.phases.startup.playbackStats.deltas,null);
  assert.equal(result.phases.startup.cdp.complete,false);
  assert.match(result.phases.steady.playbackStats.reasons.join(' '),/reset/);
});

test('falls back truthfully when CDP and playbackStats are unavailable',async()=>{
  const absent={generation:0,present:false,state:null,visibility:'hidden',counters:null};
  const f=fixture({unavailable:true,stats:[absent,absent]});
  const monitor=await startWebTiming(f.page,{timers:f.timers});
  await monitor.mark('startup'); await f.tick();
  const result=await monitor.finish();
  assert.equal(result.cdpAvailable,false);
  assert.equal(result.phases.startup.cdp.complete,false);
  assert.equal(result.phases.startup.playbackStats.complete,false);
  assert.equal(result.phases.startup.playbackStats.deltas,null);
  assert.match(result.errors.join(' '),/unsupported domain/);
  assert.deepEqual(f.counts(),{disabled:0,detached:1,pending:false});
});

test('requires ordered marks, avoids polling before the first mark and allows cleanup',async()=>{
  const f=fixture(), monitor=await startWebTiming(f.page,{timers:f.timers});
  assert.equal(f.counts().pending,false);
  await assert.rejects(monitor.mark('steady'),/order/);
  await monitor.mark('startup');
  await assert.rejects(monitor.mark('startup'),/order/);
  await monitor.cleanup(); await monitor.cleanup();
  assert.equal(f.counts().pending,false);
  await assert.rejects(monitor.finish(),/closed/);
});
