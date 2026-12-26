import assert from 'node:assert/strict';
import test from 'node:test';
import { copyFile, link, mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { transform } from 'esbuild';
import { applyGraphOverlay } from './capacity-overlay.mjs';
import { scratch, workspace } from './web/fixture.mjs';

const host = 'packages/host/src/', studio = 'apps/studio/src/audio/';

async function stage(t,arm) {
  const dir = await scratch(t);
  await writeFile(join(dir,'.flow-stage.json'),JSON.stringify({arm}));
  await mkdir(join(dir,studio), {recursive:true});
  await mkdir(join(dir,host), {recursive:true});
  const audio = ['studio','module-router','effect-placement'].map(name=>studio+name+'.ts');
  const current = ['device-handle','device-flow','flow-processor'].map(name=>host+name+'.ts');
  for (const file of [...audio,...current]) await copyFile(join(workspace,file),join(dir,file));
  return dir;
}

test('disposable candidate receives independent endpoint, processing and mixer hooks', async t => {
  const dir = await stage(t,'I');
  const result = await applyGraphOverlay(dir);
  assert.equal(result.arm,'I');
  assert.equal(result.files.length,6);
  for (const item of result.files) {
    assert.match(item.before,/^[a-f0-9]{64}$/);
    assert.notEqual(item.before,item.after);
    assert.equal((await readFile(join(workspace,item.file),'utf8')).includes('__flowGraph'),false);
  }
  const route = await readFile(join(dir,studio+'module-router.ts'),'utf8');
  assert.match(route,/slot\(s, r.t0, 32\);\s+s.handle.send[^;]+;\s+globalThis.__flowGraph\?\.slot\(s, r.t0, 1\)/);
  const deadline = await readFile(join(dir,host+'device-flow.ts'),'utf8');
  assert.ok(deadline.includes("failure(t0, 'expired')"));
  const scope = await readFile(join(dir,studio+'effect-placement.ts'),'utf8');
  assert.ok(scope.includes('planned(eligible.map(ref => ref.id))'));
  assert.ok(scope.includes('alternate ?? this.minimum'));
  await assert.rejects(applyGraphOverlay(dir),/Duplicate/);
});

test('marker, match count, symlinks and duplicate filesystem links protect unstaged sources', async t => {
  const dir = await stage(t,'W');
  await assert.rejects(applyGraphOverlay(dir));
  await writeFile(join(dir,'.flow-stage.json'),JSON.stringify({arm:'A'}));
  const file = host+'index.ts';
  const victim = join(dir,file);
  const original = join(workspace,file);
  await symlink(original,victim);
  await assert.rejects(applyGraphOverlay(dir),/independent/);
  await unlink(victim);
  await link(join(dir,host+'device-flow.ts'),victim);
  await assert.rejects(applyGraphOverlay(dir),/independent/);
  await unlink(victim);
  await writeFile(victim,'// original sink edge has moved');
  await assert.rejects(applyGraphOverlay(dir),/exactly one/);
  assert.ok(!(await readFile(join(dir,studio+'studio.ts'),'utf8')).includes('__flowGraph'));
});

const legacy = {
  A: {
    file:'index', expected:'port(r.channelId, payload.t0, 4)',
    anchor:`this.postSink(route.sink, {type:'inc.channel.emit',channelId:route.channelId,payload}, input);
const payload = renderPayload(m.payload);`,
  },
  C: {
    file:'device-flow', expected:'port(channel, pull.t0, 4)',
    anchor:`if (!id) throw new Error('device pull refused');
const pull = this.streams.get(channel)?.pending.get(result.id);
private release(pull: Pull, reason: 'expired' | 'cancelled') {}`,
  },
  D:{
    file:'flow-processor', expected:'port(this.measureChannel, result.start, 4)',
    anchor:`export class FlowProcessor {
constructor(binding: FlowBinding, listener: Listener) {}
private result(result: Result) {}
const ordinal = this.session.work(work);
}`,
  },
};

test('historical release adapters never replace the original transport or synthesize missing edges', async t => {
  for (const [arm,{file,anchor,expected}] of Object.entries(legacy)) {
    const dir = await stage(t,arm);
    const path = join(dir,host+file+'.ts');
    await writeFile(path,anchor);
    await applyGraphOverlay(dir);
    const result = await readFile(path,'utf8');
    assert.ok(result.includes(expected));
    for (const line of anchor.split('\n')) assert.ok(result.includes(line.replace('{}','{')));
  }
});

function placements(script, alternate, minimum, eligible) {
  const bundle = {exports:{}};
  const trial = {alternate,planned(ids) { this.ids = ids; }};
  const scope = {
    __flowTrial:trial, module:bundle, exports:bundle.exports,
    require:() => ({workerEligible:() => true, sameSource:(a,b) => a === b}),
  };
  runInNewContext(script,scope);
  const policy = new bundle.exports.EffectPlacement(minimum);
  const refs = Array.from({length:eligible},(_,i) => ({id:'ref-'+i}));
  const wanted = new Map(refs.map(ref => [ref.id,{ref,slot:1,track:0}]));
  policy.sync(wanted,{tracks:[{instrument:true}]},[]);
  assert.equal(trial.ids.length,eligible);
  return refs.map((ref,i)=>policy.reserve(ref)?i:null).filter(n=>n!==null);
}

test('policy observation preserves the candidate threshold and catches threshold drift', async t => {
  const dir = await stage(t,'I');
  await applyGraphOverlay(dir);
  const input = await readFile(join(dir,studio+'effect-placement.ts'),'utf8');
  const {code} = await transform(input,{loader:'ts',format:'cjs',target:'esnext'});
  assert.deepEqual(placements(code,undefined,undefined,32),[0,8,16,24]);
  assert.deepEqual(placements(code,undefined,64,32),[]);
  assert.deepEqual(placements(code,undefined,undefined,16),[]);
  assert.deepEqual(placements(code,16,undefined,16),[0,4,8,12]);
  assert.deepEqual(placements(code,Infinity,undefined,32),[]);
});
