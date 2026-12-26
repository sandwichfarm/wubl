import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { graphFixture, writeGraphFixture } from './capacity-fixtures.mjs';
import { replayObservation } from './capacity-observation.mjs';
import { inspectInterval } from './capacity-coverage.mjs';
import { expandGraph } from './capacity-columns.mjs';
import { percentiles } from './capacity-windows.mjs';

const web = {arm:'A', count:16, kind:'capacity', target:'browser'};
const desktop = {...web,target:'desktop'};
const observe = (job, mutate, workerMode) => replayObservation(graphFixture(job, {mutate,workerMode}));

test('steady intervals split partial first and last guest blocks into exactly 5625 consumed quanta', t => {
  const dir = mkdtempSync(join(tmpdir(),'wubl-observation-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const row = writeGraphFixture(dir,web);
  assert.deepEqual(row,replayObservation(JSON.parse(readFileSync(join(dir,'graph.json'),'utf8'))));
  assert.deepEqual(row.flags,[]);
  assert.equal(row.cleanFromStart,true);
  assert.equal(row.firstResultMs,6);
  assert.equal(row.firstAudioMs,40);
  assert.equal(row.phases.steady.rows,1407);
  assert.equal(row.consumedFrames,720000);
  assert.equal(row.stageFrames.accepted,16*720000);
  assert.equal(row.stageFrames.consumed,8*720000);
  assert.equal(row.stages.submitted,1407*8);
  assert.equal(row.p99DispatchMs,2);
  assert.equal(row.p01HeadroomFrames,1280);
  assert.equal(row.minHeadroomFrames,1280);
  assert.deepEqual(row.phases.steady.enqueues,[[1280,1407*8]]);
  assert.ok(row.inventory['steady-start'].frames > 0);
  assert.equal(row.inventory.exactEnd.frame-row.inventory['steady-start'].frame,720000);
  assert.equal(row.inventory['steady-end'].frame,row.inventory.exactEnd.frame);
  assert.deepEqual(row.phases.steady.mix.activity,Array(8).fill(720000));
});

test('native read clock gives 28,125 complete blocks of steady audio even across a partial edge', () => {
  const o = observe({...desktop,kind:'sustained'});
  assert.deepEqual(o.flags,[]);
  assert.equal(o.consumedFrames,14400000);
  assert.equal(o.stageFrames.posted,14400000*16);
  assert.equal(o.phases.steady.rows,28126);
  assert.equal(o.cursorStepFrames,128);
  assert.equal(o.nominalFirstAudioMs,null);
  assert.equal(o.boundaryDeviationFrames,0);
  assert.equal(o.coverageComplete,true);
});

test('every ownership and timing failure survives reduction without dropping a broken row', () => {
  const o = observe(web,({graph:g,sink:s}) => {
    g.failures.timeout++;
    g.roster[0].binding = g.roster[1].binding;
    g.marks['steady-start'].degraded++;
    g.marks['drain-end'].lost++;
    g.columns.stages[200*16] = 32;
    g.columns.stages[200*16+1] = 7;
    g.columns.stages[200*16+2] = 15;
    g.columns.stages[200*16+3] |= 64;
    g.columns.failures[201] = 15;
    g.columns.planned[202] = 0;
    g.columns.submitted[203*3] = 0;
    g.columns.commit[204] = 0;
    g.columns.submit[205] = 0;
    s.columns.admission[206*8] = 3;
    s.columns.admission[206*8+1] = 0;
    s.columns.margin[207*8] = -128;
    s.columns.margin[208*8] = 2433;
    s.columns.quiet[830] = 1;
    s.columns.present[840*3] &= ~1;
    s.columns.expected[840*3] &= ~1;
    s.columns.direct[841*3] &= ~2;
    s.partial.push([842,4,50]);
    s.columns.generation[843]++;
    s.columns.signal.forEach((v,i,a) => { a[i] = v & ~4; });
  });
  assert.equal(o.cleanFromStart,false);
  assert.equal(o.coverageComplete,false);
  assert.equal(o.minHeadroomFrames,-128);
  assert.equal(o.actualLeadFrames,2433);
  assert.equal(o.consumedFrames,720000-2*128);
  assert.equal(o.stageFrames.consumed,8*720000-128-78);
  const phase = o.phases.steady;
  assert.equal(phase.quietQuanta,1);
  assert.equal(phase.unprimed,1);
  assert.equal(phase.partialLanes,1);
  assert.equal(phase.expectedMissing,1);
  assert.equal(phase.wrongRoute,1);
  assert.deepEqual(o.failures,{ rejected:3,silent:1,skipped:1,timeout:1,cancelled:1,stale:2,
    late:1,degraded:1,missing:16,duplicate:1 });
  for (const flag of ['graph-failure','binding','scheduler','degraded','generation','steady-failure',
    'steady-quiet','steady-mix','steady-incomplete','excess-lead','startup-pcm']) assert.ok(o.flags.includes(flag),flag);
});

test('captures exact unfilled first quantum even when grace suppresses every application counter', () => {
  const o = observe(desktop,({sink:s}) => {
    s.columns.present[0] = 0;
    s.columns.signal[0] = 0;
    s.columns.quiet[0] = 1;
    s.columns.first[0] = s.columns.last[0] = -1;
    s.columns.silent[0] = 128;
  });
  assert.equal(o.pcm.firstNonzero,128);
  assert.equal(o.pcm.leadingSilence,128);
  assert.equal(o.pcm.silentFrames,128);
  assert.equal(o.phases.startup.expectedMissing,8);
  assert.ok(o.flags.includes('startup-quiet'));
  assert.equal(o.coverageComplete,false);
  assert.equal(o.cleanFromStart,false);
  assert.equal(o.consumedFrames,720000);
});

test('timing and consumption require a complete ordered clock through the final drain boundary', () => {
  const lost = observe(desktop,({receipt,graph}) => { receipt.lastMs = graph.marks['drain-end'].pageMs - 1; });
  assert.equal(lost.coverageComplete,false);
  assert.ok(lost.flags.includes('clock-boundary'));
  const early = observe(web,({graph}) => { graph.marks['steady-end'].web.frame -= 4096; });
  assert.equal(early.boundaryDeviationFrames,-4096);
  assert.equal(early.coverageComplete,false);
  const coarse = observe(web,({graph}) => { graph.marks.play.web.skewMs = 11; });
  assert.ok(coarse.flags.includes('clock-unverified'));
  const frozen = observe(web,({graph}) => { graph.clockStepMs = null; });
  assert.equal(frozen.skewBoundMs,null);
  assert.equal(frozen.cleanFromStart,false);
  assert.throws(() => observe(web,({graph}) => { graph.marks['steady-end'].pageMs = 100; }), /reversed/);
  const late = observe(desktop,({sink}) => { sink.quanta -= 200; });
  assert.equal(late.coverageComplete,false);
  const raw = graphFixture(web);
  const graph = expandGraph(raw.graph);
  const bad = inspectInterval({graph},[graph.firstFrame-128,graph.firstFrame]);
  assert.equal(bad.failures.missing,1);
  assert.equal(bad.dispatch.p99,null);
});

test('worker qualification requires observed identities and policy-specific canonical indices', () => {
  const enabled = {...web,arm:'I',count:64};
  const trial = observe(enabled,undefined,'policy');
  assert.equal(trial.placement.qualified,true);
  assert.deepEqual(trial.placement.indices,[0,8,16,24]);
  assert.equal(observe(enabled,({admission}) => { admission.pins[2].index = 17; },'policy').placement.qualified,false);
  assert.equal(observe(enabled,({admission}) => { admission.pins[3].script = ''; },'policy').placement.qualified,false);
  assert.equal(observe({...enabled,count:32},undefined,'force-four').placement.qualified,true);
  assert.equal(observe({...enabled,count:16},undefined,'force-four').placement.qualified,false);
  const mixed = observe({...enabled,arm:'M'},undefined,'policy');
  assert.equal(mixed.placement.eligible,16);
  assert.equal(mixed.placement.workers,0);
  const relay = {...enabled,arm:'R'};
  assert.equal(observe(relay).placement.qualified,true);
  assert.equal(observe(relay,({graph}) => { graph.relay.pending++; }).placement.qualified,false);
  assert.equal(observe(relay,({graph}) => { graph.relay.returned--; }).placement.qualified,false);
  assert.equal(observe(enabled,({graph}) => { graph.relay.sent++; }).placement.qualified,false);
});

test('nearest rank preserves worst outliers and one-sample tails without rounding toward the median', () => {
  const values = Array.from({length:100},(_,i) => 100-i);
  assert.deepEqual(percentiles(values),{count:100,min:1,p01:1,p50:50,p95:95,p99:99,max:100});
  assert.equal(values[0],100);
});

test('sealed boundary inventories require every receipt and independently recorded Web and native cuts', () => {
  for (const job of [web,desktop]) {
    const raw = graphFixture(job);
    const replay = () => replayObservation(raw);
    assert.deepEqual(replay().flags,[]);
    const {edges} = raw.sink;
    edges.received--;
    assert.throws(replay);
    edges.received++;
    edges.cuts[1] += 1;
    assert.throws(replay);
    delete raw.sink.edges;
    assert.throws(replay,/Missing admission phase/);
  }
});
