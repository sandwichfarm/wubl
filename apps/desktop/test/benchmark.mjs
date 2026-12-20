// Existing invocation: node apps/desktop/test/benchmark.mjs BASELINE_DIST OUTPUT_DIR
// Paired native packages: WUBL_BENCH_BASELINE_DIR=... WUBL_BENCH_FEATURE_DIR=... DIST=FEATURE_DIST
//   TRIALS=3 node apps/desktop/test/benchmark.mjs BASELINE_DIST OUTPUT_DIR
// Each round runs serially, alternating order; results retain the existing per-mode JSON files.
import { legacyPrototype } from '../../../tests/bench/sweep/production-config.mjs';
import { installProbe, prepareStartupProbe } from '../../../tests/bench/sweep/probe.mjs';
import { awaitOpenCounters, openCounters, installClockProof, validClockProof } from '../../../tests/bench/sweep/clock-proof.mjs';
import { installNativeTiming } from '../../../tests/bench/sweep/native-timing.mjs';
import { artifacts, verifyArtifacts } from '../../../tests/bench/sweep/artifacts.mjs';
import { layoutHash as hashLayout } from '../../../tests/bench/sweep/lib.mjs';
import { RINGS } from '../../../packages/engine/src/mix.ts';
import { launchBenchmark, ready, starter, exportScene } from './session.mjs';
import { playbackClean, startupClean, summarizeDesktop } from './benchmark-assessment.mjs';
export { playbackClean, summarizeDesktop } from './benchmark-assessment.mjs';
import { cpus,release } from 'node:os';
import { redactDiagnostic, redactObject } from './benchmark-privacy.mjs';
import { resolve,join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { writeFileSync,readFileSync,existsSync,mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { executable,root,resources,dir as defaultPackageDir } from '../paths.mjs';

// Cumulative CPU and RSS across descendants of the tested browser or Electron root.
// macOS ps prints CPU time as mm:ss.hh for these short-lived processes.
function sample(pid) {
  if(process.platform!=='darwin')return null;
  const rows=execFileSync('ps',['-axo','pid=,ppid=,rss=,time='],{encoding:'utf8'}).trim().split('\n').map(l=>l.trim().split(/\s+/));
  const ids=new Set([String(pid)]);
  for(let n=0;n<10;n++) for(const [id,parent] of rows) if(ids.has(parent))ids.add(id);
  let rss=0;
  const processes={};
  for(const [id,,kb,duration] of rows) if(ids.has(id)){
    rss+=Number(kb)/1024;
    processes[id]=duration.split(':').reduce((n,s)=>n*60+Number(s),0);
  }
  return {rss,processes,now:performance.now()};
}

async function deadline(promise,ms,label) {
  let timer;
  try { return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`${label} timed out`)),ms);})]); }
  finally {clearTimeout(timer);}
}

const measureDense = async()=>{
      const s=window.__wubl, st=s.studio;
      const diagnostics = ({diag,final,buffers,micros,nativeMargins,stats}) => {
        if (!diag || !final) return null;
        const delta=key=>Number.isFinite(diag[key]) && Number.isFinite(final[key]) ? final[key]-diag[key] : null;
        return {buffer:[...buffers],workMicros:stats(micros),calls:delta('callbacks'),
          late:delta('late'),dropped:delta('dropped'),lost:delta('lost'),
          marginFrames:final.margin,marginSamples:stats(nativeMargins),sampleMeaning:'workMicros samples the reported maximum callback time; marginSamples sample reported margin, not each callback'};
      };
      const currentMix = () => ({horizon:st.horizonLock ?? st.horizonMs,liveLatencyMs:st.liveLatencyMs,
        outputName:st.output?.name ?? null,streaming:s.devices.filter(d=>d.status==='streaming').length});
      const startupEnd={xruns:st.xruns,lost:st.lostBlocks,skipped:window.__wublProbe.startupSkipped,native:st.audio?.diagnostics && {...st.audio.diagnostics}};
      window.__clockProof.mark('steady');
      window.__wublNativeTiming?.steady();
      const startX=st.xruns, first=st.audibleFrame, lost0=st.lostBlocks;
      let peak=0,previousX=startX,lastTick=performance.now();
      const bad=new Set(), uiDelay=[],fps=new Set(), horizons=[];
      let fixedQuality=!('performanceReport' in st) && !('setAdaptiveQuality' in st) &&
        st.devices instanceof Map && st.devices.size===16 && [...st.devices.values()].every(device=>!('quality' in device));
      let reduced=0, adaptiveSeen=false, qualitySamples=0, qualityMissing=0;
      const start=performance.now(),buffers=new Set(),micros=[],nativeMargins=[];
      const diag=st.audio?.diagnostics && {...st.audio.diagnostics};
      while(performance.now()-start<20000){
        await new Promise(r=>setTimeout(r,50));
        const tick=performance.now(); uiDelay.push(Math.max(0,tick-lastTick-50)); lastTick=tick;
        if(st.xruns>previousX)bad.add(Math.floor((tick-start)/1000)); previousX=st.xruns;
        peak=Math.max(peak,...st.meters.master);
        if(Number.isFinite(st.horizonMs))horizons.push(st.horizonMs);
        if(fixedQuality && (('performanceReport' in st) || ('setAdaptiveQuality' in st) ||
          !(st.devices instanceof Map) || st.devices.size!==16 || [...st.devices.values()].some(device=>'quality' in device))) fixedQuality=false;
        const report=st.performanceReport;
        if(report && typeof report.adaptiveQuality==='boolean' && Number.isFinite(report.reduced)){
          qualitySamples++;
          fps.add(report.fps);
          reduced=Math.max(reduced,report.reduced);
          adaptiveSeen ||= report.adaptiveQuality;
        } else if(!fixedQuality) qualityMissing++;
        const d=st.audio?.diagnostics;
        if(d){if(Number.isFinite(d.buffer))buffers.add(d.buffer);if(Number.isFinite(d.maxMicros))micros.push(d.maxMicros);if(Number.isFinite(d.margin))nativeMargins.push(d.margin);}
      }
      const elapsed=performance.now()-start, endFrame=st.audibleFrame, final=st.audio?.diagnostics && {...st.audio.diagnostics};
      const endX=st.xruns, endLost=st.lostBlocks;
      window.__clockProof.mark('drain');
      window.__wublNativeTiming?.drain();
      window.__wublProbe.pause();
      // Keep playback running while already scheduled blocks finish and their output is consumed.
      await new Promise(r=>setTimeout(r,250));
      function stats(values){
        values.sort((a,b)=>a-b);
        const q=n=>values[Math.max(0,Math.ceil(values.length*n)-1)];
        return {n:values.length,p05:q(.05),median:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
      }
      const statsByBlock=window.__wublProbe.finish();
      const nativeTiming=window.__wublNativeTiming?.finish() ?? null;
      const clockProof=window.__clockProof.finish();
      s.togglePlay();
      return {...statsByBlock,nativeTiming,clockProof,startupEnd,elapsed,frames:endFrame-first,bytes:statsByBlock.moduleReplies*4096,
        xruns:endX-startX,badSeconds:bad.size,uiDelay:stats(uiDelay),displayFps:[...fps],
        horizonMax:horizons.length ? Math.max(...horizons) : null,
        fixedQuality,qualitySamples,qualityMissing,adaptiveQuality:qualitySamples ? adaptiveSeen : null,reduced:qualitySamples ? reduced : null,
        lost:Number.isFinite(endLost) ? endLost-lost0 : null,
        ...currentMix(),peak,
        native:diagnostics({diag,final,buffers,micros,nativeMargins,stats})};
    };

const measureStress = async baseline=>{
      const s=window.__wubl, st=s.studio;
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      if(baseline) { if (st.node?.port) st.node.port.postMessage({t:'quiet',until:0,reset:true}); else st.audio?.send?.({t:'quiet',until:0,reset:true}); }
      s.seek(56*3840);s.togglePlay();await wait(600);
      const runs=[];
      for(const [lock,stall] of [[40,25],[40,50],[40,100],[20,0],[10,0],[null,100]]){
        s.setHorizonLock(lock);
        await wait(350);
        const start=performance.now(),x=st.xruns;
        while(performance.now()-start<stall){ /* Deliberately stall the page for the diagnostic. */ }
        await wait(stall?500:2000);
        runs.push({lock,stall,xruns:st.xruns-x,horizon:s.horizon});
      }
      s.togglePlay();s.setHorizonLock(40);
      return runs;
    };

const measureLive = async()=>{
      const s=window.__wubl, st=s.studio;
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      s.track=0;s.setMaster(-30);
      const ctx=st.ctx;
      let observed=0;
      if(ctx){
        const url=URL.createObjectURL(new Blob([`class Probe extends AudioWorkletProcessor {
          last=0;
          process(input) {
            const l=input[0][0],r=input[0][1];
            if(l)for(let i=0;i<l.length;i++) if(Math.max(Math.abs(l[i]),Math.abs(r[i]))>0.001){
              if(currentFrame+i-this.last>4096)this.port.postMessage(currentFrame+i);
              this.last=currentFrame+i;
            }
            return true;
          }
        } registerProcessor('probe',Probe);`],{type:'text/javascript'}));
        await ctx.audioWorklet.addModule(url);URL.revokeObjectURL(url);
        const probe=new AudioWorkletNode(ctx,'probe');
        (st.node??st.audio.node).connect(probe).connect(ctx.destination);
        probe.port.onmessage=e=>{observed=e.data;};
      }
      const onset=()=>ctx?observed:st.audio.diagnostics.onset;
      const handler=st.onAudio?'onAudio':'onWorklet';
      const original=st[handler];
      let lastClock=performance.now();
      st[handler]=function(m){
        if(m.t==='clock')lastClock=performance.now();
        return original.call(this,m);
      };
      await wait(2000);
      const probes=[];
      for(let i=0;i<8;i++){
        const prior=onset(),at=st.audibleFrame,age=performance.now()-lastClock;
        s.noteOn(42,1);await wait(70);s.noteOff(42);await wait(350+i*3);
        probes.push({at,age,onset:onset(),ms:onset()>prior?(onset()-at)/48-age:null});
      }
      st[handler]=original;
      return probes;
    };

function verifyOptions({repetitions,baselinePackage,featurePackage,modes}) {
  if (process.env.WUBL_BENCH_HARDWARE === '1') throw Error('Hardware output is prohibited; use the simulated native clock');
  assert.ok(Number.isInteger(repetitions) && repetitions > 0, 'TRIALS must be a positive integer');
  if (!!baselinePackage !== !!featurePackage) throw Error('Set both WUBL_BENCH_BASELINE_DIR and WUBL_BENCH_FEATURE_DIR');
  if (baselinePackage && (process.env.WUBL_BENCH_EXECUTABLE || process.env.WUBL_BENCH_RESOURCES || process.env.WUBL_BENCH_DIR)) throw Error('Paired package directories cannot be combined with a single-package override');
  if (new Set(modes).size !== modes.length) throw Error('MODES must not contain duplicates');
  if (!modes.every(mode=>['baseline','web','desktop','desktop-baseline','desktop-feature'].includes(mode))) throw Error('Unknown benchmark mode');
  if (modes.some(mode=>mode.startsWith('desktop-')) && !baselinePackage) throw Error('Paired desktop modes require both package directories');
}
function verifyBuild({build,selectedDir,selectedExecutable}) {
  if (!process.env.WUBL_BENCH_EXECUTABLE && !selectedDir) assert.equal(build.web,build.desktop);
  if (process.env.WUBL_REQUIRE_PACKAGE_MATCH === '1') assert.equal(build.web,build.desktop,'Packaged studio must match DIST');
  assert.ok(existsSync(selectedExecutable));
}
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const packageResources=dir => join(dir,process.platform==='darwin'?'wubl.app/Contents/Resources':'resources');
const packageExecutable=dir => join(dir,process.platform==='darwin'?'wubl.app/Contents/MacOS/wubl':process.platform==='win32'?'wubl.exe':'wubl');
const helperName=process.platform==='win32'?'wubl-audio.exe':'wubl-audio';

function packageIdentity(directory) {
  const res=packageResources(directory);
  return {index:sha(resolve(res,'app/studio/index.html')), helper:sha(resolve(res,helperName)), executable:sha(packageExecutable(directory))};
}
function packageSelection({mode,baselinePackage,featurePackage,selectedDir}) {
  if (!mode.startsWith('desktop')) return null;
  if (mode==='desktop-baseline') return baselinePackage;
  if (mode==='desktop-feature') return featurePackage;
  if (selectedDir) return selectedDir;
  return process.env.WUBL_BENCH_RESOURCES || process.env.WUBL_BENCH_EXECUTABLE ? null : defaultPackageDir;
}
function makeIdentity({mode,base,featureDist,baselinePackage,featurePackage,selectedDir,selectedExecutable}) {
  const dist=mode==='baseline' || mode==='desktop-baseline' ? base : featureDist;
  const packageDir=packageSelection({mode,baselinePackage,featurePackage,selectedDir});
  const exe=mode.startsWith('desktop') ? (packageDir ? packageExecutable(packageDir) : selectedExecutable) : null;
  return {dist,packageDir,exe,identity:artifacts(dist,packageDir)};
}
function artifactConfig({base,featureDist,baselinePackage,featurePackage}) {
  const selectedDir=process.env.WUBL_BENCH_DIR || featurePackage;
  const selectedResources=process.env.WUBL_BENCH_RESOURCES || (selectedDir ? packageResources(selectedDir) : resources);
  const selectedExecutable=process.env.WUBL_BENCH_EXECUTABLE || (selectedDir ? packageExecutable(selectedDir) : executable);
  const build={platform:process.platform,os:release(),cpu:cpus()[0].model,arch:process.arch,
    baseline:sha(resolve(base,'index.html')), web:sha(resolve(featureDist,'index.html')),
    desktop:sha(resolve(selectedResources,'app/studio/index.html')), helper:sha(resolve(selectedResources,helperName))};
  verifyBuild({build,selectedDir,selectedExecutable});
  const packages=baselinePackage ? {baseline:packageIdentity(baselinePackage),feature:packageIdentity(featurePackage)} : null;
  const identityFor=mode=>makeIdentity({mode,base,featureDist,baselinePackage,featurePackage,selectedDir,selectedExecutable});
  if (packages) {
    assert.equal(packages.baseline.index,build.baseline,'Baseline packaged studio must match BASELINE_DIST');
    assert.equal(packages.feature.index,build.web,'Feature packaged studio must match DIST');
    for (const mode of ['desktop-baseline','desktop-feature']) {
      const proof=identityFor(mode).identity;
      assert.ok(proof.buildHash && proof.nativeBuildHash && proof.helperHash && proof.desktopHostHash, 'Packaged artifact proof incomplete');
      assert.equal(proof.buildHash,proof.nativeBuildHash,'Packaged studio assets must match the selected DIST');
    }
  }
  const packageFor=mode=>mode==='desktop-baseline' ? baselinePackage : mode==='desktop-feature' ? featurePackage : selectedDir;
  return {build,packages,identityFor,packageFor,defaultExecutableHash:sha(selectedExecutable)};
}
if (legacyPrototype(process.env)) throw Error('Prototype DSP settings are unsupported in production benchmarks');

function benchmarkConfig() {
  const base=resolve(process.argv[2] || 'test-results/base-53b4120/apps/studio/dist');
  const featureDist=resolve(process.env.DIST || resolve(root,'../studio/dist'));
  const dir=resolve(process.argv[3] || 'test-results/comparison');
  const repetitions=Number(process.env.TRIALS || 5);
  const baselinePackage=process.env.WUBL_BENCH_BASELINE_DIR;
  const featurePackage=process.env.WUBL_BENCH_FEATURE_DIR;
  const modes=(process.env.MODES || (baselinePackage ? 'desktop-baseline,desktop-feature' : 'baseline,web,desktop')).split(',');
  verifyOptions({repetitions,baselinePackage,featurePackage,modes});
  mkdirSync(dir,{recursive:true});
  const {build,packages,identityFor,packageFor,defaultExecutableHash}=artifactConfig({base,featureDist,baselinePackage,featurePackage});
  const commonConfig={throttle:Number(process.env.THROTTLE || 1),channel:process.env.CHANNEL || 'headless-shell',
    sinkWorker:process.env.WUBL_SINK_WORKER === '1',runtimeWorker:process.env.WUBL_RUNTIME_WORKER === '1',
    profile:process.env.PROFILE ?? '', startupProfile:process.env.STARTUP ?? '',
    packagedStudioMatchesWeb:build.desktop===build.web, packages};
  assert.ok(Number.isFinite(commonConfig.throttle) && commonConfig.throttle >= 1, 'THROTTLE must be >= 1');
  const configFor=mode=>({...commonConfig,mode,executable:mode==='desktop-baseline' ? packages.baseline.executable : mode==='desktop-feature' ? packages.feature.executable : mode==='desktop' ? defaultExecutableHash : null});
  return {base,dir,repetitions,baselinePackage,modes,build,commonConfig,packageFor,configFor,identityFor};
}

async function openBenchmark({base,packageFor}, mode) {
  const previous=process.env.WUBL_BENCH_DIR;
  if(mode.startsWith('desktop') && packageFor(mode)) process.env.WUBL_BENCH_DIR=packageFor(mode);
  try { return await launchBenchmark(mode.startsWith('desktop') ? 'desktop' : mode,{base}); }
  finally { if(previous === undefined) delete process.env.WUBL_BENCH_DIR; else process.env.WUBL_BENCH_DIR=previous; }
}

function assessDense({dense,startup,before,after,mode,partial}) {
    const startupEnd=dense.startupEnd;
    const startupXruns=Number.isFinite(startupEnd.xruns)&&Number.isFinite(startup.xruns) ? startupEnd.xruns-startup.xruns : null;
    const startupLost=Number.isFinite(startup.lost)&&Number.isFinite(startupEnd.lost) ? startupEnd.lost-startup.lost : null;
    const startupNative=startup.native&&startupEnd.native ? Object.fromEntries(['callbacks','late','dropped','lost'].map(k=>[k,Number.isFinite(startup.native[k])&&Number.isFinite(startupEnd.native[k]) ? startupEnd.native[k]-startup.native[k] : null])) : null;
    if(before&&after) {
      const a=Object.keys(before.processes), b=Object.keys(after.processes);
      dense.cpuComplete=a.length>0 && a.length===b.length && Number.isFinite(before.now) && Number.isFinite(after.now) && after.now>before.now &&
        a.every(pid=>Object.hasOwn(after.processes,pid) && Number.isFinite(before.processes[pid]) && Number.isFinite(after.processes[pid]) && after.processes[pid]>=before.processes[pid]);
      dense.cpuPct=dense.cpuComplete ? b.reduce((sum,pid)=>sum+after.processes[pid]-before.processes[pid],0)*100000/(after.now-before.now) : null;
      dense.rssMiB=after.rss;
    }
    dense.startupXruns=startupXruns; dense.startupLost=startupLost; dense.startupSkipped=startupEnd.skipped; dense.startupNative=startupNative;
    partial.dense=dense;
    if (dense.native && dense.nativeTiming?.steady?.maxMicros) {
      dense.native.workMicros=dense.nativeTiming.steady.maxMicros;
      dense.native.sampleMeaning='maxMicros is an interval maximum collected from each delivered native meter';
    }
    assert.ok(dense.adaptiveQuality !== true && !(dense.reduced > 0),'Adaptive quality changed the workload');
    assert.ok(dense.peak>0.001 && dense.streaming===16 && dense.reply.n>1700 && dense.events>500,JSON.stringify(dense));
    assert.ok(dense.expectedReplies >= 0.96*20*48000/512 && dense.moduleSends===dense.expectedReplies*16,'Dense workload did not schedule all modules');
    assert.ok(openCounters(dense.clockProof,'startup','steady','drain'),'Mixer quiet window overlapped dense playback');
    assert.ok(validClockProof(dense.clockProof,mode.startsWith('desktop'),40),'Observed audio targets did not match the horizon lock');
    assert.equal(dense.horizon,40,'Horizon lock changed during dense playback');
    dense.clean = playbackClean(dense,mode.startsWith('desktop'),partial.config);
    const startStatus=startupClean(dense,mode.startsWith('desktop'));
    dense.cleanFromStart = dense.clean === false || startStatus === false ? false
      : dense.clean === null || startStatus === null ? null : true;
}

async function trial(context,mode,round) {
  const {dir,build,configFor,identityFor}=context;
  const {dist,packageDir,exe,identity}=identityFor(mode);
  const verifyExecutable=()=>{ if (exe) assert.equal(createHash('sha256').update(readFileSync(exe)).digest('hex'),configFor(mode).executable,'Executable changed during playback'); };
  verifyArtifacts(identity,dist,packageDir);
  verifyExecutable();
  const {page,pid,info,version,close,errors}=await openBenchmark(context,mode);
  const partial={info,version,config:configFor(mode),artifactIdentity:identity};
  try {
    await ready(page,16);
    await awaitOpenCounters(page);
    assert.deepEqual(info.viewport,[1440,900]);
    const layoutHash=await hashLayout(page);
    await page.evaluate(prepareStartupProbe);
    await page.evaluate(installClockProof,40);
    partial.layoutHash=layoutHash;
    if (mode.startsWith('desktop') && await page.evaluate(() => !!window.__wubl.studio.audio?.native && typeof window.__wubl.studio.onAudio === 'function')) {
      await page.evaluate(installNativeTiming);
    }
    const startup=await page.evaluate(()=>{
      const st=window.__wubl.studio;
      return {xruns:st.xruns,lost:st.lostBlocks,native:st.audio?.diagnostics && {...st.audio.diagnostics}};
    });
    await page.evaluate(()=>{
      const s=window.__wubl;
      window.__clockProof.mark('startup');
      window.__wublNativeTiming?.begin();
      s.setMaster(-30); s.seek(56*3840); window.__watchPlaybackStart(); s.togglePlay();
    });
    await page.waitForTimeout(5000);
    const before=sample(pid);
    await page.evaluate(installProbe,RINGS);
    const dense=await deadline(page.evaluate(measureDense),30000,'Dense playback');
    const after=sample(pid);
    assessDense({dense,startup,before,after,mode,partial});
    // Keep unmodified baseline counters above. Re-enable its suppressed startup
    // counters only for the separate stall and horizon diagnostics below.
    const stress=await deadline(page.evaluate(measureStress,mode==='baseline'),20000,'Stress diagnostics');
    partial.stress=stress;
    await starter(page);
    const live=await deadline(page.evaluate(measureLive),15000,'Live onset');
    partial.live=live;
    assert.ok(live.some(p=>Number.isFinite(p.ms)), 'No live note onset observed');
    await page.evaluate(()=>window.__wubl.setMaster(0));
    const a=await deadline(exportScene(page),30000,'First export'),b=await deadline(exportScene(page),30000,'Second export');
    partial.exports=[a,b];
    assert.equal(a.sha,b.sha);
    partial.pageErrors=errors.slice();
    assert.deepEqual(errors,[]);
    verifyArtifacts(identity,dist,packageDir);
    verifyExecutable();
    const data={build,config:configFor(mode),mode,round,info,version,layoutHash,dense,stress,live,exports:[a,b],artifactIdentity:identity};
    writeFileSync(resolve(dir,mode+'-'+round+'.json'),JSON.stringify(redactObject(data),null,2));
    console.log(mode,round,'p95',dense.reply.p95,'xruns',dense.xruns,'onsets',live.filter(x=>x.ms!=null).length,'WAV',a.sha.slice(0,10));
  } catch(e) { if(e && typeof e === 'object') e.benchmarkPartial=partial; throw e; } finally {await close();}
}

async function runRoundTrial(context,mode,i) {
  const {dir,baselinePackage,build,configFor}=context;
  const file=resolve(dir,mode+'-'+i+'.json');
  if(existsSync(file)){
    const previous=JSON.parse(readFileSync(file));
    assert.deepEqual(previous.build,build,'Use a new directory after changing builds');
    if(previous.config) {
      const recorded={profile:'',startupProfile:'',...previous.config};
      assert.deepEqual(recorded,configFor(mode),'Use a new directory after changing run configuration');
    }
    else if(baselinePackage) throw Error('Existing legacy trial lacks package identity; use a new directory');
    const {dist,packageDir,identity}=context.identityFor(mode);
    if (previous.artifactIdentity) {
      assert.deepEqual(previous.artifactIdentity,identity,'Use a new directory after changing assets');
      verifyArtifacts(previous.artifactIdentity,dist,packageDir);
    }
    if(previous.failed) { console.error('Previous failure:',redactDiagnostic(file)); process.exitCode=1; }
    return;
  }
  try { await trial(context,mode,i); } catch (e) {
    const record={build,config:configFor(mode),artifactIdentity:context.identityFor(mode).identity,mode,round:i,failed:true,error:String(e?.stack || e),...(e?.benchmarkPartial ? {partial:e.benchmarkPartial} : {})};
    writeFileSync(file, JSON.stringify(redactObject(record),null,2));
    console.error('FAILED',mode,i,redactDiagnostic(String(e?.stack || e))); process.exitCode=1;
  }
}
function printPair(p) {
  console.log(`${p.before} -> ${p.after} trial ${p.round}`,p.comparable ? `CPU ${p.cpuChangePct?.toFixed(1) ?? '–'}% · p99 Δ ${p.replyP99DeltaMs?.toFixed(2) ?? '–'}ms · WAV ${p.exportParity===null?'unknown':p.exportParity?'match':'MISMATCH'}` : `${p.reason}${p.exportParity===false ? ' · WAV MISMATCH' : ''}`);
}
function saveSummary({dir,repetitions,modes,build,commonConfig}) {
const results=[];
for(const mode of modes)for(let round=0;round<repetitions;round++){
  const file=resolve(dir,`${mode}-${round}.json`);
  if(existsSync(file))results.push(JSON.parse(readFileSync(file,'utf8')));
}
const summary=summarizeDesktop(results,modes,build,commonConfig,repetitions);
const {arms,pairs}=summary;
writeFileSync(resolve(dir,'desktop-benchmark-summary.json'),JSON.stringify(summary,null,2));
console.log('\nMatched desktop benchmark summary');
for(const [mode,a] of Object.entries(arms))console.log(mode,`clean ${a.clean}/${a.trials}`,`from-start ${a.cleanFromStart}/${a.trials}`,`failed ${a.failed}`,`CPU ${a.cpuPct?.toFixed(1) ?? '–'}%`,`reply p99 ${a.replyP99Ms?.toFixed(2) ?? '–'}ms`,`onset ${a.onsetMs?.toFixed(2) ?? '–'}ms`);
for(const p of pairs)printPair(p);
if(pairs.some(p=>p.exportParity===false))process.exitCode=1;
}
async function main() {
  const context=benchmarkConfig();
  for(let i=0;i<context.repetitions;i++){
    const order=[...context.modes];
    if(i%2)order.reverse();
    for(const mode of order) await runRoundTrial(context,mode,i);
  }
  saveSummary(context);
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch(error) { console.error(redactDiagnostic(String(error?.stack || error))); process.exitCode=1; }
}
