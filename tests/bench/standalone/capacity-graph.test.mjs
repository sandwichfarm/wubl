import assert from 'node:assert/strict';
import test from 'node:test';
import { GraphRecorder } from './capacity-graph.mjs';
import { compressColumns, expandColumns, expandGraph, packGraph } from './capacity-columns.mjs';

function environment() {
  let now = 100;
  const calls = [];
  const devices = new Map();
  for (const [id, slot] of [['fx',1],['source',0]]) {
    devices.set(id, {
      info:{ instanceId:id, kind:id, slot, track:3, status:'streaming' },
      outstanding:0, handle:{ __benchChannel:'local-'+id },
    });
  }
  const studio = { devices, plan:{ direct:{3:true} }, audibleFrame:256, ctx:{currentTime:0.01},
    xruns:0, lostBlocks:0, skippedBlocks:0, scheduler:{frontier:1024}, jobs:new Set() };
  return {
    __flowTrial:{count:2, seconds:1}, __wubl:{studio}, calls, Date,
    __wublRelay:{begin:()=>calls.push('begin'), end:()=>calls.push('end'), snapshot:()=>({ balance:7 })},
    performance:{timeOrigin:1, now:() => now+=0.125},
  };
}

function block(recorder, t0, options = {}) {
  recorder.plan({ playing:true, frames:512, t0, notes:[[{ kind:'on' }], [], undefined], ...options },
    recorder.env.__wubl.studio);
}

function render(recorder, id, t0) {
  const session = recorder.env.__wubl.studio.devices.get(id);
  recorder.slot(session, t0, 32);
  recorder.port(session.handle.__benchChannel, t0, 2);
  recorder.slot(session, t0, 1);
  recorder.port(session.handle.__benchChannel, t0, 4);
  recorder.slot(session, t0, 8);
  recorder.slot(session, t0, 16);
}

test('captures actual posts by immutable channel and commits by owner, independently of admission order', () => {
  const env = environment(), recorder = new GraphRecorder(env);
  const identity = recorder.columns;
  render(recorder, 'source', 512);
  block(recorder, 512);
  assert.equal(recorder.length,0);
  assert.equal(recorder.mark('play').frame,256);
  recorder.press();
  block(recorder, 512, { playing:false });
  assert.equal(recorder.length,0);
  recorder.failure(512,'expired');
  render(recorder,'source',512);
  assert.equal(recorder.offPlan,6);
  block(recorder,1024);
  render(recorder,'source',1024);
  assert.equal(identity.commit[0],0);
  recorder.mark('steady-start');
  render(recorder,'fx',1024);
  recorder.submit(3,1024);
  assert.equal(recorder.columns,identity);
  assert.ok(identity.submit[0] >= identity.commit[0]);
  const end = recorder.mark('steady-end');
  assert.equal(end.clockStepMs,.125);
  assert.equal(end.activeJobs,0);
  for (const key of ['admitted','posted','arrived','committed']) assert.equal(end[key],2);
  recorder.mark('drain-end');
  block(recorder,1536);
  assert.deepEqual(env.calls,['begin','end']);
  assert.throws(() => recorder.mark('steady-start'),/Duplicate/);
  const packed = packGraph(recorder.freeze());
  const g = expandGraph(JSON.parse(JSON.stringify(packed)));
  assert.equal(g.length,1);
  assert.equal(g.firstFrame,1024);
  const {attempt,post,admission,arrival,validated,submit} = g.firstStages;
  const moments = [g.pressedAt,g.columns.dispatch[0],attempt,post,admission,arrival,validated,g.firstAccepted,submit];
  assert.ok(moments.every((value,i) => !i || moments[i-1]<value));
  assert.equal(submit < g.columns.submit[0], true);
  assert.deepEqual(g.roster.map(s => s.id),['source','fx']);
  assert.deepEqual([...g.columns.stages],[63,63]);
  assert.deepEqual([...g.columns.submitted],[8,0,0]);
  assert.equal(g.columns.notes[0],1);
  assert.equal(g.columns.cursor[0],480);
  assert.equal(g.relay.balance,7);
  packed.columns.commit.sha256 = 'f'.repeat(64);
  assert.throws(() => expandGraph(packed));
});

test('rejects duplicate channels or admission with missing owners or impossible sizes', () => {
  const env = environment(), { devices } = env.__wubl.studio;
  devices.get('fx').handle.__benchChannel = 'local-source';
  assert.throws(() => new GraphRecorder(env), /repeated/);
  devices.delete('source');
  assert.throws(() => new GraphRecorder(env), /Missing device/);
  env.__flowTrial.count = 129;
  assert.throws(() => new GraphRecorder(env), /Oversize/);
  assert.throws(() => compressColumns({ x:new Int16Array() }));
  assert.throws(() => expandColumns({x:{type:'toString'}}));
  assert.throws(() => expandColumns({x:{type:'u32', length:2**30}}));
});

test('wrong ownership, generation, retries, expiry, holes and duplicate receipt cannot qualify', () => {
  const env = environment(), studio = env.__wubl.studio;
  studio.ctx = null;
  env.performance.now = () => 1;
  const recorder = new GraphRecorder(env);
  assert.equal(recorder.mark('play').clockStepMs,null);
  block(recorder,1024);
  block(recorder,1024);
  block(recorder,1025);
  block(recorder,2048);
  block(recorder,1536);
  block(recorder,3072);
  studio.devices.get('source').quality = {reduced:true};
  recorder.slot(studio.devices.get('source'),1024,1);
  assert.equal(recorder.columns.stages[0],65);
  recorder.slot({},1024,1);
  recorder.port('old-channel',1024,4);
  recorder.port('local-fx',1024,2);
  recorder.port('local-fx',1024,2);
  recorder.submit(4,1024);
  recorder.submit(3,1024);
  recorder.submit(3,1024);
  recorder.submit(3,2560);
  recorder.failure(1024,'expired');
  recorder.failure(1024,'cancelled');
  assert.deepEqual(recorder.failures,{ stale:4, duplicate:3, timeout:1, cancelled:1, overflow:1, rejected:0 });
  assert.equal(recorder.columns.failures[0],15);
  assert.equal(recorder.columns.cursor[0],-1);
  assert.equal(recorder.columns.planned[3],0);
  const capture = recorder.freeze();
  capture.roster[0].id = capture.roster[1].id;
  assert.throws(() => packGraph(capture));
});

test('preserves empty capture, signed zero, noninteger timestamps and typed array subranges exactly', () => {
  const env = environment();
  const g = expandGraph(packGraph(new GraphRecorder(env).freeze()));
  assert.equal(g.columns.submitted.length,0);
  const values = Float64Array.of(9,-0,NaN,Math.PI,0,7).subarray(1,5);
  const packed = compressColumns({ times:values });
  const result = expandColumns(packed);
  assert.deepEqual(result.times,values);
  assert.equal(result.times.byteLength,32);
  packed.times.length = 5;
  assert.throws(() => expandColumns(packed));
});
