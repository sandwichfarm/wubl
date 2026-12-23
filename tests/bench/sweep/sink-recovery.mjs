import { analyzeContinuity } from './sink-continuity.mjs';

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
  return {quietPeak,playing:st.scheduler.playing};
}
function startCapture() {
  const st=window.__wubl.studio;
  // Convert to bounded peak bins after capture, not while the realtime callback runs.
  window.__sinkRecoveryCapture=st.listen(6,0,{allowGaps:true}).then(({pcm,frame,missingFrames})=>{
    const endBeforeAnalysis={frame:st.audio.native ? st.audibleFrame : Math.round(st.ctx.currentTime*48000),
      xruns:st.xruns,lost:st.lostBlocks,diagnostics:st.routingDiagnostics,
      native:st.audio.diagnostics ? {...st.audio.diagnostics} : null,
      devices:[...st.devices.values()].map(s=>({id:s.info.instanceId,status:s.info.status,blocks:s.blocks,resumed:s.recovery?.resumed ?? null}))};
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
    return {frame,missingFrames,binFrames,frameCount:pcm.length/2,peaks,invalid,endBeforeAnalysis,analysisMs:performance.now()-analysisStart};
  },error=>({error:String(error)}));
}
function injectFault() {
  const st=window.__wubl.studio, before=[...st.devices.values()];
  const diagnostics=st.routingDiagnostics;
  const frame=st.audio.native ? st.audibleFrame : Math.round(st.ctx.currentTime*48000);
  const counters={xruns:st.xruns,lost:st.lostBlocks,frame,native:st.audio.diagnostics ? {...st.audio.diagnostics} : null};
  if(!st.host.worker) throw Error('No active sink worker to fault');
  window.__sinkRecoveryBefore=before.map(session=>({session,id:session.info.instanceId,blocks:session.blocks,resumed:session.recovery?.resumed ?? 0}));
  window.__wublNativeTiming?.mark('afterFault');
  const terminatedAt=performance.now();
  st.host.worker.terminate();
  return {counters,diagnostics,frame,terminatedAt,anchor:st.audio.native ? 'latest submitted native frame' : 'WebAudio currentTime',
    clockAgeMs:st.audio.native && Number.isFinite(st.audio.last) ? performance.now()-st.audio.last : null,
    bufferFrames:st.audio.diagnostics?.buffer ?? null,at:performance.now(),method:'sink worker termination'};
}
export async function waitForRecovery({baseline,terminatedAt}) {
  const st=window.__wubl.studio, started=performance.now(), wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  if (!Number.isFinite(terminatedAt) || terminatedAt<0 || terminatedAt>started) throw Error('Invalid fault timestamp');
  const pollMs=100;
  function observeSessions() {
    const before=window.__sinkRecoveryBefore, devices=[...st.devices.values()], d=st.routingDiagnostics;
    const detected=Number.isFinite(d.sinkWorkerFailures) && Number.isFinite(baseline?.sinkWorkerFailures) && d.sinkWorkerFailures>baseline.sinkWorkerFailures;
    const matched=before.map(old=>({old,current:devices.find(s=>s.info.instanceId===old.id)}));
    const streaming=devices.length===2 && before.length===2 && matched.every(({current})=>current?.info.status==='streaming');
    const remounted=streaming && matched.every(({old,current})=>current!==old.session && current.blocks>0);
    const resumed=streaming && matched.every(({old,current})=>current===old.session && Number.isFinite(old.blocks) &&
      Number.isFinite(current.blocks) && current.blocks>old.blocks && Number.isFinite(current.recovery?.resumed) && current.recovery.resumed>old.resumed);
    return {detected,kind:remounted ? 'remount' : resumed ? 'resumed' : null,
      devices:matched.map(({old,current})=>({id:old.id,same:current===old.session,beforeBlocks:old.blocks,blocks:current?.blocks ?? null,
        beforeResumed:old.resumed,resumed:current?.recovery?.resumed ?? null}))};
  }
  let evidence, lastNegativeAt=null;
  while(performance.now()-started<4000) {
    await wait(pollMs);
    const state=observeSessions();
    // Both endpoints are renderer performance.now() readings. The previous
    // negative poll and the first positive one bracket observed recovery.
    // Keep elapsedMs relative to the old polling origin for existing readers.
    const observedAt=performance.now(), recovered=state.detected && state.kind!==null;
    if (!recovered) lastNegativeAt=observedAt;
    evidence={...state,elapsedMs:observedAt-started,
      observedAt,lastNegativeAt,pollMs,lowerMs:(lastNegativeAt ?? terminatedAt)-terminatedAt,
      upperMs:recovered ? observedAt-terminatedAt : null};
    if(recovered) return evidence;
  }
  return evidence ?? {detected:false,kind:null,elapsedMs:performance.now()-started,pollMs,
    observedAt:null,lastNegativeAt:null,lowerMs:0,upperMs:null};
}
async function finishCapture() {
  const capture=await window.__sinkRecoveryCapture;
  delete window.__sinkRecoveryCapture;
  return capture;
}
function recoveryState() {
  const st=window.__wubl.studio;
  return {frame:st.audio.native ? st.audibleFrame : Math.round(st.ctx.currentTime*48000),
    xruns:st.xruns,lost:st.lostBlocks,diagnostics:st.routingDiagnostics,
    native:st.audio.diagnostics ? {...st.audio.diagnostics} : null,
    devices:[...st.devices.values()].map(s=>({id:s.info.instanceId,status:s.info.status,blocks:s.blocks,resumed:s.recovery?.resumed ?? null}))};
}
async function releaseAndRetrigger() {
  const s=window.__wubl, st=s.studio, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const peak=pcm=>{let result=0; for(const x of pcm) result=Math.max(result,Math.abs(x)); return result;};
  s.noteOff(69);
  const release=await st.listen(.45,0);
  const tail=peak(release.pcm.subarray(Math.max(0,release.pcm.length-9600)));
  const capture=st.listen(.45,0);
  await wait(100);
  const pressFrame=st.scheduler.frontier;
  s.noteOn(60,.85);
  await wait(120);
  const releaseFrame=st.scheduler.frontier;
  s.noteOff(60);
  const retrigger=await capture;
  return {releaseTailPeak:tail,retriggerPeak:peak(retrigger.pcm),
    retrigger:window.__sinkNote.measure(retrigger,pressFrame,releaseFrame,21600)};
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
  if(mode==='control') return null;
  if(mode!=='sink') throw Error('Unknown sink mode');
  const result={mode,errors:[],heldNote:69,maxGapMs};
  let noteHeld=true;
  try {
    result.pre=await bounded(page.evaluate(prepareHeld),4000,'held note setup');
    if(result.pre.playing || !(result.pre.quietPeak<.001)) throw Error('Reference was not quiet before held note');
    await bounded(page.evaluate(startCapture),1500,'capture start');
    await bounded(page.waitForTimeout(250),1500,'capture pre-roll');
    result.fault=await bounded(page.evaluate(injectFault),1500,'fault injection');
    result.recovery=await bounded(page.evaluate(waitForRecovery,{baseline:result.fault.diagnostics,terminatedAt:result.fault.terminatedAt}),5500,'recovery observation');
    const capture=await bounded(page.evaluate(finishCapture),8500,'mixer capture');
    result.capture=capture.error ? {error:capture.error} : {frame:capture.frame,binFrames:capture.binFrames,frameCount:capture.frameCount,
      missingFrames:capture.missingFrames ?? null,peaks:capture.peaks,invalid:capture.invalid,analysisMs:capture.analysisMs};
    result.continuity=capture.frameCount===6*48000 ? analyzeContinuity(capture,{faultFrame:result.fault.frame,threshold:.001,maxGapMs})
      : {complete:false,reason:'mixer capture did not contain the requested six seconds'};
    result.afterHeld=capture.endBeforeAnalysis;
    if (!result.afterHeld) throw Error('Mixer capture lacked its end-state snapshot');
    result.postAnalysis=await bounded(page.evaluate(recoveryState),1500,'post-analysis state');
    result.delta=counterDelta(result.fault.counters,result.afterHeld);
    result.frameAdvance=result.afterHeld.frame-result.fault.frame;
    result.checkedAt=result.frameAdvance/48;
    result.routeDelta=Object.fromEntries(['sinkErrors','sinkWorkerFailures'].map(key=>[key,delta(result.fault.diagnostics?.[key],result.afterHeld.diagnostics?.[key])]));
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

// Suppress the actual send so the worker is guaranteed to die *before* the
// transition reaches the device. All normal scheduler, stage, receipt and
// missing-block accounting stays active. Run in a fresh app for each failure.
async function interruptKey(kind) {
  const s=window.__wubl, st=s.studio;
  if (s.playing) s.togglePlay();
  await new Promise(resolve=>setTimeout(resolve,300));
  if (kind==='off') {
    s.noteOn(69,.8);
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  const beforeLevel=window.__sinkNote.level(await st.listen(.30,0));
  const port=st.host.worker;
  if (!port?.terminate || !['on','off'].includes(kind)) throw Error('A dedicated sink worker and an on/off transition are required');
  const post=port.postMessage;
  const before=[...st.devices.values()];
  window.__sinkRecoveryBefore=before.map(session=>({session,id:session.info.instanceId,blocks:session.blocks,resumed:session.recovery?.resumed ?? 0}));
  try {
    return await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Key transition was not routed to the worker')),2500);
      port.postMessage=function(message,...args) {
        const match=message?.t==='chain' && message.stages[0].events.some(e=>e.kind===kind && e.note===69);
        if (!match) return post.call(this,message,...args);
        clearTimeout(timer);
        const counters={frame:st.audibleFrame,xruns:st.xruns,lost:st.lostBlocks,native:st.audio.diagnostics && {...st.audio.diagnostics}};
        const fault={kind,beforePeak:beforeLevel.peak,beforeTailPeak:beforeLevel.tailPeak,counters,t0:message.block.t0,diagnostics:st.routingDiagnostics};
        window.__wublNativeTiming?.mark('afterFault');
        fault.terminatedAt=performance.now();
        port.terminate();
        resolve(fault);
      };
      if (kind==='on') s.noteOn(69,.8);
      else s.noteOff(69);
    });
  } finally { port.postMessage=post; }
}

export async function recoverKey(page,kind) {
  const result={kind,errors:[]};
  try {
    result.fault=await bounded(page.evaluate(interruptKey,kind),6000,'interrupting key');
    result.recovery=await bounded(page.evaluate(waitForRecovery,{baseline:result.fault.diagnostics,terminatedAt:result.fault.terminatedAt}),5500,'restoring endpoint');
    result.audio=await bounded(page.evaluate(async ()=>{
      const st=window.__wubl.studio;
      await new Promise(r=>setTimeout(r,350));
      return window.__sinkNote.level(await st.listen(.35,0));
    }),4000,'capturing restored key');
    const after=await page.evaluate(recoveryState);
    result.delta=counterDelta(result.fault.counters,after);
    result.reconciled=delta(result.fault.diagnostics.reconciledEvents,after.diagnostics.reconciledEvents);
    result.release=await bounded(page.evaluate(releaseAndRetrigger),5000,'release after interruption');
  } catch(error) { result.errors.push(String(error)); }
  finally {
    try { await page.evaluate(releaseNote); } catch(error) { result.errors.push(String(error)); }
    try { await page.evaluate(finishFaultPhase); } catch(error) { result.errors.push(String(error)); }
  }
  return result;
}
