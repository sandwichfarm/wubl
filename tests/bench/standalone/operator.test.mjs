import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { chmodSync, mkdtempSync, writeFileSync, readFileSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { inspectBuilds, manifest as preflight, readJson, sha, unavailable } from './manifest.mjs';
import { marker } from './stage-copy.mjs';
import { browserIdentity, sourceProof } from './provenance.mjs';
import { artifacts } from '../sweep/artifacts.mjs';
import { main } from './run.mjs';
import { schedule, revisions } from './plan.mjs';
import { openJournal, jobsFor, interval, locked, minute, startJournal, writeJson, preserveFailure,
  chargedMs, validateAttempts } from './journal.mjs';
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
  const root = join(base,arm);
  const plainDist = join(root,'plain');
  put(join(plainDist,'index.html'),'plain '+arm);
  put(join(root,'pnpm-lock.yaml'),'locked');
  put(join(root,'packages/path.ts'), 'overlay');
  const vendor = arm === 'D' ? '71874992069f69f76759d7f5665f0b3f2ef11838' : arm === 'I' ? 'e'.repeat(40) : null;
  if (vendor) put(join(root,'vendor/flow.json'),JSON.stringify({revision:vendor}));
  const measured = artifacts(dist,desktop);
  const plain = { ...measured,buildHash:artifacts(plainDist,null).buildHash };
  writeJson(join(root,marker), {
    arm, revision, vendor, phase:'instrumented', original:{lock:sha('locked'),audio:plain.helperHash},
    overlay:[{path:'packages/path.ts',from:null,to:sha('overlay')}], measured, plain, runtime:identity(),
    helper:{revision,sha256:measured.helperHash,patched:{},signature:sha('{}')},
  });
  return { dist, desktop, revision, root, plainDist };
}

const identity = () => ({program:sha('program'),framework:sha('framework')});
const browser = () => ({...identity(), crashpad:sha('helper'), version:'test'});
const proof = (arm,build) => sourceProof(arm,build,(_,args) => args[0] === 'rev-parse' ? build.revision : '');
const policy = {workers:false,pins:[],reason:'not qualified'};

async function fixture(t) {
  const out = workspace(t);
  const builds = Object.fromEntries([...('ABCDI')].map(arm => [arm,bundle(out,arm)]));
  const config = join(out,'config.json');
  writeJson(config, {builds,policy});
  const manifest = preflight(config, {identity,proof,browser});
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
  assert.equal(unavailable({kind:'acid'},partial), undefined);
  assert.equal(unavailable({arm:'P'},manifest),policy.reason);
  assert.equal(unavailable({kind:'diagnostics'},partial),undefined);
});

test('preflight checks release, worker, native and staged source identities independently', async t => {
  const {config, builds} = await fixture(t);
  const check = () => preflight(config,{proof,identity,browser});
  const {root} = builds.A;
  assert.throws(() => sourceProof('A',builds.A),/git/);
  writeJson(config,{builds,policy:{...policy,workers:true}});
  assert.throws(check,/Qualification/);
  writeJson(config,{builds,policy});
  const stamp = join(root,marker), receipt = readJson(stamp);
  writeJson(stamp,{...receipt,helper:{...receipt.helper,signature:'e'.repeat(64)}});
  assert.throws(check,/signature/);
  writeJson(stamp,receipt);
  put(join(root,'packages/path.ts'),'foreign');
  assert.throws(check,/Overlay changed/);
  put(join(root,'packages/path.ts'),'overlay');
  assert.throws(() => preflight(config,{proof,identity:() => ({...identity(),program:sha('changed')})}),/runtime changed/);
});

test('default browser and detached helper have independent executable and path fingerprints', t => {
  const contents = realpathSync(workspace(t));
  const program = join(contents,'MacOS/browser');
  const name = 'Google Chrome for Testing Framework';
  const root = join(contents,'Frameworks',name+'.framework/Versions/159.1.2.3');
  const crashpad = join(root,'Helpers/chrome_crashpad_handler');
  for (const path of [program,crashpad,join(root,name)]) { put(path,path); chmodSync(path,0o700); }
  const frozen = browserIdentity(program);
  assert.equal(frozen.version,'159.1.2.3');
  assert.equal(frozen.program,sha(program));
  assert.equal(frozen.framework,sha(join(root,name)));
  assert.equal(frozen.crashpad,sha(crashpad));
  put(crashpad,'changed');
  assert.notEqual(browserIdentity(program).crashpad,frozen.crashpad);
});

test('the 145 and 20 minute sub-budgets debit only their interleaved jobs', () => {
  const state = startJournal({},0);
  const first = schedule()[0];
  const route = schedule().find(job => job.arm === 'R');
  interval(state,{job:first,now:0});
  state.attempts = [{job:first, begin:0, end:140*minute}, {job:route,begin:140*minute,end:160*minute}];
  assert.equal(chargedMs(state,'capacity'),140*minute);
  assert.equal(interval(state,{job:route,now:160*minute}),160*minute);
  assert.equal(interval(state,{job:first,now:160*minute}),160*minute+90_000);
  const long = schedule('sustained')[0];
  assert.equal(interval(state,{job:long,now:161*minute}),161*minute+390_000);
  assert.equal(startJournal({deadlineUnixMs:1_000},10).deadline,1_000);
  state.limits.capacity++;
  assert.throws(() => interval(state,{job:first,now:160*minute}),/deadline changed/);
});

test('an interrupted operator never makes a dirty trial replaceable', t => {
  const dir = workspace(t);
  const row = { job:schedule()[0], status:'interrupted' };
  writeFileSync(join(dir,'raw.jsonl'),'{"clean":false}\n');
  preserveFailure(dir,row);
  assert.equal(row.status,'failed');
  writeFileSync(join(dir,'raw.jsonl'),'{');
  row.status = 'interrupted';
  preserveFailure(dir,row);
  assert.equal(row.status,'incomplete');
});

test('one hard global clock survives filtering, resume, timeouts and the interruption reserve', () => {
  const state = startJournal({},1);
  const job = schedule()[0];
  const deadline = interval(state, {job,now:1});
  assert.equal(deadline,90_001);
  assert.equal(state.limits.capacity,1+165*minute);
  assert.equal(interval(state,{job,now:167*minute}),1+165*minute);
  assert.equal(interval(state,{job,now:100*minute,replace:job.id}),100*minute+90_000);
  assert.equal(state.limits.reserve,115*minute);
  assert.equal(interval(state,{job:schedule('diagnostics')[0],now:590*minute}),state.deadline);
  assert.equal(state.deadline,1+600*minute);
  state.attempts = [{job,status:'failed'}];
  assert.throws(() => jobsFor(state,{replace:job.id}), /external/);
  state.attempts[0].status = 'interrupted';
  assert.deepEqual(jobsFor(state,{replace:job.id}), [job]);
  assert.equal(jobsFor(state,{only:'capacity'}).length,319);
  assert.throws(() => jobsFor(state,{only:'editor'}),/approved/);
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
  const job = schedule()[0];
  const deadline = interval(state,{job,now:10});
  state.attempts.push({job,dir:job.id,deadline,status:'running',begin:10,pid:process.pid});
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
    sample:() => ({power:launches === 1 ? 'battery':'ac',thermalWarnings:0,cpu:{busyMs:now/2,totalMs:now}}),
    run:async ({started}) => {
      assert.equal(++active,1);
      started(101);
      launches++;
      now += 1_000;
      active--;
      return {code:0};
    },
  };
  await execute({...opts,only:'capacity'},journal,io);
  const first = journal.state.attempts[0];
  assert.equal(first.status,'interrupted');
  assert.equal(first.busyPct,50);
  await execute({...opts,only:'capacity'},journal,io);
  assert.match(journal.state.paused,/battery/);
  assert.equal(launches,1);
  io.sample = () => ({power:'ac',thermalWarnings:0,cpu:{busyMs:0,totalMs:now}});
  await execute({...opts,replace:first.job.id},journal,io);
  assert.equal(journal.state.attempts[1].dir,first.dir+'-replacement');
  assert.equal(launches,2);
  now = 166*minute;
  await execute({...opts,only:'capacity'},journal,io);
  assert.equal(launches,2);
  assert.equal(journal.state.attempts.length,321);
  validateAttempts(journal.state);
  assert.equal(readJson(join(opts.out,'journal.json')).attempts.at(-1).status,'incomplete');
  writeJson(opts.config,{builds:opts.builds, changed:true});
  await assert.rejects(execute({...opts,only:'editor'}, journal,io), /Configuration/);
});

test('slow preflight consumes the original wall allowance and never starts a late launch', async t => {
  const opts = await fixture(t);
  const journal = openJournal(opts.out, {...opts.manifest, deadlineUnixMs:30000}, 0);
  let now = 0;
  await execute({...opts,only:'capacity'},journal,{
    now:() => now,
    sample:() => { now += 11_000; return {power:'ac',thermalWarnings:0}; },
    run:() => assert.fail('Deadline would interrupt observation'),
  });
  const first = journal.state.attempts[0];
  assert.equal(first.status,'incomplete');
  assert.equal(first.before,undefined);
  assert.match(first.reason,/Preflight/);
  validateAttempts(journal.state);
  assert.equal(runChild({deadline:Date.now()}).stopped,'deadline');
  assert.equal(runChild({deadline:Date.now()+10000,signal:AbortSignal.abort()}).stopped,'operator interruption');
});

test('only external interruptions qualify for replacement', () => {
  const input = { before:{power:'ac'}, after:{power:'ac',thermalWarnings:0}, end:4, deadline:5 };
  const status = (child, interrupted=false) => outcome({...input,child},interrupted)[0];
  assert.equal(status({code:0}),'recorded');
  assert.equal(status({signal:'SIGSEGV'}),'failed');
  assert.equal(status({code:1}),'failed');
  assert.equal(status({stopped:'deadline'}),'incomplete');
  assert.equal(status({stopped:'operator interruption'},true),'interrupted');
  input.after.thermalWarnings=1;
  assert.equal(status({code:0}),'interrupted');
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

test('a missing synthetic build produces an unavailable row without launching a measurement', async t => {
  const out = workspace(t);
  const config = join(out,'empty.json');
  const builds = Object.fromEntries([...('ABCDI')].map(arm =>
    [arm, {dist:join(out,'does-not-exist'),revision:revisions[arm] ?? 'd'.repeat(40)}]));
  writeJson(config,{builds,policy});
  assert.equal((await main(['--check','--config',config])).builds.A.browser,null);
  const child = spawnSync(process.execPath, [
    'tests/bench/standalone/run.mjs','--config',config,'--out',out,'--only','capacity','--execute',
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
