import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { schedule, artifactArm, settings } from './plan.mjs';
import { checkRaw, sha, rawDigest } from './manifest.mjs';
import { projections } from './chains.mjs';
import { summarize } from './report.mjs';
import { pairedDeltas } from './measurements.mjs';
import { evidenceFor } from './evidence.mjs';
import { pack } from './archive.mjs';
import { startJournal, writeJson } from './journal.mjs';
import { main } from './run.mjs';
import { schedule as acidTrials, acidPcmSha256 } from '../acid-flow/fixture.mjs';
import { summarize as acidSummary } from '../acid-flow/report.mjs';

const builds = Object.fromEntries([...('ABCD')].map(arm =>
  [arm, { browser:{ buildHash:sha(arm), hashFormat:'tree-v1' } }]));
const manifest = {builds};
function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'evidence-'));
  t.after(() => rmSync(temp,{recursive:true,force:true}));
  const state = startJournal(manifest,0);
  const out = join(temp,'run');
  mkdirSync(out);
  function put(job, rows, status='recorded') {
    const dir = join(out,job.id);
    mkdirSync(dir);
    state.attempts.push({job, status, dir:job.id, before:{}});
    if (rows) writeFileSync(join(dir,'raw.jsonl'), rows.map(row => JSON.stringify(row)+'\n').join(''));
    state.attempts.at(-1).rawSha256 = rawDigest(dir,job.kind);
    return dir;
  }
  return {temp,out,state,put};
}

function placements({arm,count,kind}) {
  const fixture = ({ capacity:'chains', input:'input', acid:'acid' })[kind] ?? 'workload';
  return projections(arm,count,fixture).map((projection,i) => {
    const role = i%2 && fixture !== 'acid' ? 'fx-saturate' : fixture === 'input' ? 'poly' : 'acid';
    const artifactHash = sha(role+projection);
    const pin = projection ? { protocol:'flow', projection, hash:artifactHash } : null;
    return { id:'device'+i, kind:role, pin, mounted:pin, encoding:'f32', artifactHash };
  });
}
function base(job) {
  const {arm,trial,count} = job;
  const semanticLayoutHash = sha('graph'+count);
  return {
    ...builds[artifactArm(arm)].browser, arm,trial,
    layoutHash:arm < 'D' ? semanticLayoutHash : sha(arm+count), semanticLayoutHash,
    outputRate:48000, outputChannels:2, channel:'chromium', driver:'muted-web',
    version:'test', placements:placements(job), mode:'adaptive', throttle:1,
  };
}

function capacity(job) {
  const N = job.count, blocks = 1406;
  const quiet = {xruns:0,skipped:0,lost:0};
  const counters = { at:512,until:512,depth:0,maskedClocks:0,quietCommands:0 };
  const phases = {};
  for (const phase of ['startup','steady','drain']) {
    phases[phase] = { clocks:2,mismatches:0,counters:{...counters},minLead:2432,maxLead:2432 };
  }
  return {
    ...base(job), N, secs:15, mode:'lock', layout:'acid', throttleScope:'page', trackLimit:64,
    experiment:{ QUERY:'', WUBL_SINK_WORKER:'', WUBL_RUNTIME_WORKER:'', PROFILE:'', WEB_TIMING:'' },
    built:{tracks:N/2,modules:N}, streaming:N, peak:.2, adaptiveQuality:false, reduced:0,
    clockProof:{ native:false,lock:40,complete:true,phases }, horizonMax:40,
    ...quiet, startup:quiet, drain:{...quiet,late:null,nativeLost:null,dropped:null},
    expectedReplies:blocks, scheduled:blocks, reply:{ n:blocks,median:2,p95:3,p99:4,max:5 },
    moduleSends:blocks*N, moduleReplies:blocks*N, modulesExpected:N,
    noteOns:Array(N/2).fill(5), trackPeaks:Array(N/2).fill(.1), silentTracks:[],
    overdueMissingModuleReplies:0, duplicateModuleReplies:0, missingModuleReplies:0,
    overdueIncomplete:0, latePcmReplies:0, postCallbackReceipts:0, schedulerSkipped:0,
    clean:true, cleanFromStart:true, audioSec:15,
    cpu:{ complete:true, pct:job.arm === 'D' ? 85 : 100 }, rssMiB:job.arm === 'D' ? 150 : 120,
  };
}

const web = (kind,arms) => schedule().filter(job => job.kind === kind && job.target === 'browser' && arms.includes(job.arm));

test('the coverage table distinguishes unavailable or expired jobs from actual launches', t => {
  const {out,state,put} = fixture(t);
  const [a,b,c] = schedule('capacity');
  put(a,[capacity(a)]);
  state.attempts.push({job:b,dir:b.id,status:'unavailable'}, {job:c,dir:c.id,status:'incomplete'});
  const series = summarize(out,state).series.capacity;
  assert.equal(series.scheduled,192);
  assert.equal(series.attempted,1);
  assert.equal(series.verified,1);
  assert.equal(series.missing.length,189);
  assert.deepEqual(series.unverified,[b.id,c.id]);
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
  const group = summary.capacity.AD.fromStart[0];
  const d = group.arms.find(row => row.arm === 'D');
  assert.equal(d.highestTestedClean,16);
  assert.equal(d.firstHigherRepeatedDirty,64);
  assert.deepEqual(group.issues,[]);
  assert.equal(summary.rows.find(row => row.arm === 'D').rawLayout,sha('D16'));
  const delta = summary.comparisons.find(r => r.pair === 'AD' && r.count === 16);
  assert.equal(delta.deltas.totalCpuPct.medianImprovementPct,15);
  assert.ok(delta.cpuThresholdOnly);
  assert.ok(delta.regressions.includes('rssMiB'));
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
  const d = result => result[0].arms.find(x => x.arm === 'D').highestTestedClean;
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

function editing(job) {
  const full = job.kind === 'workload';
  const wav = {sha:sha('wav'),elapsedMs:50};
  const layout = sha('source');
  return {
    ...base(job), modules:64, setup:{loaded:Array(64).fill({})},
    startMode:full ? 'settled':'immediate', durationSec:full ? 300:24, cpuAfter:full ? 15:undefined,
    checks:[{ok:true}], failures:[], sustained:{ elapsedSec:full ? 300:24, captureFlow:{},
      clean:true,cleanFromStart:null, horizon:{max:90}, editorAfterFrameMs:{p50:1,p95:4,p99:6,max:8},
      probe:{},cpu:{complete:false,pct:80},endingCpu:full ? {complete:true,pct:90}:undefined },
    exportSemanticLayoutHash:sha('export'),
    exports:{first:wav,second:wav,deterministic:true,sourceLayoutHash:layout,secondLayoutHash:layout,finalLayoutHash:layout},
  };
}

test('editor and note evidence retain WAVs, masked startup and CPU continuity', t => {
  const {out,state,put} = fixture(t);
  for (const kind of ['workload','startup']) {
    for (const job of web(kind,'ACD')) put(job,[editing(job)]);
  }
  const note = {note:{valid:true},engineMs:10,outputMs:null,horizon:40};
  const wav = {sha:sha('input')};
  for (const job of web('input','ACD')) {
    put(job,[{...base(job),mode:'control',horizon:'lock',warmup:14000,results:Array(12).fill(note),offline:[wav,wav]}]);
  }
  const summary = summarize(out,state);
  const edit = summary.rows.find(r => r.kind === 'workload');
  assert.equal(edit.values.totalCpuPct,null);
  assert.equal(edit.values.endingCpuPct,90);
  assert.equal(edit.fromStart,'unverifiable');
  assert.ok(summary.comparisons.every(c => c.wavMatches === 3));
  assert.equal(summary.rows.find(r => r.kind === 'input').values.engineP99Ms,10);
  const altered = structuredClone(summary.rows);
  altered[0].version = 'other';
  altered[1].semanticLayout = 'changed';
  altered[2].outputRate = 44100;
  const excluded = pairedDeltas(altered).flatMap(d => d.excluded);
  assert.ok(excluded.some(x => x.reason === 'Layout differs'));
  assert.ok(excluded.some(x => x.reason === 'Runtime differs'));
});

test('external summaries require a full schedule and independently validated Acid parity', t => {
  const {out,state,put} = fixture(t);
  const rows = acidTrials().map(job => ({
    ...job, status:'ok', buildHash:builds.D.browser.buildHash, placements:placements({...job,kind:'acid'}),
    outputRate:48000, outputChannels:2, readyMs:1, liveMs:4000, exportMs:2, exportPeak:.2,
    rounds:Array(375).fill(2), roundMs:2,p50:2,p95:2,p99:2,max:2,overBudget:0,
    blocks:Array(job.count).fill(375),peaks:Array(job.count).fill(.5), minBlocks:375,
    liveFrames:192000,liveXruns:0,leadFrames:2432,masked:false,healthEvents:0,
    routing:{lostBlocks:0,skippedBlocks:0,sinkErrors:0,sinkWorkerFailures:0},
    pcmSha256:sha('audio'), layoutHash:sha(job.arm), semanticLayoutHash:sha('same'),
  }));
  const dir = put(schedule('acid')[0],rows);
  const meta = { buildHash:builds.D.browser.buildHash,
    parity:{ samples:384000,peak:.1,maxError:0,different:0,pcmSha256:acidPcmSha256 },
    artifacts:{acid:{sha256:sha('acidiframe')},'acid-wasm':{sha256:sha('acidwasm')}} };
  writeJson(join(dir,'raw.jsonl.meta.json'),meta);
  const summary = acidSummary(rows,meta);
  writeJson(join(dir,'raw.jsonl.summary.json'),summary);
  diagnosticFixture({state,put},'asset');
  assert.ok(evidenceFor(out,state).every(r => r.external));
  writeJson(join(dir,'raw.jsonl.summary.json'),{...summary,trials:1});
  assert.ok(evidenceFor(out,state)[0].issue);
});

test('pack preserves every structured byte after redaction and bounds each gzip part', async t => {
  const {temp,out,state,put} = fixture(t);
  const job = web('capacity','D')[0];
  const dir = put(job,[capacity(job)]);
  const config = join(temp,'private.json');
  writeJson(config,{builds:{D:{dist:temp}}});
  writeJson(join(out,'journal.json'),state);
  const original = JSON.stringify({source:temp, detail:'x'.repeat(1_100_000)});
  writeFileSync(join(dir,'trace.json'),original);
  writeFileSync(join(dir,'operator.log'),'private');
  const result = await main(['--report','--out',out]);
  assert.equal(result.complete,false);
  const dest = join(temp,'archive');
  await main(['--pack',dest,'--out',out,'--config',config]);
  const index = JSON.parse(readFileSync(join(dest,'index.json')));
  const file = index.files.find(f => f.name.endsWith('trace.json'));
  assert.equal(file.originalSha256,sha(original));
  assert.equal(file.parts.length,2);
  assert.ok(!index.files.some(f => f.name.endsWith('.log')));
  const uncompressed = Buffer.concat(file.parts.map(([name,hash]) => {
    const part = readFileSync(join(dest,name));
    assert.equal(sha(part),hash);
    assert.ok(part.length < 1024**2);
    return gunzipSync(part);
  }));
  assert.equal(sha(uncompressed),file.sha256);
  assert.equal(JSON.parse(uncompressed).source,'<local>');
  assert.throws(() => pack(out,config,join(temp,'overflow'),1024),/limit/);
});

function diagnosticFixture({state,put}, path, complete = true) {
  const root = join(put(schedule('diagnostics')[0]),'diagnostics');
  mkdirSync(root);
  const inventory = {};
  const assets = JSON.stringify([{path}]);
  for (const [arm,{browser}] of Object.entries(builds)) {
    writeFileSync(join(root,arm+'-assets.json'),assets);
    inventory[arm] = {buildHash:browser.buildHash,assetsHash:sha(assets)};
  }
  const raw = JSON.stringify({status:'ok',path})+'\n';
  writeFileSync(join(root,'raw.jsonl'),raw);
  state.attempts.at(-1).rawSha256 = sha(raw);
  writeJson(join(root,'summary.json'),{complete,settings,planned:1,rows:[{}],builds:inventory,
    raw:{bytes:Buffer.byteLength(raw),sha256:sha(raw)}});
  return root;
}

function unpack(dest, folder, index) {
  for (const file of index.files) {
    const bytes = Buffer.concat(file.parts.map(([part,hash]) => {
      const gzip = readFileSync(join(dest,part));
      assert.equal(sha(gzip),hash);
      return gunzipSync(gzip);
    }));
    assert.equal(sha(bytes),file.sha256);
    const path = join(folder,file.name);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,bytes);
  }
}

test('published evidence rebuilds the same report after redacting raw records and diagnostic assets', async t => {
  const context = fixture(t);
  const {temp,out,state,put} = context;
  const config = join(temp,'private.json');
  writeJson(config,{builds:{D:{dist:temp}}});
  for (const kind of ['workload','startup']) {
    const job = web(kind,'D')[0];
    put(job,[{...editing(job),dist:temp,wublBenchDir:join(temp,'package')}]);
  }
  const diagnostics = diagnosticFixture(context, temp);
  const journal = join(out,'journal.json');
  writeJson(journal,state);
  const original = readFileSync(journal);
  const before = await main(['--report','--out',out]);
  assert.ok(before.series.diagnostics.complete && before.series.workload.verified === 1);
  const dest = join(temp,'archive'), folder = join(temp,'public');
  const index = pack(out,config,dest);
  assert.deepEqual(readFileSync(journal),original);
  for (const file of index.files) {
    assert.equal(file.originalSha256,sha(readFileSync(join(out,file.name))));
    if (file.name.endsWith('raw.jsonl')) assert.notEqual(file.sha256,file.originalSha256);
  }
  unpack(dest,folder,index);
  const rebuilt = await main(['--report','--out',folder]);
  assert.deepEqual(rebuilt,before);
  assert.deepEqual(readFileSync(join(folder,'report.json')),readFileSync(join(out,'report.json')));
  const publicJournal = JSON.parse(readFileSync(join(folder,'journal.json')));
  const [first] = publicJournal.attempts;
  const raw = join(folder,first.dir,'raw.jsonl');
  assert.equal(first.rawSha256,sha(readFileSync(raw)));
  assert.equal(JSON.parse(readFileSync(raw)).dist,'<local>');
  writeFileSync(raw,'{}\n');
  assert.match(evidenceFor(folder,publicJournal)[0].issue,/changed after collection/);
  writeFileSync(join(diagnostics,'A-assets.json'),'tampered');
  assert.throws(() => pack(out,config,join(temp,'altered')), /evidence missing or changed/);
});

test('packing preserves an incomplete checkpoint and rejects changed private rows', async t => {
  const context = fixture(t);
  const {temp,out,state,put} = context;
  const config = join(temp,'private.json');
  writeJson(config,{builds:{D:{dist:temp}}});
  const job = web('capacity','D')[0];
  const dir = put(job,[capacity(job)]);
  put(web('startup','A')[0],null,'interrupted');
  diagnosticFixture(context, temp, false);
  writeJson(join(out,'journal.json'),state);
  await main(['--report','--out',out]);
  const dest = join(temp,'archive'), folder = join(temp,'public');
  unpack(dest,folder,pack(out,config,dest));
  const result = await main(['--report','--out',folder]);
  assert.deepEqual(result.series.diagnostics.unverified,['diagnostics']);
  writeFileSync(join(dir,'raw.jsonl'),'tampered');
  assert.throws(() => pack(out,config,join(temp,'altered')), /evidence missing or changed/);
});
