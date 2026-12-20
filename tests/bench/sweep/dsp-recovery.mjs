import { analyzeContinuity } from './dsp-continuity.mjs';

// Browser functions are self-contained because Playwright serializes each one.
async function prepareHeld() {
  const s=window.__wubl, st=s.studio, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  if(st.scheduler.playing) s.togglePlay();
  await wait(300);
  const {pcm}=await st.listen(.30,0);
  let quietPeak=0;
  for(const x of pcm) quietPeak=Math.max(quietPeak,Math.abs(x));
  s.noteOn(69,.85);
  await wait(450);
  const instrument=st.devices.get('ref-poly');
  return {quietPeak,playing:st.scheduler.playing,projection:instrument?.projection?.checkpoint?.()?.voices ?? null};
}
function startCapture() {
  const st=window.__wubl.studio;
  // Convert to bounded peak bins after capture, not while the realtime callback runs.
  window.__dspRecoveryCapture=st.listen(6,0).then(({pcm,frame})=>{
    const instrument=st.devices.get('ref-poly');
    const endBeforeAnalysis={frame:st.audio.native ? st.audibleFrame : Math.round(st.ctx.currentTime*48000),
      xruns:st.xruns,lost:st.lostBlocks,diagnostics:st.routingDiagnostics,
      native:st.audio.diagnostics ? {...st.audio.diagnostics} : null,
      projection:instrument?.projection?.checkpoint?.()?.voices ?? null,
      devices:[...st.devices.values()].map(s=>({id:s.info.instanceId,status:s.info.status,blocks:s.blocks,projected:!!s.projection?.projected}))};
    const analysisStart=performance.now(), binFrames=256, peaks=[];
    let invalid=0;
    for(let i=0;i<pcm.length;i+=binFrames*2) {
      let peak=0;
      for(let j=i;j<Math.min(pcm.length,i+binFrames*2);j++) {
        const x=pcm[j];
        if(!Number.isFinite(x)) invalid++;
        else peak=Math.max(peak,Math.abs(x));
      }
      peaks.push(peak);
    }
    return {frame,binFrames,frameCount:pcm.length/2,peaks,invalid,endBeforeAnalysis,analysisMs:performance.now()-analysisStart};
  },error=>({error:String(error)}));
}
function injectFault(mode) {
  const st=window.__wubl.studio, before=[...st.devices.values()];
  const diagnostics=st.routingDiagnostics;
  const frame=st.audio.native ? st.audibleFrame : Math.round(st.ctx.currentTime*48000);
  const counters={xruns:st.xruns,lost:st.lostBlocks,frame,native:st.audio.diagnostics ? {...st.audio.diagnostics} : null};
  const route=[...st.dsp.routes.values()].find(route=>route.track===0 && route.confirmed);
  if(!route) throw Error('No active reference route to fault');
  window.__dspRecoveryBefore=before.map(session=>({session,id:session.info.instanceId,blocks:session.blocks}));
  window.__wublNativeTiming?.mark('afterFault');
  if(mode==='pool') route.lane.worker.terminate();
  else st.audio.send({t:'dspBlock',track:0,token:route.token,t0:0,events:[[],[]]});
  return {counters,diagnostics,frame,anchor:st.audio.native ? 'latest submitted native frame' : 'WebAudio currentTime',
    clockAgeMs:st.audio.native && Number.isFinite(st.audio.last) ? performance.now()-st.audio.last : null,
    bufferFrames:st.audio.diagnostics?.buffer ?? null,at:performance.now(),
    method:mode==='sync' ? 'invalid sync plan' : `${mode} worker termination`, token:route?.token ?? null};
}
export async function waitForRecovery({baseline}) {
  const st=window.__wubl.studio, started=performance.now(), wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let evidence;
  while(performance.now()-started<4000) {
    await wait(100);
    const devices=[...st.devices.values()], d=st.routingDiagnostics;
    const matched=window.__dspRecoveryBefore.map(old=>({old,current:devices.find(s=>s.info.instanceId===old.id)}));
    const detected=Number.isFinite(d?.dspErrors) && Number.isFinite(baseline?.dspErrors) && d.dspErrors>baseline.dspErrors;
    const streaming=devices.length===2 && matched.length===2 && matched.every(({current})=>current?.info.status==='streaming');
    const progressed=streaming && matched.every(({old,current})=>Number.isFinite(current.blocks) &&
      (current===old.session ? Number.isFinite(old.blocks) && current.blocks>old.blocks : current.blocks>0));
    evidence={detected,streaming,progressed,devices:matched.map(({old,current})=>({id:old.id,same:current===old.session,
      beforeBlocks:old.blocks,blocks:current?.blocks ?? null})),elapsedMs:performance.now()-started};
    if(detected && progressed) return evidence;
  }
  return evidence ?? {detected:false,streaming:false,progressed:false,elapsedMs:performance.now()-started};
}
async function finishCapture() {
  const capture=await window.__dspRecoveryCapture;
  delete window.__dspRecoveryCapture;
  return capture;
}
function recoveryState() {
  const st=window.__wubl.studio, instrument=st.devices.get('ref-poly');
  return {frame:st.audio.native ? st.audibleFrame : Math.round(st.ctx.currentTime*48000),
    xruns:st.xruns,lost:st.lostBlocks,diagnostics:st.routingDiagnostics,
    native:st.audio.diagnostics ? {...st.audio.diagnostics} : null,
    projection:instrument?.projection?.checkpoint?.()?.voices ?? null,
    devices:[...st.devices.values()].map(s=>({id:s.info.instanceId,status:s.info.status,blocks:s.blocks,projected:!!s.projection?.projected}))};
}
async function releaseAndRetrigger() {
  const s=window.__wubl, st=s.studio, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const peak=pcm=>{let result=0; for(const x of pcm) result=Math.max(result,Math.abs(x)); return result;};
  s.noteOff(69);
  const release=await st.listen(.45,0);
  const tail=peak(release.pcm.subarray(Math.max(0,release.pcm.length-9600)));
  const capture=st.listen(.45,0);
  await wait(100); s.noteOn(60,.85); await wait(120); s.noteOff(60);
  const retrigger=await capture;
  return {releaseTailPeak:tail,retriggerPeak:peak(retrigger.pcm)};
}
function finishFaultPhase() { window.__wublNativeTiming?.drain(); }
function releaseNote() { window.__wubl?.noteOff(69); }

const delta=(before,after)=>Number.isFinite(before) && Number.isFinite(after) && after>=before ? after-before : null;
function counterDelta(before,after) {
  const native=Object.fromEntries(['callbacks','late','lost','dropped','overBudgetCallbacks'].map(key=>[key,delta(before?.native?.[key],after?.native?.[key])]));
  return {xruns:delta(before?.xruns,after?.xruns),lost:delta(before?.lost,after?.lost),native};
}

/** Fault work is outside the earlier latency/CPU probe; every partial result remains on failure. */
function bounded(promise,ms,label) {
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(`${label} timed out`)),ms);})])
    .finally(()=>clearTimeout(timer));
}
export async function recover(page,mode,{maxGapMs=250}={}) {
  if(mode==='frame') return null;
  if(!['pool','sync'].includes(mode)) throw Error('Unknown DSP mode');
  const result={mode,errors:[],heldNote:69,maxGapMs};
  let noteHeld=true;
  try {
    result.pre=await bounded(page.evaluate(prepareHeld),4000,'held note setup');
    if(result.pre.playing || !(result.pre.quietPeak<.001)) throw Error('Reference was not quiet before held note');
    await bounded(page.evaluate(startCapture),1500,'capture start');
    await bounded(page.waitForTimeout(250),1500,'capture pre-roll');
    result.fault=await bounded(page.evaluate(injectFault,mode),1500,'fault injection');
    result.recovery=await bounded(page.evaluate(waitForRecovery,{mode,baseline:result.fault.diagnostics}),5500,'recovery observation');
    const capture=await bounded(page.evaluate(finishCapture),8500,'mixer capture');
    result.capture=capture.error ? {error:capture.error} : {frame:capture.frame,binFrames:capture.binFrames,frameCount:capture.frameCount,
      peaks:capture.peaks,invalid:capture.invalid,analysisMs:capture.analysisMs};
    result.continuity=capture.frameCount===6*48000 ? analyzeContinuity(capture,{faultFrame:result.fault.frame,threshold:.001,maxGapMs})
      : {complete:false,reason:'mixer capture did not contain the requested six seconds'};
    result.afterHeld=capture.endBeforeAnalysis;
    if (!result.afterHeld) throw Error('Mixer capture lacked its end-state snapshot');
    result.postAnalysis=await bounded(page.evaluate(recoveryState),1500,'post-analysis state');
    result.delta=counterDelta(result.fault.counters,result.afterHeld);
    result.frameAdvance=result.afterHeld.frame-result.fault.frame;
    result.checkedAt=result.frameAdvance/48;
    result.routeDelta=Object.fromEntries(['dspErrors'].map(key=>[key,delta(result.fault.diagnostics?.[key],result.afterHeld.diagnostics?.[key])]));
    result.streaming=result.afterHeld.devices.length===2 && result.afterHeld.devices.every(s=>s.status==='streaming');
    result.diagnostics=result.afterHeld.diagnostics;
    result.xruns=result.afterHeld.xruns;
    result.lost=result.afterHeld.lost;
    result.release=await bounded(page.evaluate(releaseAndRetrigger),5000,'release and retrigger');
    noteHeld=false;
    result.audible=result.release.retriggerPeak>.01;
  } catch(error) { result.errors.push(String(error)); }
  finally {
    if(noteHeld) try { await bounded(page.evaluate(releaseNote),1500,'note release'); } catch(error) { result.errors.push(`release: ${String(error)}`); }
    try { await bounded(page.evaluate(finishFaultPhase),1500,'timing drain'); } catch(error) { result.errors.push(`timing: ${String(error)}`); }
  }
  return result;
}
