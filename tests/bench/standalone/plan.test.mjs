import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { repo } from './manifest.mjs';
import assert from 'node:assert/strict';
import { command, schedule, budgets, totalMinutes, counts, artifactArm, settings } from './plan.mjs';
import { machine, powerSnapshot, busyPct } from './machine.mjs';
import { argumentsFor, main } from './run.mjs';

const builds = Object.fromEntries([...('ABCD')].map(arm =>
  [arm, { dist:'/dist-'+arm, desktop:'/bundle-'+arm }]));

test('the fixed matrix balances every target, arm and order', async () => {
  const {jobs} = await main([]);
  assert.equal(new Set(jobs.map(x => x.id)).size, 248);
  assert.equal(totalMinutes, 300);
  assert.deepEqual(budgets, { capacity:95, workload:105, acid:20, starts:30, diagnostics:35, reserve:15 });
  assert.deepEqual(settings, {sampleRate:48000,channels:2,format:'Float32',frames:512,throttle:1});
  assert.equal(schedule('acid')[0].trials,60);
  assert.deepEqual((await main(['--only','workload'])).jobs,schedule('workload'));
  const arms = rows => rows.map(x => x.arm).join('');
  for (const target of ['browser','desktop']) {
    const capacity = schedule('capacity').filter(job => job.target === target);
    assert.equal(capacity.length, 96);
    for (const [i,order] of ['ABCDEF','FEDCBA','DEFABC','CBAFED'].entries()) {
      const round = capacity.filter(x => x.trial === i+1);
      assert.equal(round[0].count, counts[i]);
      for (const n of counts) assert.equal(arms(round.filter(x => x.count === n)),order);
    }
    for (const kind of ['workload','startup','input']) {
      const trials = jobs.filter(x => x.target === target && x.kind === kind);
      assert.equal(arms(trials),target === 'browser' ? 'ACDDCACAD' : 'DCAACDDAC');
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
    assert.equal(env.DIST,builds[artifactArm(job.arm ?? 'D')].dist);
    if (job.kind === 'acid') continue;
    assert.equal(env.WUBL_BENCH_DIR,job.target === 'desktop' ? builds[artifactArm(job.arm)].desktop : undefined);
    assert.equal(env.TRIAL, String(job.trial));
    if (job.kind === 'capacity') {
      assert.deepEqual(args.slice(1),[String(job.count),'1','15','lock']);
      assert.equal(env.LAYOUT,'acid');
    } else if (job.kind === 'input') {
      assert.equal(env.TARGET,job.target === 'browser' ? 'web' : 'desktop');
      assert.deepEqual([env.WARMUP_MS,env.PROBES,env.MODE,env.TRIAL_START],['14000','12','control',env.TRIAL]);
    } else {
      assert.deepEqual([env.MODE,env.CAPTURE_FLOW,env.WORKLOAD_MODULES],['adaptive','1','64']);
      const recipe = [env.WORKLOAD_START,env.DURATION_SEC,env.WORKLOAD_CPU_AFTER];
      assert.deepEqual(recipe, job.kind === 'workload' ? ['settled','300','15'] : ['immediate','24',undefined]);
    }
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
