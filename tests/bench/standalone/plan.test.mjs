import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { repo, sha } from './manifest.mjs';
import assert from 'node:assert/strict';
import { command, schedule, budgets, totalMinutes, counts, artifactArm, settings } from './plan.mjs';
import { machine, powerSnapshot, busyPct } from './machine.mjs';
import { argumentsFor, main } from './run.mjs';

const builds = Object.fromEntries([...('ABCDI')].map(arm =>
  [arm, { dist:'/dist-'+arm, desktop:'/bundle-'+arm, root:'/source-'+arm }]));

test('the fixed matrix balances every target, arm and order', async () => {
  const {jobs, rows, blocks, diagnostics} = await main([]);
  assert.equal(new Set(jobs.map(x => x.id)).size, 442);
  assert.equal(rows.length, 590);
  assert.equal(sha(JSON.stringify(rows)), 'e35ab32f4e02a53e770b0e5a49dd3a462255a7b738197e801206e49f3b43817d');
  assert.equal(blocks.length, 23);
  assert.equal(diagnostics.length, 127);
  assert.equal(totalMinutes, 600);
  assert.deepEqual(budgets, { capacity:145, placementRoute:20, editor:205, acid:35, sustained:135, diagnostics:45, reserve:15 });
  assert.deepEqual(settings, {sampleRate:48000,channels:2,format:'Float32',frames:512,throttle:1});
  assert.equal(schedule('acid')[0].trials,150);
  assert.deepEqual((await main(['--only','editor'])).jobs,schedule('editor'));
  for (const {orders, positions, precedence} of blocks) {
    assert.equal(new Set(orders).size, orders.length);
    for (let i=1; i<orders.length; i+=2) assert.equal(orders[i],[...orders[i-1]].reverse().join(''));
    for (const ranks of Object.values(positions)) assert.equal(ranks.reduce((a,b) => a+b),orders.length);
    for (const n of Object.values(precedence)) assert.ok(Math.abs(n-orders.length/2) <= .5);
  }
  for (const target of ['browser','desktop']) {
    const capacity = schedule('capacity').filter(job => job.target === target);
    assert.equal(capacity.length, 160);
    for (const i of counts.keys()) {
      const round = capacity.filter(x => x.trial === i+1);
      assert.equal(round[0].count, counts[i]);
      for (const n of counts) {
        const arms = round.filter(x => x.count === n).map(row => row.arm).sort().join('');
        assert.equal(arms, [32,64].includes(n) ? 'ABCDEFIMPRW' : 'ABCDEFIMW');
      }
    }
    for (const kind of ['workload','startup','input']) {
      const trials = jobs.filter(x => x.target === target && x.kind === kind);
      assert.equal(trials.length,kind === 'input' ? 24 : 12);
      assert.deepEqual([...new Set(trials.map(r => r.arm))].sort(),['A','C','D','I']);
    }
  }
});

test('all scheduled entry points parse before a measurement session starts', () => {
  const ctx = { builds, config:'/pilot.json', dir:'/out/session', deadline:1234, ambient:{} };
  const entries = new Set(schedule().map(job => command(job, ctx).args[0]));
  for (const entry of entries) {
    const result = spawnSync(process.execPath, ['--check', entry], { cwd:repo, encoding:'utf8' });
    assert.equal(result.status, 0, entry + '\n' + result.stderr);
  }
});

function checkWorkload(job, args, env) {
  if (job.kind === 'capacity' || job.kind === 'sustained') {
    const secs = job.kind === 'capacity' ? '15' : '300';
    assert.deepEqual(args.slice(1),[String(job.count),'1',secs,'lock']);
    assert.equal(env.FLOW_STEADY_MS,secs+'000');
    assert.equal(env.LAYOUT,'acid');
  } else if (job.kind === 'input') {
    assert.equal(env.HORIZON,job.horizon);
    assert.equal(env.TARGET,job.target === 'browser' ? 'web' : 'desktop');
    assert.deepEqual([env.WARMUP_MS,env.PROBES,env.MODE,env.TRIAL_START],['14000','12','control',env.TRIAL]);
  } else {
    assert.deepEqual([env.MODE,env.CAPTURE_FLOW,env.WORKLOAD_MODULES],['adaptive','1','64']);
    const recipe = [env.WORKLOAD_START,env.DURATION_SEC,env.WORKLOAD_CPU_AFTER];
    assert.deepEqual(recipe, job.kind === 'workload' ? ['settled','300','15'] : ['immediate','24',undefined]);
  }
}

test('each script uses one isolated dist, muted audio and only the declared settings', () => {
  const ambient = { PATH:'/bin', MODE:'fault', QUERY:'?sink=worker', WUBL_BENCH_HARDWARE:'1',
    WUBL_TEST_CLOCK:'0', WUBL_BENCH_EXECUTABLE:'untrusted', NODE_OPTIONS:'-r malware',
    FLOW_TOKENIZER_ROOT:'/tokenizer', WUBL_DSP:'unsafe', PROBES:'55' };
  const ctx = { builds, config:'/pilot.json', dir:'/out/session', deadline:1234, ambient };
  for (const job of schedule()) {
    const {args,env} = command(job, ctx);
    assert.equal(env.CHANNEL,'chromium');
    assert.equal(env.FLOW_DEADLINE_UNIX_MS,'1234');
    assert.equal(env.FLOW_TOKENIZER_ROOT, ambient.FLOW_TOKENIZER_ROOT);
    assert.equal(env.FLOW_MATRIX,'1');
    assert.equal(env.TEST_RUN_DIR,ctx.dir);
    assert.equal(env.WUBL_TEST_CLOCK,'1');
    assert.equal(env.WUBL_TEST_HIDDEN,'1');
    assert.equal(env.WUBL_BENCH_HARDWARE,'0');
    for (const key of ['WUBL_DSP','QUERY','WUBL_BENCH_EXECUTABLE','NODE_OPTIONS']) assert.ok(!(key in env));
    if (job.kind === 'diagnostics') {
      assert.deepEqual(args,['tests/bench/flow-diagnostics/run.mjs',ctx.config,'/out/session/diagnostics']);
      continue;
    }
    assert.equal(env.OUT,'/out/session/raw.jsonl');
    if (job.kind === 'acid') {
      assert.equal(env.FLOW_ACID_PLAN,ctx.dir + '/acid-plan.json');
      for (const id of 'ADI') {
        assert.equal(env['DIST_'+id],builds[id].dist);
        assert.equal(env['ROOT_'+id],builds[id].root);
      }
      continue;
    }
    assert.equal(env.DIST,builds[artifactArm(job.arm)].dist);
    assert.equal(env.FLOW_RELAY,job.arm === 'R' ? '1' : '0');
    const workers = command(job, {...ctx,policy:{workers:true}}).env.FLOW_WORKER_MODE;
    const other = job.arm === 'P' && job.count === 32 ? 'force-four' : 'main';
    assert.equal(workers, 'IRM'.includes(job.arm) ? 'policy' : other);
    assert.equal(env.FLOW_NATIVE_OBSERVER,job.target === 'desktop' ? ctx.dir+'/native' : undefined);
    assert.equal(env.WUBL_BENCH_DIR,job.target === 'desktop' ? builds[artifactArm(job.arm)].desktop : undefined);
    assert.equal(env.TRIAL, String(job.trial));
    checkWorkload(job,args,env);
  }
});

test('operator rejects impossible selections without starting a browser', () => {
  for (const args of [['--execute'],['--only','reserve'],['--check','--execute'],
    ['--pack','somewhere'],['--execute','--config','cfg'],['--replace','capacity'],['--runtime','inc']]) {
    assert.throws(() => argumentsFor(args));
  }
  assert.throws(() => artifactArm('G'));
  assert.throws(() => schedule('other'));
});

test('absent power counters and inconsistent CPU deltas are unknown', () => {
  const counters = { batt:"Now drawing from 'AC Power'", therm:'No thermal warning level has been recorded\nCPU_Speed_Limit = 100' };
  const sample = machine({ platform:'darwin', run:(_, args) => ({ status:0, stdout:counters[args[1]] }) });
  assert.equal(sample.power,'ac');
  assert.equal(sample.thermalWarnings,0);
  assert.deepEqual(sample.limits,['CPU_Speed_Limit = 100']);
  assert.equal(machine({ platform:'other' }).power,null);
  assert.equal(powerSnapshot(() => null).limits,null);
  counters.batt = "Now drawing from 'Battery Power'";
  counters.therm = 'Thermal warning';
  assert.equal(powerSnapshot(key => counters[key]).power,'battery');
  assert.equal(powerSnapshot(key => counters[key]).thermalWarnings,1);
  const point = (totalMs,busyMs) => ({cpu:{totalMs,busyMs}});
  assert.equal(busyPct(point(0,0),point(100,50)),50);
  assert.equal(busyPct(point(100,80),point(100,50)),null);
});
