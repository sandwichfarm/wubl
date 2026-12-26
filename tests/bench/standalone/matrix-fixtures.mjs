import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { schedule, artifactArm, workerMode, revisions } from './plan.mjs';
import { sha, rawDigest, receipts } from './manifest.mjs';
import { projections } from './chains.mjs';
import { lockedPlayback } from './delivery.mjs';
import { writeProcessFixture } from './process-fixtures.mjs';
import { writeGraphFixture } from './capacity-fixtures.mjs';
import { approvedPlan, interval, startJournal, writeJson } from './journal.mjs';
import { syntheticExport, syntheticInput } from '../acid-flow/test-inputs.mjs';

export const builds = Object.fromEntries([...('ABCDI')].map(arm => {
  const browser = { buildHash:sha(arm), hashFormat:'tree-v1' };
  const helper = { signature:sha('native'+arm) };
  return [arm, {
    browser, desktop:{...browser, helperHash:sha(arm+'helper')}, revision:revisions[arm] ?? '5'.repeat(40),
    plain:{buildHash:sha(arm+'-plain')}, stage:{ receipt:{helper} },
  }];
}));

export const manifest = {
  builds, runtime:{browser:{version:'test'}}, configDigest:sha('config'), harnessDigest:sha('suite'),
  policy:{workers:true,pins:['b'.repeat(64)],reason:'fixture'},
};

function placements(job) {
  const { arm,count,kind } = job;
  const fixture = lockedPlayback(job) ? 'chains' : kind === 'input' ? 'input' : 'workload';
  return projections(arm,count,fixture).map((projection,i) => {
    const role = i%2 ? 'fx-saturate' : fixture === 'input' ? 'poly' : 'acid';
    const artifactHash = role === 'fx-saturate' && projection === 'iframe' ? 'c'.repeat(64) : sha(role+projection);
    const pin = projection ? { protocol:'flow', projection, hash:artifactHash } : null;
    const id = (i%2 ? 'ref-fx-' : 'ref-acid-') + Math.floor(i/2);
    return { id, kind:role, pin, mounted:pin, encoding:'f32', artifactHash };
  });
}

export function base(job) {
  const {arm,trial,count} = job;
  const semanticLayoutHash = sha('graph'+count);
  const projection = ['P','R'].includes(arm) ? 'I' : arm;
  return {
    ...builds[artifactArm(arm)][job.target], arm,trial,
    layoutHash:arm < 'D' ? semanticLayoutHash : sha(projection+count), semanticLayoutHash,
    outputRate:48000, outputChannels:2, channel:job.target === 'desktop' ? 'electron-native' : 'chromium',
    driver:job.target === 'desktop' ? 'simulated' : 'muted-web',
    version:'test', placements:placements(job), mode:'adaptive', throttle:1,
  };
}

export function capacity(job) {
  const N = job.count, secs = job.kind === 'sustained' ? 300 : 15;
  const blocks = Math.ceil(secs * 48000 / 512);
  const quiet = {xruns:0,skipped:0,lost:0};
  const counters = { at:512,until:512,depth:0,maskedClocks:0,quietCommands:0 };
  const phases = {};
  for (const phase of ['startup','steady','drain']) {
    phases[phase] = { clocks:2,mismatches:0,counters:{...counters},minLead:2432,maxLead:2432 };
  }
  return {
    ...base(job), N, secs, mode:'lock', layout:'acid', throttleScope:'page', trackLimit:64,
    experiment:{ QUERY:'', WUBL_SINK_WORKER:'', WUBL_RUNTIME_WORKER:'', PROFILE:'', WEB_TIMING:'' },
    built:{tracks:N/2,modules:N}, streaming:N, peak:.2, adaptiveQuality:false, reduced:0,
    clockProof:{ native:false,lock:40,complete:true,phases }, horizonMax:40,
    ...quiet, startup:quiet, drain:{...quiet,late:null,nativeLost:null,dropped:null},
    expectedReplies:blocks, scheduled:blocks, reply:{ n:blocks,median:2,p95:3,p99:4,max:5 },
    moduleSends:blocks*N, moduleReplies:blocks*N, modulesExpected:N,
    noteOns:Array(N/2).fill(5), trackPeaks:Array(N/2).fill(.1), silentTracks:[],
    overdueMissingModuleReplies:0, duplicateModuleReplies:0, missingModuleReplies:0,
    overdueIncomplete:0, latePcmReplies:0, postCallbackReceipts:0, schedulerSkipped:0,
    clean:true, cleanFromStart:true, audioSec:secs,
    cpu:{ complete:true, pct:job.arm === 'D' ? 85 : 100 }, rssMiB:job.arm === 'D' ? 150 : 120,
  };
}

export const web = (kind,arms) => schedule().filter(job => job.kind === kind && job.target === 'browser' && arms.includes(job.arm));

export function editing(job) {
  const full = job.kind === 'workload';
  const wav = syntheticExport(job.arm === 'I' ? 80 : 100);
  const layout = sha('source');
  const transitionTimings = Array.from({length:full ? 1200 : 96},(_,slot) => ({
    slot, mode:slot%2 ? 'ARRANGE':'MIX', actualView:slot%2 ? 'timeline':'mix',
    visible:true, intendedMs:slot*250, startedMs:slot*250+1, latenessMs:1,
    js:2, afterFrameMs:16, roundTripMs:18,
  }));
  return {
    ...base(job), modules:64, setup:{loaded:Array(64).fill({})},
    startMode:full ? 'settled':'immediate', durationSec:full ? 300:24, cpuAfter:full ? 15:undefined,
    checks:[{ok:true}], failures:[], sustained:{ elapsedSec:full ? 300:24, captureFlow:{},
      clean:true,cleanFromStart:full ? true : null, horizon:{max:90}, transitionTimings, editorAfterFrameMs:{p50:16,p95:16,p99:16,max:16},
      editor:{complete:true,planned:full?1200:96,observed:full?1200:96,missed:0,jsBudgetMs:8,jsOverBudget:0}, editorMissed:0,
      probe:{},cpu:{complete:false,pct:80},endingCpu:full ? {complete:true,pct:90}:undefined },
    exportSemanticLayoutHash:sha('export'),
    exports:{first:wav,second:wav,deterministic:true,sourceLayoutHash:layout,secondLayoutHash:layout,finalLayoutHash:layout},
  };
}


function instruments(dir, job, rows, alter, fastArm) {
  const mutate = record => {
    if (!lockedPlayback(job)) record.config.fixture = job.kind === 'input' ? 'input' : 'workload';
    record.admission.elapsedMs = 2200;
    record.admission.records = Array.from({length:job.count},() => ({
      reused:!lockedPlayback(job), attempts:1, status:'streaming', mounted:100, streaming:160,
    }));
    if (job.kind === 'input') record.graph.roster[0].kind = 'poly';
    if (record.config.relay) record.graph.relay.bytes = 1024;
    record.receipt.signature = builds[artifactArm(job.arm)].stage.receipt.helper.signature;
    alter?.(record);
  };
  const observation = writeGraphFixture(dir, job, { workerMode:workerMode(job,manifest.policy), mutate });
  const host = job.target === 'desktop' ? 'desktop' : 'web';
  const rates = job.arm === fastArm ? [25,450,300,50,25] : [100,450,300,100,50];
  if (host === 'desktop') rates.push(90);
  const durationMs = job.kind === 'workload' || job.kind === 'sustained' ? 300000 : 15000;
  writeProcessFixture(dir,{rates,durationMs,host});
  for (const row of rows) {
    row.observation = observation;
    if (job.kind === 'input') Object.assign(row,syntheticInput(job.horizon, host, observation.skewBoundMs));
  }
}

export function fixture(t, fastArm = 'D') {
  const temp = mkdtempSync(join(tmpdir(), 'evidence-'));
  t.after(() => rmSync(temp,{recursive:true,force:true}));
  const state = startJournal(manifest,0);
  const out = join(temp,'run');
  mkdirSync(out);
  writeJson(join(out,'plan.json'),approvedPlan());
  const seal = attempt => {
    const dir = join(out,attempt.dir);
    attempt.files = receipts(dir);
    attempt.rawSha256 = rawDigest(dir,attempt.job.kind);
  };
  function put(job, rows, status='recorded', alter) {
    const dir = join(out,job.id);
    mkdirSync(dir);
    const machine = {power:'ac',thermalWarnings:0};
    const begin = state.attempts.length*10;
    state.attempts.push({job, status, dir:job.id, before:machine, after:machine, begin, end:begin+1,
      deadline:interval(state,{job,now:begin}), child:{code:status==='failed'?1:0}});
    if (rows && job.arm) instruments(dir,job,rows,alter,fastArm);
    if (rows) writeFileSync(join(dir,'raw.jsonl'), rows.map(row => JSON.stringify(row)+'\n').join(''));
    seal(state.attempts.at(-1));
    return dir;
  }
  return {temp,out,state,put,seal};
}
