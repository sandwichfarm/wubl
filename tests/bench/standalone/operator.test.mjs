import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { inspectBuilds, readJson, unavailable } from './manifest.mjs';
import { main } from './run.mjs';
import { schedule, revisions } from './plan.mjs';
import { openJournal, jobsFor, interval, locked, minute, startJournal, writeJson } from './journal.mjs';
import { execute, outcome } from './operator.mjs';
import { runChild, size } from './child.mjs';
import { spawnSync } from 'node:child_process';

function workspace(t) {
  const temp = mkdtempSync(join(tmpdir(), 'flow-operator-'));
  t.after(() => rmSync(temp,{recursive:true,force:true}));
  return temp;
}

function put(path, data) {
  mkdirSync(dirname(path), {recursive:true});
  writeFileSync(path,data);
}

function bundle(base, arm) {
  const dist = join(base, arm, 'dist');
  const desktop = join(base, arm, 'desktop');
  const revision = revisions[arm] ?? 'd'.repeat(40);
  const mac = process.platform === 'darwin';
  const resources = join(desktop, mac ? 'wubl.app/Contents/Resources' : 'resources');
  const executable = process.platform === 'win32' ? 'wubl.exe' : 'wubl';
  put(join(desktop,mac ? 'wubl.app/Contents/MacOS/wubl' : executable), 'same runtime');
  if (mac) put(join(desktop,'wubl.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'), 'same runtime');
  put(join(resources,process.platform === 'win32' ? 'wubl-audio.exe' : 'wubl-audio'), 'helper');
  for (const root of [dist,join(resources,'app/studio')]) {
    put(join(root,'index.html'), 'test '+arm);
    put(join(root,'code.wasm'), 'fixture');
  }
  return { dist, desktop, revision };
}

async function fixture(t) {
  const out = workspace(t);
  const builds = Object.fromEntries([...('ABCD')].map(arm => [arm,bundle(out,arm)]));
  const config = join(out,'config.json');
  writeJson(config, {builds});
  const manifest = await main(['--check','--config',config]);
  return { out, config, builds, manifest, signal:new AbortController().signal };
}

test('preflight captures both artifact digests and rejects wrong baseline or duplicated builds', async t => {
  const {builds,manifest} = await fixture(t);
  for (const {browser,desktop,transfer} of Object.values(manifest.builds)) {
    assert.equal(browser.buildHash,desktop.nativeBuildHash);
    assert.ok(transfer.gzipBytes && transfer.wasmBytes && transfer.files === 2);
    assert.equal(desktop.runtimeSampleFormat,'sample-v1');
  }
  assert.throws(() => inspectBuilds({ ...builds, D:{ ...builds.D, dist:builds.A.dist } }), /same dist/);
  assert.throws(() => inspectBuilds({ ...builds, A:{ ...builds.A, revision:builds.C.revision } }), /baseline/);
  rmSync(builds.A.desktop,{recursive:true});
  rmSync(builds.B.dist,{recursive:true});
  const partial = {builds:inspectBuilds(builds)};
  assert.match(unavailable({arm:'A',target:'desktop'},partial), /differ/);
  assert.match(unavailable({arm:'B',target:'browser'},partial), /Studio/);
  assert.equal(unavailable({arm:'F',target:'browser'},partial),undefined);
  assert.equal(unavailable({kind:'acid'},partial),undefined);
  assert.equal(unavailable({kind:'diagnostics'},partial),undefined);
});

test('one hard global clock survives filtering, resume, timeouts and the interruption reserve', () => {
  const state = startJournal({},1);
  const job = schedule()[0];
  const deadline = interval(state, {job,now:1});
  assert.equal(deadline,90_001);
  assert.equal(state.limits.capacity,1+95*minute);
  assert.equal(interval(state,{job,now:97*minute}),1+95*minute);
  assert.equal(interval(state,{job,now:100*minute,replace:job.id}),100*minute+90_000);
  assert.equal(state.limits.reserve,115*minute);
  assert.equal(interval(state,{job:schedule('diagnostics')[0],now:290*minute}),state.deadline);
  assert.equal(state.deadline,1+300*minute);
  state.attempts = [{job,status:'failed'}];
  assert.throws(() => jobsFor(state,{replace:job.id}), /external/);
  state.attempts[0].status = 'interrupted';
  assert.deepEqual(jobsFor(state,{replace:job.id}), [job]);
  assert.equal(jobsFor(state,{only:'capacity'}).length,191);
  state.attempts.push({job,status:'interrupted'});
  assert.throws(() => jobsFor(state,{replace:job.id}), /one previous/);
  const acid = schedule('acid')[0];
  state.attempts = [{job:acid,status:'interrupted'}];
  assert.throws(() => jobsFor(state,{replace:acid.id}), /Aggregate/);
});

test('live lock, stale journal and changed build checks preserve prior evidence', async t => {
  const out = workspace(t);
  await locked(out,async () => {
    await assert.rejects(locked(out,()=>assert.fail()), /owns/);
  });
  const {state,save} = openJournal(out, {}, 1);
  state.attempts.push({job:schedule()[0],status:'running',begin:10,pid:process.pid});
  save();
  assert.throws(() => openJournal(out,{},20), /running/);
  state.attempts[0].pid = 2_000_000_000;
  save();
  const recovered = openJournal(out,{},20);
  assert.equal(recovered.state.attempts[0].status,'interrupted');
  assert.equal(recovered.state.deadline,state.deadline);
  assert.throws(() => openJournal(out,{},0), /backwards/);
  assert.throws(() => openJournal(out,{different:true},20), /changed/);
});

test('fake jobs serialize, pause on battery and resume in the original window', async t => {
  const opts = await fixture(t);
  let now = 0, active = 0, launches = 0;
  const journal = openJournal(opts.out,opts.manifest,now);
  const io = {
    now:() => now,
    sample:() => ({power:launches === 1 ? 'battery':'ac',cpu:{busyMs:now/2,totalMs:now}}),
    run:async ({started}) => {
      assert.equal(++active,1);
      started(101);
      launches++;
      now += 1_000;
      active--;
      return {code:0};
    },
  };
  await execute({...opts,only:'starts'},journal,io);
  const first = journal.state.attempts[0];
  assert.equal(first.status,'interrupted');
  assert.equal(first.busyPct,50);
  await execute({...opts,only:'starts'},journal,io);
  assert.match(journal.state.paused,/battery/);
  assert.equal(launches,1);
  io.sample = () => ({power:'ac',cpu:{busyMs:0,totalMs:now}});
  await execute({...opts,replace:first.job.id},journal,io);
  assert.equal(journal.state.attempts[1].dir,first.dir+'-replacement');
  assert.equal(launches,2);
  now = 31*minute;
  await execute({...opts,only:'starts'},journal,io);
  assert.equal(launches,2);
  assert.equal(journal.state.attempts.length,37);
  assert.equal(readJson(join(opts.out,'journal.json')).attempts.at(-1).status,'incomplete');
  writeJson(opts.config,{builds:opts.builds, changed:true});
  await assert.rejects(execute({...opts,only:'workload'}, journal,io), /Configuration/);
});

test('only external interruptions qualify for replacement', () => {
  const input = { before:{}, after:{}, end:4, deadline:5 };
  const status = (child, interrupted=false) => outcome({...input,child},interrupted)[0];
  assert.equal(status({code:0}),'recorded');
  assert.equal(status({signal:'SIGSEGV'}),'failed');
  assert.equal(status({code:1}),'failed');
  assert.equal(status({stopped:'deadline'}),'incomplete');
  assert.equal(status({stopped:'operator interruption'},true),'interrupted');
  input.end = 6;
  assert.equal(status({code:0}),'incomplete');
});

test('the child wrapper writes privately and tears down its own process on cancellation', async t => {
  const run = async (args,controller) => {
    const dir = workspace(t);
    const child = await runChild({
      args,dir,env:{},signal:controller?.signal ?? new AbortController().signal,deadline:Date.now()+15000,
      started:pid => { assert.ok(pid > 0); controller?.abort(); },remaining:1024*1024,
    });
    return { child, dir };
  };
  const {child,dir} = await run(['-e','console.log("offline fixture")']);
  assert.equal(child.code,0);
  assert.equal(size(dir),16);
  assert.equal(readFileSync(join(dir,'operator.log'),'utf8'),'offline fixture\n');
  const aborted = await run(['-e','setTimeout(()=>process.exit(1),10000)'],new AbortController());
  assert.equal(aborted.child.stopped,'operator interruption');
});

test('a missing synthetic build produces an unavailable row without launching a measurement', t => {
  const out = workspace(t);
  const config = join(out,'empty.json');
  const builds = Object.fromEntries([...('ABCD')].map(arm =>
    [arm, {dist:join(out,'does-not-exist'),revision:revisions[arm] ?? 'd'.repeat(40)}]));
  writeJson(config,{builds});
  const child = spawnSync(process.execPath, [
    'tests/bench/standalone/run.mjs','--config',config,'--out',out,'--only','acid','--execute',
  ], { encoding:'utf8' });
  assert.equal(child.status,1);
  const report = JSON.parse(child.stdout);
  assert.deepEqual(report.series.acid.unverified,['acid']);
  const {attempts} = readJson(join(out,'journal.json'));
  assert.equal(attempts[0].status,'unavailable');
  assert.equal(attempts[0].pid,undefined);
  assert.equal(attempts[0].before,undefined);
});

test('a failed journal and full storage stop the synthetic child, including an exit race', async t => {
  const original = process.kill;
  const task = {
    args:['-e','console.log("fixture");setTimeout(()=>process.exit(1),10000)'],
    env:{}, signal:new AbortController().signal, deadline:Date.now()+15000, remaining:1,
  };
  await assert.rejects(runChild({ ...task, dir:workspace(t),
    started:() => { throw Error('cannot save'); } }), /cannot save/);
  t.mock.method(process, 'kill', (pid,signal) => {
    original(pid,signal);
    throw Object.assign(Error('already gone'), {code:'ESRCH'});
  });
  const full = await runChild({ ...task, dir:workspace(t), started:pid => assert.ok(pid > 0) });
  assert.equal(full.stopped,'storage limit');
});
