import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { rmSync, writeFileSync } from 'node:fs';
import { schedule } from './plan.mjs';
import { checkRaw, sha } from './manifest.mjs';
import { summarize } from './report.mjs';
import { pairedDeltas } from './pairs.mjs';
import { detail } from './measurements.mjs';
import { evidenceFor } from './evidence.mjs';
import { deliveryIssues } from './delivery.mjs';
import { base, capacity, editing, fixture, manifest, web } from './matrix-fixtures.mjs';

test('the coverage table distinguishes unavailable or expired jobs from actual launches', t => {
  const {out,state,put} = fixture(t);
  const [a,b,c] = schedule('capacity');
  put(a,[capacity(a)]);
  state.attempts.push({job:b,dir:b.id,status:'unavailable'}, {job:c,dir:c.id,status:'incomplete'});
  const series = summarize(out,state).series.capacity;
  assert.equal(series.scheduled,320);
  assert.equal(series.attempted,1);
  assert.equal(series.verified,1);
  assert.equal(series.missing.length,317);
  assert.deepEqual(series.unverified.slice(0,2),[b.id,c.id]);
  assert.equal(series.complete,false);
});

test('strict capacity reports use semantic views without mutating raw evidence', t => {
  const {out,state,put} = fixture(t);
  for (const job of web('capacity','AD')) {
    if (job.count === 32 || job.count === 96) continue;
    const row = capacity(job);
    if (job.count === 64 && job.arm === 'D') row.clean = row.cleanFromStart = false;
    put(job,[row]);
    if (!row.clean) Object.assign(state.attempts.at(-1), { status:'failed', child:{code:1} });
  }
  const summary = summarize(out,state);
  const group = summary.capacity.AD.fromStart.find(entry => entry.scenario.channel === 'chromium');
  const d = group.arms.find(row => row.arm === 'D');
  assert.equal(d.highestTestedClean,16);
  assert.equal(d.firstHigherRepeatedDirty,64);
  assert.deepEqual(group.issues,[]);
  assert.equal(summary.rows.find(row => row.arm === 'D' && row.values).rawLayout,sha('D16'));
  const delta = summary.comparisons.find(r => r.pair === 'AD' && r.count === 16 && r.target === 'browser');
  assert.equal(delta.deltas.totalCpuPct.medianImprovementPct,15);
  assert.ok(delta.cpuThresholdOnly);
  assert.equal(delta.deltas.rssMiB.medianImprovement,0);
  assert.ok(!summary.complete);
});

test('missing receipts, masked windows, power interruptions and crashes never count as clean', t => {
  const {out,state,put} = fixture(t);
  for (const job of web('capacity','AD').filter(j => j.count === 16)) {
    const row = capacity(job);
    if (job.arm === 'D' && job.trial === 4) row.clockProof.phases.startup.counters.maskedClocks = 1;
    put(job,[row]);
  }
  const get = () => summarize(out,state).capacity.AD;
  const d = result => result.find(g => g.scenario.channel === 'chromium').arms.find(x => x.arm === 'D').highestTestedClean;
  assert.equal(d(get().steady),16);
  assert.equal(d(get().fromStart),null);
  const last = state.attempts.find(a => a.job.arm === 'D' && a.job.trial === 4);
  last.status = 'interrupted';
  assert.equal(d(get().steady),null);
  last.status = 'failed';
  rmSync(join(out,last.dir,'raw.jsonl'));
  assert.equal(d(get().steady),null);
  state.attempts.push(last);
  assert.throws(() => evidenceFor(out,state),/Duplicate/);
});

test('hash changes, lossy fallback and malformed rows are explicit evidence failures', t => {
  const {out,state,put} = fixture(t);
  const jobs = web('capacity','DEF').filter(j => j.count === 16);
  const row = capacity(jobs[0]);
  assert.throws(() => checkRaw(jobs[0],{...row,buildHash:'0'},manifest),/artifact/);
  put(jobs[0],[row]);
  for (const job of jobs.slice(1)) {
    const r = capacity(job);
    if (job.arm === 'D') r.layoutHash = sha('changed');
    if (job.arm === 'E') r.placements[0].encoding = 'i16b64';
    put(job,job.arm === 'F' ? [r,r] : [r]);
  }
  const records = evidenceFor(out,state);
  assert.ok(records.every(r => r.issue));
  assert.ok(records.some(r => r.issue.includes('Lossy')));
  assert.ok(records.some(r => r.issue.includes('one raw')));
});


test('editor and note evidence retain WAVs, masked startup and CPU continuity', t => {
  const {out,state,put} = fixture(t);
  for (const kind of ['workload','startup']) {
    for (const job of web(kind,'ACDI')) {
      const row = editing(job);
      if (job.arm === 'I' && job.trial === 1) {
        row.sustained.transitionTimings[0].js = 9;
        row.sustained.editor.jsOverBudget = 1;
      }
      put(job,[row]);
    }
  }
  for (const job of web('input','ACDI')) {
    put(job,[{...base(job),mode:'control',warmup:14000}]);
  }
  const summary = summarize(out,state);
  const measured = summary.rows.filter(row => row.values);
  assert.equal(measured.length,48,summary.rows.find(row => row.status === 'recorded' && row.issue)?.issue);
  const edit = measured.find(r => r.kind === 'workload');
  assert.equal(edit.values.totalCpuPct,100);
  assert.equal(edit.values.settledTotalCpuPct,100);
  assert.equal(edit.fromStart,'clean');
  assert.equal(measured.find(r => r.kind === 'startup').fromStart,'unverifiable');
  const matched = summary.comparisons.filter(c => c.matched);
  assert.ok(matched.every(c => c.wavMatches === 3 && c.pcmMatches === 3));
  assert.equal(matched.find(c => c.pair === 'AI' && c.kind === 'workload').deltas.secondFramesPerSec.medianImprovementPct,25);
  assert.equal(summary.criteria[0].throughput,'met');
  assert.equal(matched.find(c => c.kind === 'workload' && c.pair === 'AI').withinUiBudget,false);
  assert.equal(matched.find(c => c.kind === 'startup' && c.pair === 'AD').withinUiBudget,true);
  assert.ok(measured.find(r => r.kind === 'input').values.engineP99Ms > 0);
  assert.deepEqual([...new Set(matched.filter(c => c.kind === 'input').map(c => c.horizon))].sort(),['adaptive','lock']);
  const altered = structuredClone(measured);
  altered[0].version = 'other';
  altered[1].semanticLayout = 'changed';
  altered[2].outputRate = 44100;
  altered[4].experiment = {PROFILE:'1'};
  altered[5].accounting.flags = ['--changed'];
  const excluded = pairedDeltas(altered).flatMap(d => d.excluded);
  for (const reason of ['Layout differs','Runtime differs','Output differs','Experiment differs','Runtime flags differ']) {
    assert.ok(excluded.some(x => x.reason === reason),reason);
  }
});

test('a late first editor switch cannot disappear from the UI budget', t => {
  const {out,state,put} = fixture(t);
  const job = web('startup','I')[0];
  const row = editing(job);
  row.sustained.transitionTimings[0].js = 9;
  put(job,[row]);
  assert.match(evidenceFor(out,state)[0].issue,/Editor summary differs/);
});

test('worker scripts, lane identity, ingress and signed native consumption match the selected trial', t => {
  const {out,state,put} = fixture(t);
  const jobs = schedule('capacity').filter(job => job.trial === 1 && job.count === 64 && 'IPRM'.includes(job.arm));
  for (const job of jobs) put(job,[capacity(job)]);
  const records = evidenceFor(out,state);
  assert.deepEqual(records.filter(r => r.issue).map(r => r.issue),[]);
  assert.equal(records.find(r => r.job.arm === 'I').row.observation.placement.workers,4);
  const changed = structuredClone(state);
  changed.manifest.policy.pins = [sha('other')];
  const issues = evidenceFor(out,changed).filter(r => r.issue);
  assert.equal(issues.length,4);
  assert.match(issues[0].issue,/Unapproved/);
  const altered = structuredClone(state);
  altered.manifest.builds.I.stage.receipt.helper.signature = sha('other');
  const invalid = evidenceFor(out,altered).filter(r => r.issue);
  assert.equal(invalid.length,4);
  assert.match(invalid[0].issue,/Native helper/);
  const trials = records.map(detail).filter(r => r.target === 'browser');
  trials.find(r => r.arm === 'R').placement.indices.reverse();
  trials.find(r => r.arm === 'P').rawLayout = 'different';
  const excluded = pairedDeltas(trials).flatMap(d => d.excluded);
  assert.ok(excluded.some(r => r.reason === 'Route control changed placement'));
  assert.ok(excluded.some(r => r.reason === 'Control changed artifacts'));
});

test('missing process coverage withholds resource estimates while graph evidence is replayable', t => {
  const {out,state,put,seal} = fixture(t);
  const job = web('capacity','I')[0];
  const dir = put(job,[capacity(job)]);
  const attempt = state.attempts[0];
  rmSync(join(dir,'process.json'));
  seal(attempt);
  const row = detail(evidenceFor(out,state)[0]);
  assert.equal(row.steady,'clean');
  assert.equal(row.values.totalCpuPct,null);
  assert.equal(row.values.rssMiB,null);
  assert.ok(row.accounting.issue);
  writeFileSync(join(dir,'graph.json'),'{}');
  assert.match(evidenceFor(out,state)[0].issue,/changed/);
});

test('silent output remains a failed trial with its observed coverage, never a zero-cost result', t => {
  const {out,state,put} = fixture(t);
  const job = web('capacity','I').find(j => j.count === 96);
  put(job,[{...capacity(job),failed:true,invalid:['silent output'],streaming:0,peak:0}],'failed');
  const report = summarize(out,state);
  const row = report.rows.find(r => r.id === job.id);
  assert.equal(row.failure.graphVerified,true);
  assert.deepEqual(row.failure.invalid,['silent output']);
  assert.equal(row.values,undefined);
  assert.equal(report.failureCensus.find(r => r.arm==='I' && r.target==='browser').nextObservedFailure,96);
});

test('exact delivered-frame overlap includes both boundary straddlers and all stages', t => {
  const {out,state,put} = fixture(t);
  const job = web('sustained','I')[0];
  put(job,[capacity(job)]);
  const record = evidenceFor(out,state)[0];
  assert.ok(!record.issue,record.issue);
  const o = record.row.observation;
  assert.deepEqual(deliveryIssues(job,o),[]);
  o.pcm.independentChecks.reference = false;
  assert.deepEqual(deliveryIssues(job,o),['Unverified score']);
  o.pcm.independentChecks.reference = true;
  assert.equal(o.consumedFrames,14_400_000);
  o.stages.posted--;
  o.failures.rejected++;
  o.stageFrames.consumed--;
  const issues = deliveryIssues(job,o);
  assert.deepEqual(issues,['rejected','posted','consumed']);
  o.stages.planned = 1;
  o.coverageComplete = false;
  o.consumedFrames--;
  o.pcm.matched = false;
  assert.equal(deliveryIssues(job,o).length,6);
});

test('a self-consistent corrupted master and a legacy graph cannot prove a fixed score', t => {
  const {out,state,put} = fixture(t);
  const [old,dirty] = web('capacity','I');
  put(old,[capacity(old)],'recorded', record => { record.version = 1; });
  put(dirty,[capacity(dirty)],'recorded', record => { record.sink.master.sha256 = sha('wrong score'); });
  const [legacy,incorrect] = evidenceFor(out,state);
  assert.match(legacy.issue,/independent score/);
  assert.equal(incorrect.issue,undefined);
  assert.deepEqual(deliveryIssues(dirty,incorrect.row.observation),['Unverified score']);
});

test('fresh chains must observe every processor streaming once before readiness', t => {
  const {out,state,put} = fixture(t);
  const faults = [
    a => a.records.pop(), a => { a.records[0].reused = true; }, a => { a.records[0].attempts = 2; },
    a => { a.records[0].status = 'stopped'; }, a => { a.readyMs = null; }, a => { a.records[0].mounted = 161; },
    a => { a.records[0].streaming = 181; }, a => { a.records[0].streaming = null; },
  ];
  const jobs = [...web('sustained','I'),...web('capacity','I')];
  for (const [i,change] of faults.entries()) {
    const job = jobs[i];
    put(job,[capacity(job)],'recorded',record => change(record.admission));
  }
  for (const result of evidenceFor(out,state)) assert.match(result.issue,/startup|reused|readiness/);
});

test('interruption, malformed route, driver and graph evidence fail independently', t => {
  const {out,state,put} = fixture(t);
  const jobs = web('capacity','RI').filter(j => j.count === 32);
  for (const job of jobs) {
    const row = capacity(job);
    if (job.trial === 1) row.outputRate = null;
    if (job.trial === 2) row.placements[0].id = 'foreign';
    if (job.trial === 3) row.placements[0].pin.projection = 'wasm';
    put(job,[row],'recorded', record => { record.graph.relay.endpoints.local = 0; });
  }
  const records = evidenceFor(out,state);
  assert.equal(records.filter(r => r.issue).length,8);
  assert.ok(records.some(r => r.issue.includes('local')));
  assert.ok(records.some(r => r.issue.includes('Observer saw different')));
});
