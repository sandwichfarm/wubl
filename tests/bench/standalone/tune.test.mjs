import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from './run.mjs';
import { manifest, capacity, fixture, web } from './matrix-fixtures.mjs';
import { interval, startJournal, writeJson } from './journal.mjs';
import { rawDigest, readJson, readRows, sha } from './manifest.mjs';
import { schedule } from './plan.mjs';
import { marker } from './stage-copy.mjs';
import { followupPlan, matchedTreatments, validateVariants } from './hypothesis.mjs';
import { reviewRounds, roundRoot } from './rounds.mjs';
import { tune } from './tune.mjs';
import { pack, unpack } from './archive.mjs';

const signal = new AbortController().signal;
const fileHash = file => sha(readFileSync(file));
function initialStudy(out, frozen) {
  const prior = startJournal(frozen,0);
  for (const [i,job] of schedule().entries()) {
    const deadline = interval(prior,{job,now:i});
    prior.attempts.push({job,deadline,dir:job.id,begin:i,end:i+1,status:'unavailable'});
  }
  const measurement = prior.attempts[0];
  const dir = join(out,measurement.dir);
  mkdirSync(dir);
  writeFileSync(join(dir,'raw.jsonl'),'{"synthetic":true}\n');
  const rawSha256 = rawDigest(dir,measurement.job.kind);
  Object.assign(measurement,{status:'recorded',rawSha256,before:{},after:{},files:{'raw.jsonl':rawSha256}});
  writeJson(join(out,'journal.json'),prior);
  writeJson(join(out,'report.json'),{});
  return { path:measurement.dir+'/raw.jsonl',sha256:rawSha256 };
}

function scenario(t) {
  const {temp,out} = fixture(t);
  const template = fixture(t);
  const seed = web('capacity','I').find(job => job.count === 16);
  const folder = template.put(seed,[capacity(seed)]);
  const options = {
    out, before:join(temp,'before.json'), after:join(temp,'after.json'), hypothesis:join(temp,'hypothesis.json'),
  };
  writeJson(options.before,{builds:{I:{root:temp}}});
  writeJson(options.after,{builds:{I:{root:temp,dist:'additional'}}});
  const frozen = structuredClone(manifest);
  frozen.configDigest = fileHash(options.before);
  const first = frozen.builds.I;
  first.unavailable = {};
  first.stage.receipt.runtime = {program:'program',framework:'framework'};
  writeJson(join(temp,marker),first.stage.receipt);
  first.stage.sha256 = fileHash(join(temp,marker));
  const next = structuredClone(frozen);
  next.configDigest = fileHash(options.after);
  next.builds.I.revision = '6'.repeat(40);
  next.builds.I.browser.buildHash = sha('changed');
  const evidence = initialStudy(out,frozen);
  const hypothesis = {
    round:1,baseline:0,kind:'capacity',target:'browser',count:16,
    hypothesis:'Single binding accounts for startup delay',change:'Cache reviewed binding',evidence,
    checks:[{name:'binding parity',passed:true,sha256:sha('check')}],
  };
  writeJson(options.hypothesis,hypothesis);
  let now = 10000;
  const io = {
    now:() => now++, inspect:() => frozen.builds, measurement:() => next,
    sample:() => ({power:'ac',thermalWarnings:0,cpu:{busyMs:now/2,totalMs:now}}),
    verify:(path,selected) => assert.equal(fileHash(path),selected.configDigest),
    run:async ({env,dir}) => {
      cpSync(folder,dir,{recursive:true});
      const [row] = readRows(env.OUT);
      row.trial = Number(env.TRIAL);
      if (env.FLOW_CONFIG === options.after) row.buildHash = next.builds.I.browser.buildHash;
      writeFileSync(env.OUT,JSON.stringify(row)+'\n');
      return {code:0};
    },
  };
  return {options,io,hypothesis,frozen,next,temp};
}

test('two rounds lock each hypothesis and interleave four I-only pairs without replacing the base', async t => {
  const {options,io,hypothesis,frozen,temp} = scenario(t);
  const original = fileHash(join(options.out,'journal.json'));
  const check = await tune(options,signal,io);
  assert.deepEqual(check.orders,['ba','ab','ab','ba']);
  assert.ok(check.jobs.every(j => j.arm === 'I'));
  options.execute = true;
  const first = await tune(options,signal,io);
  assert.ok(first.complete,JSON.stringify(first.rejected));
  assert.equal(first.deadline-first.begin,45*60_000);
  const resumed = await tune(options,signal,io);
  assert.deepEqual(resumed,first);
  writeJson(options.hypothesis,{...hypothesis,change:'Something else'});
  await assert.rejects(tune(options,signal,io),/approved hypothesis/);
  writeJson(options.hypothesis,{...hypothesis,round:2,change:'Another isolated treatment'});
  const second = await tune(options,signal,io);
  assert.equal(second.metrics.matched,4);
  const rounds = reviewRounds(options.out,frozen);
  assert.equal(rounds.length,2);
  assert.ok(rounds.every(r => r.complete));
  assert.equal(fileHash(join(options.out,'journal.json')),original);
  const archive = join(temp,'pack'), replay = join(temp,'replay');
  pack(options.out,options.before,archive);
  unpack(archive,replay);
  assert.deepEqual(reviewRounds(replay,frozen),rounds);
  writeJson(options.hypothesis,{...hypothesis,round:3});
  await assert.rejects(tune(options,signal,io),/two optimization/);
});

test('one reverified package delta permits no other guest, worker or placement change', t => {
  const {frozen,next,hypothesis} = scenario(t);
  const processor = {
    kind:'fx-saturate', review:sha('reviewed'),
    before:{pin:'c'.repeat(64),script:'b'.repeat(64)}, after:{pin:sha('new'),script:sha('script')},
  };
  const plan = followupPlan({...hypothesis,processor});
  assert.throws(() => validateVariants(plan,frozen,next),/worker/);
  next.policy.pins=[processor.after.script];
  validateVariants(plan,frozen,next);
  const row = variant => {
    const {pin,script} = processor[variant];
    return {variant,artifacts:{'acid/iframe':sha('acid'),'fx-saturate/iframe':pin},
      placement:{workers:1,eligible:1,indices:[0],workerPins:[{id:'p',index:0,hash:pin,script}]}};
  };
  const a=row('before'), b=row('after');
  matchedTreatments(a,structuredClone(a));
  matchedTreatments(a,b,processor);
  b.artifacts['acid/iframe']=sha('changed');
  assert.throws(() => matchedTreatments(a,b,processor), /Unexpected guest/);
  b.placement.indices=[1];
  assert.throws(() => matchedTreatments(a,b,processor), /placement/);
  assert.throws(() => followupPlan({...hypothesis,checks:[]}), /regression/);
  assert.throws(() => followupPlan({...hypothesis,kind:'sustained',count:32}));
});

test('a late round retains unstarted pairs and rejects unsupported measurements', async t => {
  const {options,io,hypothesis} = scenario(t);
  await assert.rejects(main(['tune']),/Missing --out/);
  const args = ['out','before','after','hypothesis'].flatMap(key => ['--'+key,options[key]]);
  await assert.rejects(main(['tune',...args]),/equal/);
  writeJson(options.hypothesis,{...hypothesis,evidence:{...hypothesis.evidence,sha256:sha('wrong')}});
  await assert.rejects(tune(options,signal,io),/Prior measurements/);
  writeJson(options.hypothesis,hypothesis);
  const now=io.now;
  io.now=() => now()===10000 ? 10000 : 10000+45*60_000;
  const result = await tune({...options,execute:true},signal,io);
  assert.equal(result.complete,false);
  assert.equal(result.metrics,null);
  assert.equal(result.rejected.length,4);
  const state = readJson(join(roundRoot(options.out,1),'journal.json'));
  assert.ok(state.attempts.every(a => a.status === 'incomplete'));
});
