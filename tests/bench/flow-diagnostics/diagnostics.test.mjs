import assert from 'node:assert/strict';
import test from 'node:test';
import { distribution, planner, qualified, schedule } from './plan.mjs';
import { evidence, pairedCosts, verdict } from './compare.mjs';
import { syntheticDiagnostic } from './fixtures.mjs';

const plan = schedule();
const find = (series,arm,count = 64) => plan.find(r => r.series === series && r.arm === arm && r.count === count);
const hash = '1'.repeat(64);

test('the frozen schedule gives each count and treatment a distinct ID and exact reversed orders', () => {
  assert.deepEqual(schedule(), plan);
  assert.equal(plan.length, 127);
  assert.equal(new Set(plan.map(r => r.id)).size, plan.length);
  assert.deepEqual(plan[0].orders, ['AI','IA','AI','IA','AI','IA']);
  const blocks = Object.groupBy(plan.slice(1), r => r.block);
  for (const [name, tokens] of Object.entries({
    'transport-1':'ABCDIp', 'dsp-1':'ADI', 'launch-16':'ABCDEFIWM',
    'restricted-16':'DEIWew', 'restricted-64':'DEIWew', 'memory-64':'ABCDEFIWMaipqxy',
  })) {
    const rounds = Object.values(Object.groupBy(blocks[name], r => r.round));
    assert.equal(rounds.length, name.endsWith('-1') ? 6 : 2);
    const orders = rounds.map(round => round.map(r => r.token).join(''));
    assert.equal(new Set(orders).size, rounds.length);
    for (const [i, order] of orders.entries()) {
      assert.deepEqual([...order].sort(), [...tokens].sort());
      if (i % 2) assert.equal(order, [...orders[i-1]].reverse().join(''));
    }
  }
  for (const series of ['plain','boundary']) assert.equal(find(series,'I').distVariant,'plain');
  assert.equal(find('observed','A').distVariant,'measured');
});

test('both 16-guest admissions must qualify the exact variant before 64', () => {
  const high = find('restricted','W');
  const rows = plan.filter(s => s.count === 16).map(s => ({ ...s, status:'ok' }));
  assert.ok(qualified(high, rows));
  rows.find(s => s.series === 'restricted' && s.arm === 'W').status = 'failed';
  assert.equal(qualified(high, rows), false);
  assert.ok(qualified(find('pinned','W'), rows));
  assert.ok(qualified(find('restricted','E'), rows));
  assert.ok(qualified(find('memory','W'), []));
});

test('planner must preserve all three scores, six paired setup and work intervals, and each Rust call', async () => {
  const times = { baseline:[8,3,7,9,5,4], feature:[2,7,4,3,9,1] };
  const traces = [[16,1,0],[16,512,2048],[2048,1,0]].map(([notes,regions,points]) => ({
    ...times, setupMs:times, tracks:64, blocks:1000, wasmPlans:1000, sha:hash, notes,regions,points,
  }));
  const run = async (node,args,opts) => {
    assert.equal(node, process.execPath);
    assert.deepEqual(args.slice(1), ['/A','/I']);
    assert.equal(opts.env.TRIALS,'6');
    return { stdout:traces.map(t => JSON.stringify(t)).join('\n') };
  };
  const call = () => planner({ A:{root:'/A'}, I:{root:'/I'} },new AbortController().signal,run);
  const measured = await call();
  const views = evidence({ series:'planner', status:'ok', ...measured });
  assert.equal(views.length, 3);
  assert.deepEqual(views[1].deltaMs, [-6,4,-3,-6,4,-3]);
  assert.deepEqual(distribution(times.baseline), { count:6,p50:5,p95:9,p99:9,max:9 });
  assert.equal(distribution([]), null);
  assert.throws(() => distribution([5, NaN]));
  traces[2].wasmPlans--;
  await assert.rejects(call, /Missing planner/);
});

function memory(arm,series = 'memory') {
  return syntheticDiagnostic(find(series,arm));
}

test('every positive synthetic archive row carries the registered verdict and a comparable control', () => {
  const rows = plan.map(spec => syntheticDiagnostic(spec));
  assert.ok(rows.every(r => r.status === 'ok'));
  assert.ok(pairedCosts(rows.flatMap(evidence)).every(p => p.comparable));
});

test('GPU roles must remain unique through the dump, with overlapping counters reported separately', () => {
  const row = memory('I');
  const [steady] = evidence(row);
  assert.equal(steady.costs.peakGpuFootprintMiB, 100);
  assert.equal(steady.costs.ioAcceleratorNonpurgeable, 15);
  assert.equal(steady.costs.ioAcceleratorResident, 11);
  assert.equal(steady.costs.ioSurfaceNonpurgeable, 21);
  assert.equal(steady.costs.ioAcceleratorVirtual, null);
  const [churn] = evidence({ ...row, afterDump:{ rows:[] } });
  assert.equal(churn.costs.ioSurfaceNonpurgeable, undefined);
  row.trace.complete = false;
  assert.equal(evidence(row)[0].costs.ioAcceleratorResident, null);
  assert.equal(evidence(row)[0].costs.observedGCP99, null);
  assert.equal(verdict(row).status, 'partial');
});

test('incomplete membership, skew, partial observation, and silent work cannot masquerade as savings', () => {
  const row = memory('I');
  assert.equal(verdict(row).status,'ok');
  row.accounting.window.strict = false;
  row.accounting.window.mainQualified = false;
  row.accounting.window.memoryQualified = false;
  const [view] = evidence(row);
  assert.equal(view.costs.strictCpuPct, null);
  assert.equal(view.costs.mainThreadPct, null);
  assert.equal(view.costs.peakFootprintMiB, null);
  assert.equal(view.costs.cpuPct, 100*42000/34000);
  row.accounting.window.wallMs += 15;
  assert.equal(evidence(row)[0].costs.cpuPct, null);
  row.trace = null;
  assert.equal(verdict(row).gaps.length, 4);
  row.result.peak = 0;
  row.result.lost = 1;
  row.records[0].audio.horizon = null;
  row.pageErrors = 1;
  row.observation.consumedFrames--;
  assert.equal(verdict(row).issues.length, 5);
  assert.deepEqual(evidence({ status:'interrupted' }), []);
});

test('plain controls reject numeric quality reductions, adaptive settings and unknown skips', () => {
  for (const change of [{reduced:1}, {adaptive:true}, {horizon:null}]) {
    const row = memory('I','plain');
    Object.assign(row.records[2].audio, change);
    assert.deepEqual(verdict(row).issues, ['changed playback policy']);
  }
  const row = memory('A','boundary');
  row.result.skipped = null;
  assert.deepEqual(verdict(row).issues, ['unhealthy playback']);
});

test('all observer contrasts are within-arm, and unmatched or differently placed frames have no paired delta', () => {
  const rows = ['memory','observed','plain','boundary'].map(s => memory('I',s));
  const baseline = memory('A');
  rows.push(baseline);
  const pairs = () => pairedCosts(rows.flatMap(evidence));
  const primary = () => pairs().find(p => p.series === 'memory' && p.control === 'A' && p.candidate === 'I');
  const profile = () => pairs().find(p => p.control === 'I-observed');
  assert.equal(pairs().filter(p => p.comparable && p.scope === 'observer').length,3);
  assert.ok(primary().comparable && profile().comparable);
  rows[0].accounting.window.mainMs++;
  assert.deepEqual(profile().increased, ['mainThreadPct']);
  rows[1].graph.workers = ['worker'];
  assert.equal(profile().comparable,false);
  rows[0].observation.pcm.sha256 = 'different';
  assert.equal(primary().delta.cpuPct,null);
  assert.equal(primary().reason,'different startup PCM');
  rows.pop();
  assert.equal(primary().reason, 'missing or failed observation');
  assert.equal(verdict(rows[2]).status,'ok');
  rows[2].records[1].audio.frame = 0;
  assert.equal(verdict(rows[2]).status,'failed');
});

test('DSP direct controls are unique by arm and the packed transport needs the same pin and version', () => {
  const point = (series,arm,elapsedMs) => {
    const stats = distribution([1,3]);
    const obs = { elapsedMs, direct:false, pcm:hash, latencyMs:stats, receiptLatencyMs:stats };
    return {
      ...find(series,arm,1), status:'ok', clockStepMs:0.1, kernel:hash, driverHash:hash, allReadyMs:10, artifact:{ sha256:hash },
      observations:series === 'dsp' ? [obs,{ ...obs,direct:true,elapsedMs:elapsedMs/10 }] : [obs], version:'1',
    };
  };
  const rows = [point('dsp','A',5),point('dsp','I',10),point('transport','I',15),point('packed','I',18)];
  const pairs = () => pairedCosts(rows.flatMap(evidence),rows).filter(p => p.control.includes('-'));
  assert.deepEqual(pairs().map(p => p.delta.elapsedMs),[4.5,9,-3]);
  const last = () => pairs().at(-1);
  assert.ok(last().unresolved.includes('p99') && !last().unresolved.includes('elapsedMs'));
  rows[2].artifact.sha256 = 'different';
  assert.equal(last().reason, 'different artifact');
  rows[3].driverHash = 'different';
  assert.equal(last().reason,'different score or PCM');
  rows[3].version = '2';
  assert.equal(last().reason,'different runtime');
  rows[2].issues = ['problem'];
  assert.equal(last().reason,'unqualified observation');
});
