import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sha } from '../standalone/manifest.mjs';
import { revisions } from '../standalone/plan.mjs';
import { compiledExample } from './build-guests.mjs';
import { asset, readBuild, treeSizes } from './inventory.mjs';
import { schedule } from './plan.mjs';
import { collectDiagnostics, record, runCommand } from './run.mjs';

const plan = schedule();
const cold = plan.find(s => s.series === 'launch' && s.arm === 'A');
const machine = () => ({ power:'ac', cpu:{ totalMs:1, busyMs:1 } });

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(),'flow-record-'));
  t.after(() => rmSync(root,{ recursive:true,force:true }));
  const config = join(root,'manifest.json'), dir = join(root,'observations');
  const frozen = {};
  for (const arm of 'ABCDI') {
    const dist = join(root,arm), revision = revisions[arm] ?? '9'.repeat(40);
    mkdirSync(dist);
    writeFileSync(join(dist,'index.html'), arm);
    frozen[arm] = { dist, root, revision, plainDist:dist };
  }
  writeFileSync(config,JSON.stringify({ builds:frozen, policy:{ workers:false,pins:[] } }));
  const before = process.env;
  process.env = { ...before, FLOW_MATRIX:'1', FLOW_DEADLINE_UNIX_MS:String(Date.now()+1_000_000),
    WUBL_BENCH_HARDWARE:'0' };
  delete process.env.FLOW_TOKENIZER_ROOT;
  t.after(() => { process.env = before; });
  return { root, dir, config, frozen };
}

function runner(t, options = {}) {
  const w = workspace(t);
  const api = {
    schedule:() => [cold], machine, browserCode:async () => '', browserServices:async () => ({}),
    harnessDigest:() => 'approved',
    inventory(config,dir,summary) {
      summary.authoring = { tasks:[] };
      const builds = Object.fromEntries(Object.entries(w.frozen).map(([id,input]) => [id,readBuild(input,id)]));
      return { builds };
    },
    trial:async (build,{row,dir}) => {
      Object.assign(row,{ version:'159', accounting:{ terminal:true }, cold:{ semanticLayoutHash:'same' },
        warm:{ semanticLayoutHash:'same' }, stage:'complete' });
      mkdirSync(dir);
      writeFileSync(join(dir,'process.json'),JSON.stringify({ buildHash:build.buildHash }));
    },
    ...options,
  };
  return { ...w, api, collect:() => collectDiagnostics(w.config,w.dir,api) };
}

test('example inventory rejects path-bearing cached guests before computing transfer or digest costs', t => {
  const { root } = workspace(t);
  const file = join(root, 'gain.wasm');
  for (const prefix of [import.meta.dirname, '/Users/other/work', '/private/var/folders/ab/cd']) {
    writeFileSync(file, Buffer.from('\0asm\0' + prefix + '/example.rs'));
    assert.throws(() => compiledExample('gain', root), /Local path embedded/);
  }
  writeFileSync(file, Buffer.from('\0asm\0./flow-guests/device/src/controls.rs'));
  assert.deepEqual(compiledExample('gain', root), readFileSync(file));
});

test('each raw checkpoint hashes the exact append-only records, seals the order and retains failures', t => {
  const { dir } = workspace(t);
  mkdirSync(dir);
  writeFileSync(join(dir,'fixture.wasm'), 'fixture');
  const inventory = treeSizes(dir);
  assert.equal(inventory.gzip, asset('fixture').gzip);
  assert.equal(inventory.files.length, 1);
  mkdirSync(join(dir,'assets'));
  writeFileSync(join(dir,'assets','chunk.js'),'chunk');
  assert.deepEqual(treeSizes(dir).files.map(f => f.name),[join('assets','chunk.js'),'fixture.wasm']);
  const summary = { plan, rows:[], costs:[], complete:false };
  const write = record(dir, summary);
  write({ ...plan[0], status:'unavailable' });
  assert.throws(() => write(plan[0]),/Unexpected diagnostic/);
  write({ ...plan[1], status:'interrupted' });
  assert.equal(summary.raw.sha256, sha(readFileSync(join(dir,'raw.jsonl'))));
  assert.equal(summary.rows.length, 2);
  assert.equal(JSON.parse(readFileSync(join(dir,'summary.json'))).complete, false);
  assert.throws(() => record(dir,summary,10)(plan[2]),/diagnostic data limit/);
});

test('raw overflow records the failed position and reserves the unstarted tail within the byte cap', t => {
  const { dir } = workspace(t);
  mkdirSync(dir);
  const summary = { plan,rows:[],costs:[] };
  const ceiling = plan.length * 1024;
  const write = record(dir,summary,ceiling);
  const large = { ...plan[0],stage:'planner',status:'ok',payload:'x'.repeat(ceiling) };
  assert.throws(() => write(large),/diagnostic data limit/);
  for (const spec of plan.slice(1)) {
    write({ ...spec,stage:'pending',status:'unstarted',reason:'diagnostic data limit',harnessDigest:sha('frozen') });
  }
  const raw = readFileSync(join(dir,'raw.jsonl'),'utf8');
  const rows = raw.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[0].status,'failed');
  assert.ok(rows[0].omittedBytes > ceiling);
  assert.equal(rows[0].originalStatus,'ok');
  assert.equal(rows.length,plan.length);
  assert.equal(summary.raw.sha256,sha(raw));
  assert.ok(summary.raw.bytes <= ceiling);
  assert.deepEqual(summary.costs,[]);
});

test('the child retains raw witnesses and all inventory aliases without reclassifying the missing tokenizer', async t => {
  const { dir, api, collect } = runner(t);
  delete api.inventory;
  const summary = await collect();
  assert.equal(summary.complete,false);
  assert.equal(summary.stop,'incomplete controls');
  assert.equal(summary.authoring.unavailable,'Supply FLOW_TOKENIZER_ROOT');
  assert.equal(Object.keys(summary.builds).length,7);
  for (const [arm,build] of Object.entries(summary.builds)) {
    assert.equal(build.assetsHash,sha(readFileSync(join(dir,arm+'-assets.json'))));
  }
  const row = JSON.parse(readFileSync(join(dir,'raw.jsonl')));
  assert.equal(row.files[0].sha256,sha(readFileSync(join(dir,row.id,'process.json'))));
});

test('a successful planner and launch have independent proof, a fresh directory, and no inferred observations', async t => {
  const { collect } = runner(t,{ schedule:() => [plan[0],cold], planner:async () => ({traces:[]}) });
  const result = await collect();
  assert.ok(result.complete);
  assert.equal(result.planned,2);
  assert.equal(result.rows[0].status,'ok');
  await assert.rejects(collect,/EEXIST/);
});

test('a missing build, failed probe or missing 16-guest qualification remains visible per observation', async t => {
  const before = plan.find(s => s.series === 'restricted' && s.arm === 'W' && s.count === 16);
  const after = plan.find(s => s.series === 'restricted' && s.arm === 'W' && s.count === 64);
  const { collect, frozen, api } = runner(t,{
    schedule:() => [cold,before,after],
    trial:async () => { throw Error('Wrong PCM in private source'); },
  });
  delete api.inventory;
  rmSync(frozen[cold.arm].dist,{ recursive:true,force:true });
  const result = await collect();
  assert.equal(result.complete,false);
  assert.deepEqual(result.rows.map(r => r.status),['unavailable','failed','blocked']);
  assert.ok(!JSON.stringify(result).includes('private source'));
});

test('power loss interrupts an observation and records the unstarted tail without reordering or retry', async t => {
  let index = 0;
  const { collect } = runner(t,{ schedule:() => [cold,plan[1]],
    machine:() => ++index === 2 ? { ...machine(), power:'battery' } : machine() });
  const result = await collect();
  assert.equal(result.stop,'AC unavailable');
  assert.deepEqual(result.rows.map(s => s.status),['interrupted','unstarted']);
  const before = runner(t,{ machine:() => ({ ...machine(),power:null }) });
  assert.equal((await before.collect()).rows[0].stage,'identity');
});

test('the monitor catches a mid-trial power change and retires its outstanding observation', async t => {
  t.mock.timers.enable({ apis:['setInterval'] });
  let calls = 0;
  const { collect } = runner(t,{
    machine:() => (++calls === 2 ? { ...machine(),power:null } : machine()),
    trial:async () => t.mock.timers.tick(10001),
  });
  const result = await collect();
  assert.equal(result.stop,'AC unavailable');
  assert.equal(result.samples.length,1);
  assert.equal(result.rows[0].status,'interrupted');
});

test('deadline and setup failures retain the entire plan and never start a replacement', async t => {
  const { collect } = runner(t);
  process.env.FLOW_DEADLINE_UNIX_MS = String(Date.now()+5000);
  assert.equal((await collect()).stop,'deadline');
  const fail = runner(t,{ browserCode:async () => { throw Error('private compiler URL'); } });
  assert.equal((await fail.collect()).rows[0].status,'unstarted');
});

test('a changed build, manifest or harness invalidates the run after observation', async t => {
  for (const kind of ['build','manifest','harness']) {
    const { collect, api, config, frozen } = runner(t);
    const start = api.trial;
    api.trial = async (...args) => {
      await start(...args);
      if (kind === 'build') writeFileSync(join(frozen.A.dist,'index.html'),'changed');
      if (kind === 'manifest') writeFileSync(config,readFileSync(config,'utf8')+'\n');
      if (kind === 'harness') api.harnessDigest = () => 'changed';
      if (kind === 'harness') args[1].api.harnessDigest = api.harnessDigest;
    };
    assert.equal((await collect()).stop,kind+' changed');
  }
});

test('the aggregate child never exits successfully when a diagnostic is incomplete', async t => {
  const { config, dir, collect } = runner(t);
  await assert.rejects(runCommand([]), /manifest/);
  assert.equal(await runCommand([config,dir],collect),0);
  assert.equal(await runCommand([config,dir],async () => ({complete:false})),1);
});
