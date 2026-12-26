import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { schedule, settings, artifactArm } from './plan.mjs';
import { main } from './run.mjs';
import { pack, unpack } from './archive.mjs';
import { readJson, sha } from './manifest.mjs';
import { interval, startJournal, writeJson } from './journal.mjs';
import { acidSchedule } from './order.mjs';
import { evidenceFor } from './evidence.mjs';
import { writeProcessFixture } from './process-fixtures.mjs';
import { writeGraphFixture } from './capacity-fixtures.mjs';
import { builds, capacity, fixture, manifest } from './matrix-fixtures.mjs';
import { schedule as diagnosticPlan, profiling, unmodified } from '../flow-diagnostics/plan.mjs';
import { syntheticDiagnostic } from '../flow-diagnostics/fixtures.mjs';
import { evidence as costsOf, pairedCosts } from '../flow-diagnostics/compare.mjs';
import { syntheticAcid } from '../acid-flow/test-inputs.mjs';
import { summarize as acidSummary } from '../acid-flow/report.mjs';

const configFor = temp => ({builds:{D:{dist:temp}}});

function diagnosticRow(spec, directory, inventory, path, alter) {
  const {harnessDigest} = manifest;
  if (spec.series === 'planner') {
    return syntheticDiagnostic(spec,{path,harnessDigest,beforeBuild:inventory.A,afterBuild:inventory.I});
  }
  const arm = artifactArm(spec.arm) + (spec.distVariant === 'plain' ? '-plain' : '');
  const {buildHash, revision} = inventory[arm];
  const dir = join(directory,spec.id);
  const profile = profiling(spec);
  const measured = writeProcessFixture(dir,{profile,durationMs:profile ? 34000 : 200,alter});
  const files = ['process.json'];
  const options = {path,buildHash,revision,harnessDigest,accounting:{terminal:measured.terminal.ok,window:measured.windows.profile}};
  if (profile && !unmodified(spec)) {
    options.observation = writeGraphFixture(dir,{kind:'diagnostics',target:'browser',arm:spec.arm,count:64});
    files.push('graph.json');
  }
  options.files = files.map(name => {
    const data = readFileSync(join(dir,name));
    return {name,bytes:data.length,sha256:sha(data)};
  });
  return syntheticDiagnostic(spec,options);
}

function diagnosticFixture({state,put,seal}, path, complete = true) {
  const root = join(put(schedule('diagnostics')[0]),'diagnostics');
  mkdirSync(root);
  const inventory = {};
  const assets = JSON.stringify([{path}]);
  for (const name of ['A','B','C','D','I','A-plain','I-plain']) {
    writeFileSync(join(root,name+'-assets.json'),assets);
    const build = builds[name[0]];
    const { buildHash } = name.endsWith('plain') ? build.plain : build.browser;
    inventory[name] = {revision:build.revision,buildHash,assetsHash:sha(assets)};
  }
  const plan = diagnosticPlan();
  const { harnessDigest } = manifest;
  const configDigest = sha(JSON.stringify(configFor(path),null,2)+'\n');
  const loseTerminal = ({native}) => { native.at(-1).status = 1; };
  const rows = (complete ? plan : plan.slice(0,6)).map((spec,i) =>
    diagnosticRow(spec,root,inventory,path,!complete && (i === 2 || i === 3) ? loseTerminal : undefined));
  if (!complete) {
    rows.at(-1).files[0].sha256 = sha('wrong');
    rows[1].version = 'changed';
    rows[3].accounting.terminal = true;
    rows[4].files = [];
  }
  const costs = rows.flatMap(costsOf), pairs = pairedCosts(costs,plan);
  const raw = rows.map(row => JSON.stringify(row)+'\n').join('');
  writeFileSync(join(root,'raw.jsonl'),raw);
  writeJson(join(root,'summary.json'),{
    complete,settings,configDigest,harnessDigest,plan,planned:plan.length,rows,costs,pairs,builds:inventory,
    raw:{bytes:Buffer.byteLength(raw),sha256:sha(raw)},
  });
  seal(state.attempts.at(-1));
  return root;
}

function acidFixture({state,put,seal}) {
  const { metadata, rows } = syntheticAcid(builds);
  const dir = put(schedule('acid')[0],rows);
  writeJson(join(dir,'acid-plan.json'),acidSchedule());
  writeJson(join(dir,'raw.jsonl.meta.json'),metadata);
  for (const {processPath} of rows) writeProcessFixture(dirname(join(dir,processPath)),{durationMs:200});
  const summary = acidSummary(rows,metadata);
  writeJson(join(dir,'raw.jsonl.summary.json'),summary);
  seal(state.attempts.at(-1));
  return dir;
}

function archives({out,state,temp}) {
  // A checkpoint is a prefix. Preserve each unobserved earlier position
  // explicitly even when only the last aggregate was synthesized.
  const config = join(temp,'private.json');
  writeJson(config,configFor(temp));
  const journal = startJournal({...manifest,configDigest:sha(readFileSync(config))},0);
  const remaining = new Map(state.attempts.map(a => [a.job.id,a]));
  for (const job of schedule()) {
    if (!remaining.size) break;
    const begin = journal.attempts.length*10;
    const deadline = interval(journal,{job,now:begin});
    const entry = remaining.get(job.id) ?? {job,dir:job.id,status:'unavailable'};
    journal.attempts.push({...entry,begin,end:begin+1,deadline});
    remaining.delete(job.id);
  }
  writeJson(join(out,'journal.json'),journal);
  return {config,dest:join(temp,'archive'),folder:join(temp,'public')};
}

test('aggregate controls require the full registered trial sequence and independently verified parity', t => {
  const context = fixture(t);
  const {out,state,seal} = context;
  const dir = acidFixture(context);
  const records = evidenceFor(out,state);
  assert.deepEqual(records.map(r => r.issue),[undefined]);
  assert.equal(records[0].external.trials,150);
  assert.equal(records[0].external.comparisons[0].export.gainThresholdOnly,true);
  const path = join(dir,'raw.jsonl.summary.json');
  writeJson(path,{...readJson(path),trials:1});
  seal(state.attempts[0]);
  assert.ok(evidenceFor(out,state)[0].issue);
});

test('public archive reproduces structured bytes after redaction and bounds each gzip part', async t => {
  const context = fixture(t);
  const { temp,out,state,put,seal } = context;
  const job = schedule()[0];
  const dir = put(job,[{...capacity(job),root:temp}]);
  const original = JSON.stringify({source:temp, detail:'x'.repeat(1_100_000)});
  writeFileSync(join(dir,'trace.json'),original);
  writeFileSync(join(dir,'operator.log'),'private');
  writeFileSync(join(dir,'web-failed.bin.gz'),gzipSync('sealed worklet stream'));
  seal(state.attempts[0]);
  const {config,dest,folder} = archives(context);
  const result = await main(['--report','--out',out]);
  assert.equal(result.complete,false);
  await main(['--pack',dest,'--out',out,'--config',config]);
  const index = readJson(join(dest,'index.json'));
  const file = index.files.find(f => f.name.endsWith('trace.json'));
  assert.equal(file.originalSha256,sha(original));
  assert.equal(file.parts.length,2);
  assert.ok(!index.files.some(f => f.name.endsWith('.log')));
  assert.ok(index.files.some(f => f.name.endsWith('.bin.gz')));
  const replay = await main(['--unpack',dest,'--out',folder]);
  assert.deepEqual(replay,result);
  assert.equal(readJson(join(folder,file.name)).source,'<local>');
  assert.throws(() => pack(out,config,join(temp,'overflow'),1024),/limit/);
  writeJson(config,{builds:{}});
  assert.throws(() => pack(out,config,join(temp,'unredacted')),/redaction configuration/);
  writeFileSync(join(dest,file.parts[0][0]),'changed');
  assert.throws(() => unpack(dest,join(temp,'corrupt')),/archive part/);
});

test('replay checks the journal, diagnostic assets and process sidecars against the public bytes', async t => {
  const context = fixture(t);
  const {temp,out} = context;
  const root = diagnosticFixture(context,temp);
  const {config,dest,folder} = archives(context);
  const original = readFileSync(join(out,'journal.json'));
  const before = await main(['--report','--out',out]);
  assert.ok(before.series.diagnostics.complete);
  assert.equal(readJson(join(out,'report.json')).aggregateStatuses.diagnostics.length,127);
  const index = pack(out,config,dest);
  assert.deepEqual(readFileSync(join(out,'journal.json')),original);
  for (const file of index.files) {
    assert.equal(file.originalSha256,sha(readFileSync(join(out,file.name))));
    if (file.name.endsWith('raw.jsonl')) assert.notEqual(file.sha256,file.originalSha256);
  }
  unpack(dest,folder);
  const rebuilt = await main(['--report','--out',folder]);
  assert.deepEqual(rebuilt,before);
  assert.deepEqual(readFileSync(join(folder,'report.json')),readFileSync(join(out,'report.json')));
  const journal = readJson(join(folder,'journal.json'));
  const attempt = journal.attempts.at(-1);
  const raw = join(folder,attempt.dir,'diagnostics/raw.jsonl');
  assert.equal(attempt.rawSha256,sha(readFileSync(raw)));
  writeFileSync(raw,'{}\n');
  assert.match(evidenceFor(folder,journal).at(-1).issue,/changed after collection/);
  writeFileSync(join(root,'A-assets.json'),'tampered');
  assert.throws(() => pack(out,config,join(temp,'altered')), /evidence missing or changed/);
});

test('incomplete controls retain provisional observations and reject changed private rows', async t => {
  const context = fixture(t);
  const {temp,out,put} = context;
  const job = schedule()[0];
  const dir = put(job,[capacity(job)]);
  put(schedule()[1],null,'interrupted');
  diagnosticFixture(context,temp,false);
  const {config,dest,folder} = archives(context);
  await main(['--report','--out',out]);
  pack(out,config,dest);
  unpack(dest,folder);
  const result = await main(['--report','--out',folder]);
  assert.deepEqual(result.series.diagnostics.unverified,['diagnostics']);
  const controls = readJson(join(folder,'report.json')).aggregateStatuses.diagnostics;
  assert.equal(controls[2].status,'partial');
  assert.match(controls[2].accountingIssue,/Unverified diagnostic exit/);
  assert.match(controls[3].reason,/terminal evidence changed/);
  assert.match(controls[4].reason,/Missing diagnostic process/);
  writeFileSync(join(dir,'raw.jsonl'),'tampered');
  assert.throws(() => pack(out,config,join(temp,'altered')), /evidence missing or changed/);
});

test('a process-rich study splits an oversized index into bounded, hashed parts', t => {
  const context = fixture(t);
  const {out,put,state,seal} = context;
  const dir = put(schedule()[0],null);
  const deep = join(dir,'graph-capture'.repeat(16),'terminal-sample'.repeat(14));
  mkdirSync(deep,{recursive:true});
  for (let i=0;i<1650;i++) writeJson(join(deep,i+'.json'),{i});
  seal(state.attempts[0]);
  const {config,dest,folder} = archives(context);
  writeJson(join(out,'report.json'),{});
  const index = pack(out,config,dest);
  assert.ok(index.archiveBytes < 256*1024**2);
  const header = readJson(join(dest,'index.json'));
  assert.equal(header.format,'gzip-parts-v2');
  assert.ok(header.parts.length >= 2);
  assert.deepEqual(unpack(dest,folder).files,index.files);
});
