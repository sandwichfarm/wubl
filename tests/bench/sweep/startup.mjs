// Both installers are serialized into the page by Playwright; no module closure crosses the boundary.
export function installStartupFormatting() {
  window.__wublStartupObserve = callback => {
    let observer;
    try {
      if (typeof PerformanceObserver === 'undefined') return null;
      observer=new PerformanceObserver(callback);
      observer.observe({type:'longtask',buffered:true});
      return observer;
    } catch { observer?.disconnect(); return null; }
  };
  window.__wublStartupRecorder = ({within,kindRow,blocks,expected,stageTimeline,origin,onTruncate}) => ({session,t0,ms,at,source,roundTrip}) => {
    if (!within(at)) return;
    const row=kindRow(session); row.received++;
    if (Number.isFinite(ms) && ms>=0) row.dsp.push(ms);
    if (Number.isFinite(roundTrip)) {
      row.roundTrip.push(roundTrip);
      if (Number.isFinite(ms) && ms>=0) row.residual.push(roundTrip-ms);
    }
    const block=blocks.get(t0);
    if (block && expected.has(session.info.instanceId) && !block.seen.has(session.info.instanceId)) {
      block.seen.add(session.info.instanceId);
      block.first ??= at-block.at; block.last=at-block.at;
      if (block.seen.size===expected.size) block.complete=true;
    }
    if (stageTimeline.length < 128) stageTimeline.push({atMs:at-origin(),t0,track:session.info.track,slot:session.info.slot,kind:session.info.kind,dspMs:Number.isFinite(ms)?ms:null,roundTripMs:Number.isFinite(roundTrip)?roundTrip:null,source});
    else onTruncate();
  };
  window.__wublStartupFormat = function(c) {
    const {blocks,firstStarvation,first,WINDOW,longTasks,clockDelays,loopLags,chainGroups,kinds,stats}=c;
    const blockRows=[...blocks.values()], complete=blockRows.filter(b=>b.complete);
    const observedAt=firstStarvation?.atMs;
    const tasks=first === undefined ? [] : longTasks.filter(x=>x.startTime<first+WINDOW).map(x=>({atMs:x.startTime-first,durationMs:x.durationMs}));
    const correlated=Number.isFinite(observedAt) && tasks.some(x=>x.atMs<=observedAt && x.atMs+x.durationMs>=observedAt-100);
    const clockCorrelated=Number.isFinite(observedAt) && (clockDelays.some(x=>x.atMs<=observedAt && x.atMs>=observedAt-100 && x.delayMs>=20) || loopLags.some(x=>x.atMs<=observedAt && x.atMs>=observedAt-100 && x.delayMs>=20));
    const dsp=[...chainGroups.values()].some(g=>g.dsp.some(ms=>ms>=10.667)) || [...kinds.values()].some(k=>k.dsp.some(ms=>ms>=10.667));
    const reading=correlated || clockCorrelated ? 'main-thread stall correlated with starvation; causation not established'
      : dsp ? 'measured DSP exceeded one audio-block duration; contribution possible'
      : 'insufficient evidence to assign a cause';
    return {started:first!==undefined,firstPlanDelayMs:first===undefined?null:first-c.installedAt,windowMs:WINDOW,observerAvailable:c.observerAvailable,scheduled:c.scheduled,skipped:c.skipped,frame:{first:c.firstFrame ?? null,last:c.lastFrame ?? null,advance:c.firstFrame===undefined || c.lastFrame===undefined?null:c.lastFrame-c.firstFrame,firstAdvanceMs:c.firstAdvance ?? null},
      schedulerGapsMs:stats(c.gaps),clockDelayMs:stats(clockDelays.map(x=>x.delayMs)),eventLoopLagMs:stats(loopLags.map(x=>x.delayMs)),clockDelays,loopLags,longTasks:tasks,firstStarvation,
      replies:{completeBlocks:complete.length,incompleteBlocks:blockRows.length-complete.length,firstStageMs:stats(blockRows.map(b=>b.first)),lastStageMs:stats(complete.map(b=>b.last)),timeline:c.stageTimeline},
      kinds:[...kinds.values()].map(k=>({kind:k.kind,sent:k.sent,received:k.received,dspMs:stats(k.dsp),roundTripMs:stats(k.roundTrip),nonDspRoundTripMs:stats(k.residual)})),
      chainResidual:c.chainResidual,chainStats:[...chainGroups.values()].map(g=>({signature:g.signature,roundTripMs:stats(g.roundTrip),dspMs:stats(g.dsp),nonDspRoundTripMs:stats(g.residual)})),
      droppedRecords:c.droppedRecords,timelineTruncated:c.timelineTruncated,chainDetailsTruncated:c.chainDetailsTruncated,reading,
      notes:['Starvation is observed via cumulative meters: the exact first starved frame is not reported; previousReportFrame and observedFrame bound its observation interval.',
        'Non-DSP round-trip includes transport, scheduling and instrumentation overhead; it is not isolated queue time.',
        'Chain stage timestamps are batched at chain completion; synchronous callback receipts include planned playback wait.','Long tasks, clock delay and event-loop lag can indicate main-thread pressure but cannot measure CPU used by other processes.',
        'Instrumentation is opt-in and adds overhead.']};
  };
}
// Opt-in startup instrumentation. This function is serialized into the page by Playwright.
// Install immediately before play(); call window.__wublStartupTrace.finish() after play().
export function installStartup() {
  const s = window.__wubl, st = s.studio, scheduler = st.scheduler;
  if (window.__wublStartupTrace) throw new Error('Startup trace already installed');
  const originals = {next:scheduler.next, sendRender:st.sendRender, onBlock:st.onBlock, onAudio:st.onAudio,
    chainRequested:st.chainRequested, chainCompleted:st.chainCompleted};
  const expected = new Set(s.devices.map(d => d.instanceId));
  const rings = st.meters?.starved?.length || 73;
  const installedAt = performance.now();
  const pending = new Map(), chains = new Map(), blocks = new Map(), kinds = new Map(), chainGroups = new Map();
  const stageTimeline = [], gaps = [], clockDelays = [], loopLags = [], longTasks = [], chainResidual = [];
  const LIMIT = 30000, WINDOW = 2000;
  let first, lastPlan, lastClock, lastClockFrame, firstFrame, lastFrame, firstAdvance;
  let lastMeterFrame = null, lastStarved = Array.from(st.meters?.starved ?? []), firstStarvation = null;
  let scheduled = 0, skipped = 0, droppedRecords = 0, timelineTruncated = false, chainDetailsTruncated = false, timer, lagTimer;
  let observerAvailable = false, ended = false;
  const id = (session,t0) => `${session.info.instanceId}:${t0}`;
  const now = () => performance.now();
  const within = t => first !== undefined && t - first < WINDOW;
  const kindRow = session => {
    const kind = session.info.kind || 'unknown';
    let row = kinds.get(kind);
    if (!row) { row = {kind,sent:0,received:0,dsp:[],roundTrip:[],residual:[]}; kinds.set(kind,row); }
    return row;
  };
  const stats = values => {
    const a=values.filter(Number.isFinite).sort((x,y)=>x-y);
    const q=n=>a.length ? a[Math.max(0,Math.ceil(a.length*n)-1)] : null;
    return {n:a.length,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
  };
  function recordSend(session,t0,at) {
    if (!within(at)) return;
    if (pending.size >= LIMIT) { droppedRecords++; return; }
    pending.set(id(session,t0),at);
    kindRow(session).sent++;
  }
  const recordReply=window.__wublStartupRecorder({within,kindRow,blocks,expected,stageTimeline,origin:()=>first,onTruncate:()=>{timelineTruncated=true;}});
  function detach() {
    if (scheduler.next === wrappedNext) scheduler.next=originals.next;
    if (st.sendRender === wrappedSend) st.sendRender=originals.sendRender;
    if (st.onBlock === wrappedBlock) st.onBlock=originals.onBlock;
    if (st.onAudio === wrappedAudio) st.onAudio=originals.onAudio;
    if (st.chainRequested === wrappedRequested) st.chainRequested=originals.chainRequested;
    if (st.chainCompleted === wrappedCompleted) st.chainCompleted=originals.chainCompleted;
  }
  function stopWindow() { ended=true; clearInterval(lagTimer); detach(); }
  function wrappedNext(...args) {
    const t=now(), p=originals.next.apply(this,args);
    if (!p.playing || ended) return p;
    if (first === undefined) {
      first=t; firstFrame=st.audibleFrame; lastFrame=firstFrame;
      lastStarved=Array.from(st.meters?.starved ?? lastStarved);
      let previousTick=t;
      lagTimer=setInterval(()=>{ const tick=now(); if(within(tick)) loopLags.push({atMs:tick-first,delayMs:Math.max(0,tick-previousTick-100)}); previousTick=tick; },100);
      timer=setTimeout(stopWindow, WINDOW);
    }
    if (!within(t)) { stopWindow(); return p; }
    if (lastPlan) { gaps.push(t-lastPlan.at); skipped+=Math.max(0,(p.t0-lastPlan.t0)/512-1); }
    lastPlan={at:t,t0:p.t0}; scheduled++;
    if (blocks.size < LIMIT) blocks.set(p.t0,{at:t,seen:new Set(),first:null,last:null,complete:false});
    else droppedRecords++;
    return p;
  }
  function wrappedSend(session,render) {
    const t=now();
    if (within(t) && !ended) recordSend(session,render.t0,t);
    try { return originals.sendRender.call(this,session,render); }
    catch(e) { pending.delete(id(session,render.t0)); throw e; }
  }
  function wrappedBlock(session,m,checked) {
    const t=now(), key=id(session,m.t0), at=pending.get(key);
    const job=st.jobs?.get(st.governor ? m.t0*rings+session.info.track : session.info.track+':'+m.t0);
    const valid=job && job.stage===session.info.slot && Number(m.frames)===512;
    const result=originals.onBlock.call(this,session,m,checked);
    if (valid && at !== undefined && session.info.status !== 'stopped') {
      pending.delete(key); recordReply({session,t0:m.t0,ms:typeof m.ms==='number'?m.ms:NaN,at:t,source:'individual',roundTrip:t-at});
    }
    return result;
  }
  function wrappedRequested(stages,t0) {
    const t=now();
    if (within(t) && !ended) {
      for (const session of stages) recordSend(session,t0,t);
      if (chains.size < LIMIT) chains.set(`${stages[0]?.info.track}:${t0}`,{at:t,stages:[...stages]});
      else droppedRecords++;
    }
    return originals.chainRequested.apply(this,arguments);
  }
  function wrappedCompleted(stages,t0,ms) {
    const t=now(), key=`${stages[0]?.info.track}:${t0}`, chain=chains.get(key);
    const result=originals.chainCompleted.apply(this,arguments);
    if (!chain || !within(t) || ended) return result;
    chains.delete(key);
    const values=stages.map((_,i)=>ms[i]), known=values.every(v=>Number.isFinite(v) && v>=0);
    const total=t-chain.at, dsp=known ? values.reduce((a,b)=>a+b,0) : null;
    const signature=stages.map(session=>session.info.kind).join(' → ');
    let aggregate=chainGroups.get(signature);
    if(!aggregate){aggregate={signature,roundTrip:[],dsp:[],residual:[]};chainGroups.set(signature,aggregate);}
    aggregate.roundTrip.push(total); if(dsp!==null){aggregate.dsp.push(dsp);aggregate.residual.push(total-dsp);}
    if(chainResidual.length<128)chainResidual.push({track:stages[0]?.info.track,roundTripMs:total,dspMs:dsp,residualMs:dsp===null?null:total-dsp});
    else chainDetailsTruncated=true;
    for (let i=0;i<stages.length;i++) {
      const session=stages[i]; pending.delete(id(session,t0));
      // A chain callback only timestamps the complete chain, not individual stage arrivals.
      recordReply({session,t0,ms:values[i],at:t,source:'chain-completion',roundTrip:null});
    }
    return result;
  }
  function recordMeter(m,t) {
    if (within(t) && !ended && !firstStarvation) {
        const changed=[];
        for (let i=0;i<m.starved.length;i++) {
          const delta=m.starved[i]-(lastStarved[i] ?? 0);
          if(delta>0)changed.push({ring:i,track:i<s.project.tracks.length?i:null,delta});
        }
        if(changed.length)firstStarvation={atMs:t-first,observedFrame:Number.isFinite(m.frame)?m.frame:null,previousReportFrame:lastMeterFrame,rings:changed};
    }
    lastStarved=Array.from(m.starved); lastMeterFrame=Number.isFinite(m.frame)?m.frame:null;
  }
  function wrappedAudio(m) {
    const t=now();
    if (m.t==='meters' && Array.isArray(m.starved)) recordMeter(m,t);
    if (within(t) && !ended && m.t==='clock' && Number.isFinite(m.frame)) {
      if (lastClock !== undefined && m.frame>lastClockFrame) clockDelays.push({atMs:t-first,delayMs:(t-lastClock)-(m.frame-lastClockFrame)/48,frame:m.frame});
      lastClock=t; lastClockFrame=m.frame; lastFrame=m.frame;
      if(firstAdvance === undefined && m.frame>firstFrame)firstAdvance=t-first;
    }
    return originals.onAudio.call(this,m);
  }
  scheduler.next=wrappedNext; st.sendRender=wrappedSend; st.onBlock=wrappedBlock; st.onAudio=wrappedAudio;
  if (originals.chainRequested) st.chainRequested=wrappedRequested;
  if (originals.chainCompleted) st.chainCompleted=wrappedCompleted;
  const observer=window.__wublStartupObserve(list=>{
    for(const entry of list.getEntries()) if(entry.startTime+entry.duration >= installedAt && (first === undefined || entry.startTime < first+WINDOW) && longTasks.length<256)
      longTasks.push({startTime:entry.startTime,durationMs:entry.duration});
  });
  observerAvailable=!!observer;
  window.__wublStartupTrace = {
    finish() {
      ended=true; clearTimeout(timer); clearInterval(lagTimer); detach(); observer?.disconnect();
      const result=window.__wublStartupFormat({blocks,firstStarvation,first,WINDOW,longTasks,clockDelays,loopLags,chainGroups,kinds,stats,
        installedAt,observerAvailable,scheduled,skipped,firstFrame,lastFrame,firstAdvance,gaps,stageTimeline,chainResidual,droppedRecords,timelineTruncated,chainDetailsTruncated});
      delete window.__wublStartupTrace;
      delete window.__wublStartupFormat;
      delete window.__wublStartupRecorder;
      delete window.__wublStartupObserve;
      return result;
    },
  };
}
