import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intervalStats, parseTrace, startProfile, TraceStreamParser } from './profile.mjs';

test('attributes nested and crossing intervals once', () => {
  const events = [
    {name:'RunTask',ts:0,dur:100}, {name:'FunctionCall',ts:10,dur:80},
    {name:'Layout',ts:20,dur:30}, {name:'Paint',ts:40,dur:20},
  ];
  const r = intervalStats(events,'ts','dur');
  assert.equal(r.total,100);
  assert.equal(Object.values(r.categories).reduce((a,b)=>a+b,0),100);
  assert.deepEqual(r.categories,{other:20,script:40,style:0,layout:20,paint:20,gc:0});
});

test('uses CPU timestamps, maps frame process, counts nested GC once, and leaves missing CPU unknown', () => {
  const meta = [
    {name:'process_name',pid:10,args:{name:'Renderer'}},
    {name:'thread_name',pid:10,tid:11,args:{name:'CrRendererMain'}},
    {name:'thread_name',pid:20,tid:21,args:{name:'AudioWorklet thread'}},
    {name:'TracingStartedInBrowser',args:{data:{frames:[{frame:'main',processId:10}]}}},
  ];
  const events = [...meta,
    {pid:10,tid:11,name:'RunTask',ph:'X',ts:0,dur:100000,tts:0,tdur:50000},
    {pid:10,tid:11,name:'FunctionCall',ph:'X',ts:10000,dur:60000,tts:5000,tdur:30000},
    {pid:10,tid:11,name:'MajorGC',ph:'B',ts:20000,tts:10000},
    {pid:10,tid:11,name:'V8.GCThing',ph:'X',ts:21000,dur:2000,tts:11000,tdur:1000},
    {pid:10,tid:11,name:'MajorGC',ph:'E',ts:30000,tts:15000},
    {pid:20,tid:21,name:'RunTask',ph:'X',ts:0,dur:50000},
  ];
  const r = parseTrace(events,'main',1);
  assert.equal(r.mainFramePid,10);
  const main=r.threads.find(t=>t.role==='main-renderer');
  assert.equal(main.cpuMsPerSec,50); assert.equal(main.activityWallMsPerSec,100);
  assert.equal(main.gcCount,1); assert.equal(main.gcWallMsPerSec,10);
  assert.equal(main.cpuCategoriesMsPerSec.gc,5);
  assert.equal(r.threads.find(t=>t.role==='audio-worklet').cpuMsPerSec,null);
  assert.equal(parseTrace(events,'unknown',1).threads.find(t=>t.tid===11).role,'renderer-main-unknown-frame');
});

test('streams trace and requests collection-aware allocation sampling', async () => {
  let listener, requested, detached=false;
  const events=[{name:'thread_name',pid:1,tid:2,args:{name:'CrRendererMain'}},{pid:1,tid:2,name:'RunTask',ph:'X',ts:0,dur:100,tts:0,tdur:50}];
  const cdp={on(event,fn){if(event==='Tracing.tracingComplete')listener=fn;},async detach(){detached=true;},async send(method,arg){
    if(method==='Page.getFrameTree')return {frameTree:{frame:{id:'f'}}};
    if(method==='HeapProfiler.startSampling'){requested=arg;return {};}
    if(method==='Tracing.end'){listener({stream:'s'});return {};}
    if(method==='IO.read')return {data:JSON.stringify({traceEvents:events}),eof:true};
    if(method==='HeapProfiler.stopSampling')return {profile:{head:{selfSize:100,children:[{selfSize:200,children:[]}]},samples:[{}]}};
    return {};
  }};
  const p=await startProfile({context:()=>({newCDPSession:async()=>cdp}),evaluate:async mark=>mark()});
  const out=await p.stop();
  assert.equal(requested.includeObjectsCollectedByMajorGC,true);
  assert.equal(out.allocations.sampledBytes,300);
  assert.equal(out.allocations.collectedObjectsIncluded,'requested-not-verified');
  assert.equal(out.trace.threads.length,1); assert.deepEqual(out.errors,[]); assert.ok(detached);
});


test('incrementally parses split JSON, escaped braces and a large first chunk', () => {
  const events=[{name:'thread_name',pid:1,tid:2,args:{name:'CrRendererMain'}},{name:'RunTask',pid:1,tid:2,ph:'X',ts:3,dur:10,args:{text:'brace } and \" quote'}},...Array.from({length:2000},(_,i)=>({name:'RunTask',pid:1,tid:2,ph:'X',ts:i,dur:10}))];
  const input=JSON.stringify({traceEvents:events});
  const p=new TraceStreamParser();
  p.push(input.slice(0,7)); p.push(input.slice(7,10000));
  for(let i=10000;i<input.length;i+=7)p.push(input.slice(i,i+7));
  assert.equal(p.events.length,events.length); assert.equal(p.events[1].name,'RunTask'); assert.equal(p.finished,true);
});

test('reports unavailable CDP without failing the benchmark', async () => {
  const p = await startProfile({context:()=>({newCDPSession:async()=>{throw new Error('unsupported');}})});
  const out = await p.stop();
  assert.equal(out.trace,null);
  assert.match(out.errors[0],/CDP unavailable/);
});
