import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { allocation, profile } from './profile.mjs';
import { accumulator, beginTrace, roleHistory, summarizeTrace } from './trace.mjs';

const roles = new Map([[55,{ id:'p1',role:'GPU' }]]);
const bytes = value => ({ attrs:{ size:{ units:'bytes', value } } });
const gpuDump = { pid:55, args:{ dumps:{ allocators:{
  gpu:bytes('10'), 'gpu/angle/metal':bytes('0x30'), 'gpu/private-address':bytes('123'),
  'skia/gpu':bytes('invalid'), '/private/url':bytes('9'), malloc:bytes(100),
} } } };
const event = { pid:55, tid:22, name:'MinorGC', ph:'X', ts:1000, dur:250, args:{
  usedHeapSizeBefore:90, usedHeapSizeAfter:50, secret:'private-value',
} };

test('GC closure respects nested events, overlapping counters and identity boundaries', () => {
  const reader = accumulator(roles);
  const consume = e => reader.consume({ pid:55, tid:22, ...e });
  consume(gpuDump);
  consume({ name:'unrelated',ph:'X' });
  consume(event);
  consume({ name:'MajorGC', ph:'B', ts:0, args:{ usedHeapSizeBefore:100 } });
  consume({ name:'nested', ph:'B', ts:30 });
  consume({ ph:'E', ts:100 });
  consume({ name:'MajorGC', ph:'E', ts:3000, args:{ usedHeapSizeAfter:10 } });
  const result = reader.result();
  assert.deepEqual(result.counters, { p1:{ gpu:{ size:16 }, 'gpu/angle/metal':{ size:48 },malloc:{ size:100 } } });
  assert.equal(result.gcDurationMs.max, 3);
  assert.deepEqual(result.observedGC.map(g => g.after), [50,10]);
  assert.equal(result.unmatched, 0);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.equal(accumulator(new Map()).result().observedGC, null);
  consume({ args:{ dumps:{ allocators:{ gpu:bytes('20') } } } });
  assert.equal(reader.result().counters.p1.gpu.size,null);
});

test('truncated, malformed, missing and PID-reused events never become clean coverage', () => {
  const identities = roleHistory();
  identities.observe(roles);
  const reader = accumulator(identities.roles);
  identities.observe(new Map([[55,{ id:'p2', role:'GPU' }]]));
  reader.consume(event);
  reader.consume({ ...event,dur:-200 });
  reader.consume({ ...event,ph:'E' });
  reader.consume({ ...event,ph:'B' });
  for (let i=0; i<4097; i++) reader.consume(event);
  const result = reader.result();
  assert.equal(result.unmatched,1);
  assert.equal(result.malformed,2);
  assert.equal(result.unknown,1);
  assert.ok(result.truncated);
  assert.equal(result.observedGC[0].id,'unknown1');
  assert.equal(summarizeTrace([],0).complete,false);
});

test('allocation summaries discard stacks and report missing data as unknown', () => {
  const head = { selfSize:2, children:[{ selfSize:11, callFrame:'private' }] };
  assert.deepEqual(allocation({ head, samples:[{}] }), { interval:65536, bytes:13, nodes:2, samples:1 });
  assert.equal(allocation(null), null);
  assert.equal(allocation({ head:{ selfSize:-1 } }), null);
});

function protocol(end = { dataLossOccurred:false }, missing = []) {
  const cdp = new EventEmitter(), calls = [];
  cdp.send = async (method,params) => {
    calls.push(method);
    if (missing.includes(method)) throw Error('unsupported');
    if (method === 'Tracing.requestMemoryDump') {
      cdp.emit('Tracing.dataCollected', { value:[gpuDump] });
      return { success:true };
    }
    if (method === 'Tracing.end') {
      cdp.emit('Tracing.dataCollected', { value:[event] });
      cdp.emit('Tracing.tracingComplete',end);
    }
    if (method === 'Performance.getMetrics') return { metrics:[{ name:'ThreadTime', value:1 }] };
    if (method === 'HeapProfiler.stopSampling') return { profile:{ head:{ selfSize:123 } } };
    if (method === 'HeapProfiler.startSampling') assert.equal(params.samplingInterval,65536);
  };
  return { cdp, calls };
}

test('absent dataLossOccurred, unknown trace sources or an unsupported recorder invalidate GC', async () => {
  for (const [end, ids] of [[{},roles],[{dataLossOccurred:true},roles],[{dataLossOccurred:false},new Map()]]) {
    const { cdp } = protocol(end);
    const stop = await beginTrace(cdp,ids);
    const result = await stop(false);
    assert.equal(result.complete,false);
    assert.equal(cdp.listenerCount('Tracing.dataCollected'),0);
  }
  const { cdp } = protocol({},['Tracing.start']);
  const stop = await beginTrace(cdp, roles);
  assert.deepEqual(await stop(true),{ complete:false, enabled:false });
  assert.equal(cdp.eventNames().length,0);
});

function recording(t, series, missing) {
  const { cdp, calls } = protocol(undefined,missing);
  const marks = [], row = { series, count:64 };
  let elapsed = 0;
  const studio = { meters:{ master:[0.5,0.2] }, xruns:0, lostBlocks:0, skippedBlocks:0, audibleFrame:0, horizonLock:40 };
  const app = {
    devices:Array.from({ length:64 }, () => ({ status:'streaming' })),
    studio, playing:false, seek:at => assert.equal(at, 56*3840), togglePlay() { app.playing = !app.playing; },
  };
  globalThis.window = { __wubl:app };
  globalThis.__flowGraph = { press:() => calls.push('press') };
  t.after(() => { delete globalThis.window; delete globalThis.__flowGraph; });
  const session = {
    browser:{ newBrowserCDPSession:async () => cdp },
    page:{ evaluate:async fn => fn(), context:() => ({ newCDPSession:async () => cdp }) },
    mark:async name => marks.push(name), processRoles:() => roles,
  };
  const services = {
    now:() => elapsed, wait:async ms => { elapsed += ms; studio.audibleFrame += ms*48; },
    startObservation:async () => calls.push('arm'), endObservation:async () => calls.push('end'),
    boundary:(session,name) => session.mark(name),
  };
  return { calls, marks, session, ctx:{ row,services,signal:new AbortController().signal }, app };
}

test('four explicit trace windows are separate from steady playback and all sample times are retained', async t => {
  const { calls, marks, session, ctx, app } = recording(t,'memory');
  await profile(session,ctx);
  const { row } = ctx;
  assert.equal(app.playing,false);
  assert.equal(row.result.observedFrames,1632000);
  assert.equal(row.trace.complete,true);
  assert.equal(row.trace.observedMs,34000);
  assert.equal(row.trace.gcDurationMs.count,4);
  assert.equal(row.drainAtMs,34250);
  assert.equal(row.allocations.bytes,123);
  assert.ok(calls.indexOf('arm') < calls.indexOf('press'));
  assert.equal(calls.filter(s => s === 'Tracing.requestMemoryDump').length,1);
  assert.deepEqual(row.records.map(r => r.atMs),[0,8500,17000,25500,34000]);
  assert.deepEqual(marks,['play','steady-start','profile-start','profile-8500','profile-17000','profile-25500',
    'steady-end','profile-end','drain-end','profile-dump']);
});

test('observer controls never start the allocation or trace probes', async t => {
  for (const series of ['plain','boundary','observed']) {
    const { calls, session, ctx } = recording(t,series);
    await profile(session,ctx);
    assert.equal(calls.includes('arm'),series === 'observed');
    assert.equal(calls.includes('Tracing.start'),false);
    assert.equal(calls.includes('HeapProfiler.startSampling'),false);
    assert.ok(ctx.row.records.every(s => s.metrics === null));
  }
});

test('unavailable browser counters are null and capture continues independently', async t => {
  const { session, ctx } = recording(t,'memory',['HeapProfiler.startSampling','Performance.getMetrics','Tracing.requestMemoryDump']);
  await profile(session,ctx);
  assert.equal(ctx.row.allocations,null);
  assert.equal(ctx.row.records[2].metrics.ThreadTime,null);
  assert.equal(ctx.row.trace.memoryDump,null);
});
