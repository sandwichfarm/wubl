import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closePlayback, markedExport, observePlayback } from './workload-observation.mjs';

function environment(...failures) {
  const events = [], page = {};
  function record(phase) {
    events.push(phase);
    if (failures.includes(phase)) throw Error(phase);
  }
  const session = {
    page, mark:record,
    async close(){ assert.equal(this.page,page); record('closed'); },
  };
  const requireSession = received => assert.equal(received,session);
  const adapter = {
    setupObservation(s,opts) { requireSession(s); record('mounted-'+opts.fixture); },
    startObservation(s) { requireSession(s); record('armed'); },
    boundary(s,phase) { requireSession(s); record(phase); },
    endObservation(s) { requireSession(s); record('reduced'); },
    finishObservation(s) { requireSession(s); record('sealed'); return {sealed:true}; },
    abandonedObservation(s,reason) { requireSession(s); record('abandoned-'+reason); },
  };
  const capture = p => { assert.equal(p,page); record('export'); return 'validated'; };
  return {events,session,adapter,capture};
}

test('the recorder arms before Play, drains before exports and seals after native close', async () => {
  const {events,session,adapter,capture} = environment();
  const observation = await observePlayback(session,{fixture:'workload'},adapter);
  assert.equal(observation.active(),false);
  await observation.admitted();
  events.push('grace');
  await observation.play();
  assert.equal(observation.active(),true);
  await observation.steadyStart();
  await observation.steadyEnd();
  await observation.drain();
  assert.equal(observation.active(),false);
  for (const n of [1,2]) assert.equal(await markedExport(session,n,capture),'validated');
  const row = {};
  await closePlayback(session,observation,row);
  assert.deepEqual(row,{observation:{sealed:true}});
  assert.deepEqual(events,['mounted-workload','admitted','grace','armed','play','steady-start','steady-end',
    'drain-end','reduced','export-1-start','export','export-1-end','export-2-start','export','export-2-end',
    'closed','sealed']);
});

test('missing Play leaves an aborted native inventory without inventing a graph', async () => {
  const {events,session,adapter} = environment('armed');
  const observation = await observePlayback(session,{fixture:'input'},adapter);
  await observation.admitted();
  await assert.rejects(observation.play(),/armed/);
  const row = {failed:true,error:'arm failure'};
  await closePlayback(session,observation,row);
  assert.deepEqual(events,['mounted-input','admitted','armed','closed','abandoned-arm failure']);
  assert.equal(row.observation,undefined);
});

test('every cleanup failure survives an interrupted run and a failed export still closes the bracket', async () => {
  const {events,session,adapter,capture} = environment('reduced','closed','sealed','export');
  const observation = await observePlayback(session,{fixture:'input'},adapter);
  await observation.admitted();
  await observation.play();
  await assert.rejects(markedExport(session,1,capture),/export/);
  const row = {error:'original failure'};
  await closePlayback(session,observation,row);
  assert.equal(row.failed,true);
  assert.equal(row.error,'original failure');
  assert.deepEqual(row.recorderFailures.map(r=>r.phase), ['unfinished','close','observation']);
  assert.deepEqual(events.slice(-4),['export-1-end','reduced','closed','sealed']);
});

test('historical launches keep running without marks or a separate observer', async () => {
  const {session,capture,events} = environment();
  delete session.mark;
  await markedExport(session,1,capture);
  await closePlayback(session,null,{});
  await closePlayback(null,null,{});
  assert.deepEqual(events,['export','closed']);
});

test('the staged adapter registers once per new page before the project loads', async () => {
  const calls = [];
  const session = {page:{ evaluate(fn,args) { calls.push([fn.name,args.fixture,args.count]); return 123; } }};
  const options = {arm:'A', count:2, seconds:24, fixture:'input', workerMode:'main'};
  const observation = await observePlayback(session,options);
  assert.equal(observation.active(),false);
  assert.deepEqual(calls,[['configure','input',2]]);
  await assert.rejects(observePlayback(session,options));
});
