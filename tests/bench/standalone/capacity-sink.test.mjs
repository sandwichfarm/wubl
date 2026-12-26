import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createSink, outcomes } from './capacity-sink.mjs';
import { expandColumns } from './capacity-columns.mjs';
import { inspectMix, inspectSignal } from './capacity-signal.mjs';

const graph = { firstFrame:2048, length:190, roster:[{lane:0},{lane:0},{lane:35},{lane:70}] };
const gains = Float32Array.from({ length:146 }, () => 10**(-12/20));
const mask = [1,8,64];
const master = new Float32Array(256).fill(.25);

function event(i, options={}) {
  return {
    generation:2, consumedFrame:graph.firstFrame+128*i, frames:128, readMs:1+i*128/48,
    present:mask, direct:mask, expected:mask, signal:mask, master, masterGain:0.01,
    first:0, last:127, peak:.25, silent:0, queued:0, clips:0,
    callbackNs:350, observedNs:380, lost:0, dropped:0, queuedBefore:4,
    ...options,
  };
}

function submit(index, options={}) {
  return { generation:2, lane:0, startFrame:graph.firstFrame+index*512, frames:512,
    consumerCursor:graph.firstFrame+index*512-128, status:'accepted', ...options };
}

function expand(sink) {
  const data = sink.result();
  data.columns = expandColumns(data.columns);
  return data;
}

function control(consumer, consumedFrame) {
  consumer.gains({ generation:2, consumedFrame, values:gains });
}

test('sink preserves actual native receipts, cursor and independently hashed borrowed master', () => {
  const seen = [], sink = createSink({graph, native:true, onQuantum:q => seen.push(q.consumedFrame)});
  const hash = createHash('sha256');
  control(sink,graph.firstFrame-128);
  control(sink,graph.firstFrame);
  control(sink,graph.firstFrame+128);
  control(sink,graph.firstFrame+graph.length*512);
  sink.quantum(event(-1));
  for (let i=0; i<760; i++) {
    sink.quantum(event(i));
    if (i<750) hash.update(master);
  }
  sink.quantum(event(760));
  const result = expand(sink);
  assert.equal(result.gains.length,2);
  assert.equal(result.gains[0].consumedFrame,2048);
  assert.deepEqual(result.lanes,[0,35,70]);
  assert.equal(result.columns.callbackNs[756],350);
  assert.equal(result.columns.observedNs[756],380);
  assert.equal(result.columns.queuedBefore[0],4);
  assert.equal(seen.length,762);
  assert.equal(result.gaps,0);
  assert.equal(result.master.sha256,hash.digest('hex'));
  assert.equal(result.master.frames,96000);
  const proof = inspectSignal(result,'chains',graph.firstFrame+760*128);
  assert.equal(proof.matched,true);
  assert.deepEqual(proof.activeFramesByLane,[96000,96000,96000]);
});

test('out-of-range audition is excluded and unaligned, late, duplicate or wrong-generation admissions remain', () => {
  const sink = createSink({ graph });
  sink.admit(submit(-1));
  sink.admit(submit(190));
  sink.admit(submit(0,{lane:46}));
  sink.admit(submit(0,{frames:256}));
  sink.admit(submit(.5));
  sink.admit(submit(1,{status:'not-admitted'}));
  sink.admit(submit(1,{status:'replaced',consumerCursor:graph.firstFrame+640}));
  sink.admit(submit(1));
  sink.admit(submit(2,{lane:35,generation:3,status:'expired'}));
  const result = expand(sink);
  assert.equal(result.bad.length,4);
  assert.equal(result.incarnation,2);
  assert.equal(result.repeated.length,1);
  assert.equal(result.columns.admission[3],outcomes.indexOf('replaced'));
  assert.equal(result.columns.margin[3],-128);
  assert.equal(result.columns.admission[7],outcomes.indexOf('expired'));
  assert.deepEqual(result.changed,[[7,3]]);
});

test('sparse activity and per-channel clips retain exact partial spans and invalidate inconsistent masks', () => {
  const sink = createSink({ graph });
  control(sink,graph.firstFrame);
  const coverage = new Uint8Array(73);
  coverage[0] = 128;
  coverage[35] = 77;
  sink.quantum(event(0,{ coverage, quietUntil:3000, signalIntervals:[[35, 3, 0, 0, 0]],
    clipMasks:[[1,0,0,0],[0,0,0,0x80000000]], clips:2, peak:1.2 }));
  sink.quantum(event(1));
  const result = expand(sink);
  assert.deepEqual(result.partial,[[0,35,77]]);
  assert.equal(result.columns.quiet[0],1);
  const range = [graph.firstFrame,graph.firstFrame+256];
  const mix = inspectMix(result,true,range);
  assert.equal(mix.clips,2);
  assert.deepEqual(mix.activity,[256,130,256]);
  assert.equal(mix.valid,true);
  assert.equal(inspectSignal(result,'chains',range[1]).independentChecks.clips,false);
  result.columns.clipped[1] = 0;
  assert.equal(inspectMix(result,true,range).valid,false);
  result.columns.clipped = new Uint32Array(3);
  assert.equal(inspectMix(result,true,range).valid,false);
  result.columns.clipped = new Uint32Array(0);
  result.columns.clips[0] = 0;
  result.columns.activity.fill(0,2);
  assert.equal(inspectMix(result,true,range).valid,false);
});

test('silence is measured independently from missing samples and allowed only for a deliberate input warmup', () => {
  const sink = createSink({ graph });
  const zero = new Float32Array(256);
  control(sink,graph.firstFrame);
  for (let i=0; i<750; i++) sink.quantum(event(i,{signal:[0,0,0], first:-1, last:-1,
    master:zero, silent:128, peak:0 }));
  const result = expand(sink);
  const end = graph.firstFrame+96000;
  assert.equal(inspectSignal(result,'input',end).matched,true);
  assert.equal(inspectSignal(result,'chains',end).matched,false);
  assert.equal(inspectSignal(result,'workload',end).matched,false);
  result.gains.length = 0;
  assert.equal(inspectSignal(result,'input',end).matched,false);
});

test('a hole, inconsistent meter or non-finite master prevents signal verification', () => {
  const sink = createSink({ graph });
  const pcm = master.slice();
  pcm[4] = NaN;
  sink.quantum(event(1,{ master:pcm, first:1 }));
  sink.quantum(event(1));
  assert.throws(() => sink.quantum(event(2,{ readMs:NaN })));
  const result = expand(sink);
  assert.ok(result.gaps > 0);
  assert.equal(result.master.badSamples,2);
  assert.throws(() => createSink({graph:{...graph,roster:[{lane:73}]}}));
});

function edges() {
  const phase = n => ({pageMs:n,web:{ frame:1792,attempted:n }});
  return {play:phase(1),'steady-start':phase(2),'steady-end':phase(3),'drain-end':phase(4)};
}

test('sink distinguishes pre-roll, in-flight inventory and later dispatches that miss the final barrier', () => {
  for (const native of [true,false]) {
    const sink = createSink({native,graph:{...graph,marks:edges()}});
    for (let i=0; i<5; ++i) sink.admit(submit(i,{readMs:i}));
    sink.quantum(event(-3,{readMs:0}));
    sink.quantum(event(-2,{readMs:1,present:[0,0,0],signal:[0,0,0],quiet:true,
      first:-1,last:-1,silent:128,peak:0,master:null}));
    sink.quantum(event(-1,{readMs:2}));
    sink.quantum(event(0,{readMs:3}));
    const {columns:c,edges:cuts} = expand(sink);
    assert.deepEqual(cuts.leadIn,{quanta:2,noWrite:1,silent:128,quiet:1,firstSignal:1920,lastSignal:2047,peak:.25});
    assert.equal(cuts.received,5);
    assert.deepEqual([0,3,6,9,12].map(i=>c.phase[i]),[1,2,3,4,0]);
    assert.deepEqual([...c.afterDrain],[12,2,1,128]);
    assert.equal(c.admission[12],0);
  }
  const reversed = edges();
  reversed['steady-start'].pageMs = 0;
  assert.throws(() => createSink({native:true,graph:{...graph,marks:reversed}}));
});
