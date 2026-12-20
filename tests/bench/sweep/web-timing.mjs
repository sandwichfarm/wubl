// Preserve the raw CDP value. Chromium versions can report a fraction even
// though the protocol schema describes renderCapacity in percent.
// PlaybackStats updates can lag and depend on visibility; zero deltas do not prove zero underruns.
const LIMIT = 4096;
const FIELDS = ['underrunEvents','underrunDuration','totalDuration'];
const finite = n => Number.isFinite(n) && n >= 0;

function setupPage() {
  if (window.__wublWebTimingProbe) throw Error('Web timing monitor already installed');
  window.__wublWebTimingProbe = { context:null, generation:0 };
}
function snapshotPage() {
  const probe=window.__wublWebTimingProbe;
  if (!probe) return null;
  const ctx=window.__wubl?.studio?.ctx ?? null;
  if (ctx!==probe.context) { probe.context=ctx; probe.generation++; }
  const stats=ctx?.playbackStats;
  return {generation:probe.generation, present:!!ctx, state:ctx?.state ?? null, visibility:document.visibilityState,
    counters:stats ? {underrunEvents:stats.underrunEvents,underrunDuration:stats.underrunDuration,totalDuration:stats.totalDuration} : null};
}
function cleanupPage() { delete window.__wublWebTimingProbe; }

function distribution(values) {
  const sorted=values.slice().sort((a,b)=>a-b);
  const q=f=>sorted.length ? sorted[Math.ceil(sorted.length*f)-1] : null;
  return {n:sorted.length,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
}
function validCounters(counters) {
  return !!counters && FIELDS.every(k=>finite(counters[k])) && Number.isSafeInteger(counters.underrunEvents);
}
function compatibleCounters(start,end) {
  return start?.present && end?.present && start.generation===end.generation &&
    validCounters(start.counters) && validCounters(end.counters);
}
function counterBoundaryIssues(start,end) {
  const reasons=[];
  if (!start?.present || !end?.present) reasons.push('studio AudioContext unavailable');
  if (start?.generation !== end?.generation) reasons.push('studio AudioContext changed');
  if (start?.state !== 'running' || end?.state !== 'running') reasons.push('studio AudioContext not running at both boundaries');
  if (start?.visibility !== 'visible' || end?.visibility !== 'visible') reasons.push('document not visible at both boundaries');
  return reasons;
}
function countersBetween(start,end) {
  const reasons=counterBoundaryIssues(start,end);
  const a=start?.counters,b=end?.counters;
  if (!validCounters(a) || !validCounters(b)) reasons.push('playbackStats unavailable or invalid');
  const valid=compatibleCounters(start,end);
  if (valid && FIELDS.some(k=>b[k]<a[k])) reasons.push('playbackStats counter reset');
  const deltas=valid && FIELDS.every(k=>b[k]>=a[k]) ? Object.fromEntries(FIELDS.map(k=>[k,b[k]-a[k]])) : null;
  if (deltas && !(deltas.totalDuration>0)) reasons.push('playbackStats did not advance');
  return {complete:reasons.length===0, canProveNoUnderruns:false, reasons, start, end, deltas};
}

function newPhase(name,start) {
  return {name,start,end:null,samples:[],missing:0,dropped:0,contextIds:new Set(),metadata:new Map(),reasons:new Set()};
}
function cdpSummary(phase,available) {
  const reasons=[...phase.reasons];
  if (!available) reasons.push('CDP WebAudio unavailable');
  if (phase.samples.length<2) reasons.push('fewer than two realtime samples');
  if (phase.samples.length>=2 && !(phase.samples.at(-1).currentTime>phase.samples[0].currentTime)) reasons.push('realtime context clock did not advance');
  if (phase.missing || phase.dropped) reasons.push('one or more realtime samples missing or dropped');
  if (phase.contextIds.size!==1) reasons.push('realtime context identity unavailable or changed');
  return {complete:reasons.length===0,reasons:[...new Set(reasons)],missing:phase.missing,dropped:phase.dropped,
    contextIds:[...phase.contextIds], contextMetadata:[...phase.metadata.values()], samples:phase.samples.length,
    attribution:'single CDP realtime context; identity with Studio context is not independently verified',
    renderCapacityRaw:distribution(phase.samples.map(s=>s.renderCapacity)),
    callbackIntervalMean:distribution(phase.samples.map(s=>s.callbackIntervalMean)),
    callbackIntervalVariance:distribution(phase.samples.map(s=>s.callbackIntervalVariance)),
    contextTimeSeconds:phase.samples.length ? [phase.samples[0].currentTime,phase.samples.at(-1).currentTime] : null};
}
function realtimeContexts(contexts) { return [...contexts.values()].filter(c=>c.contextType==='realtime'); }
function acceptableContext(contexts) {
  const all=realtimeContexts(contexts);
  if (all.length!==1) return {reason:all.length ? 'multiple realtime contexts; Studio context cannot be identified' : 'no realtime context'};
  if (all[0].contextState!=='running') return {reason:'realtime context is not running'};
  return {context:all[0]};
}
function addSample(phase,context,data) {
  const fields=['renderCapacity','callbackIntervalMean','callbackIntervalVariance','currentTime'];
  if (!data || fields.some(k=>!finite(data[k]))) { phase.missing++; phase.reasons.add('invalid realtime data'); return; }
  if (phase.samples.length>=LIMIT) { phase.dropped++; return; }
  phase.contextIds.add(context.contextId);
  const metadata={sampleRate:context.sampleRate ?? null,callbackBufferSize:context.callbackBufferSize ?? null,renderQuantumSize:context.renderQuantumSize ?? null};
  phase.metadata.set(JSON.stringify(metadata),metadata);
  if (phase.metadata.size>1) phase.reasons.add('context callback metadata changed');
  phase.samples.push(Object.fromEntries(fields.map(k=>[k,data[k]])));
}

/** Start only when requested. CDP measures are sampled no faster than 250 ms. */
export async function startWebTiming(page, {intervalMs=250,timers={setTimeout,clearTimeout}}={}) {
  if (!Number.isFinite(intervalMs) || intervalMs<250) throw Error('Web timing interval must be at least 250 ms');
  let session, available=false, pageReady=false, stopped=false, paused=false, phase, timer, inflight;
  const contexts=new Map(), phases=[], setupErrors=[];
  const changed=({context})=>{
    if (!context?.contextId) return;
    contexts.set(context.contextId,context);
    if (phase && context.contextType==='realtime') {
      if (context.contextState!=='running') phase.reasons.add('realtime context changed to a non-running state');
      if (realtimeContexts(contexts).length>1) phase.reasons.add('multiple realtime contexts; Studio context cannot be identified');
    }
  };
  const destroyed=({contextId})=>{
    if (phase && contexts.get(contextId)?.contextType==='realtime') phase.reasons.add('realtime context destroyed');
    contexts.delete(contextId);
  };
  try { await page.evaluate(setupPage); pageReady=true; }
  catch(error) { setupErrors.push(`page setup: ${String(error)}`); }
  try {
    session=await page.context().newCDPSession(page);
    session.on('WebAudio.contextCreated',changed);
    session.on('WebAudio.contextChanged',changed);
    session.on('WebAudio.contextWillBeDestroyed',destroyed);
    await session.send('WebAudio.enable');
    available=true;
  } catch(error) { setupErrors.push(`CDP setup: ${String(error)}`); }

  async function snapshot() {
    if (!pageReady) return null;
    try { return await page.evaluate(snapshotPage); }
    catch(error) { setupErrors.push(`playbackStats: ${String(error)}`); return null; }
  }
  async function poll() {
    const active=phase;
    if (!active || stopped) return;
    const {context,reason}=acceptableContext(contexts);
    if (!available || !context) { active.missing++; active.reasons.add(reason ?? 'CDP unavailable'); return; }
    try {
      const result=await session.send('WebAudio.getRealtimeData',{contextId:context.contextId});
      if (contexts.get(context.contextId)?.contextState!=='running') active.reasons.add('context changed during sample');
      addSample(active,context,result?.realtimeData);
    } catch(error) {
      active.missing++; active.reasons.add('CDP realtime data failed');
      if (!setupErrors.some(e=>e.startsWith('CDP realtime data:'))) setupErrors.push(`CDP realtime data: ${String(error)}`);
    }
  }
  function schedule() {
    if (stopped || paused) return;
    timer=timers.setTimeout(()=>{
      inflight=poll().finally(()=>{ inflight=undefined; schedule(); });
    },intervalMs);
  }
  async function mark(name) {
    if (stopped) throw Error('Web timing monitor is closed');
    if (['startup','steady','drain'][phases.length]!==name) throw Error('Expected web timing phases in startup, steady, drain order');
    paused=true; timers.clearTimeout(timer);
    if (inflight) await inflight;
    const boundary=await snapshot();
    if (phase) phase.end=boundary;
    phase=newPhase(name,boundary);
    phases.push(phase);
    paused=false; schedule();
  }
  async function cleanup() {
    if (stopped) return;
    stopped=true;
    timers.clearTimeout(timer);
    if (inflight) await inflight;
    if (session) {
      session.off('WebAudio.contextCreated',changed);
      session.off('WebAudio.contextChanged',changed);
      session.off('WebAudio.contextWillBeDestroyed',destroyed);
      if (available) try { await session.send('WebAudio.disable'); } catch(error) { setupErrors.push(`CDP disable: ${String(error)}`); }
      try { await session.detach(); } catch(error) { setupErrors.push(`CDP detach: ${String(error)}`); }
    }
    if (pageReady) try { await page.evaluate(cleanupPage); } catch(error) { setupErrors.push(`page cleanup: ${String(error)}`); }
  }
  async function finish() {
    if (stopped) throw Error('Web timing monitor is closed');
    paused=true; timers.clearTimeout(timer);
    if (inflight) await inflight;
    if (phase) phase.end=await snapshot();
    await cleanup();
    return {cdpAvailable:available,errors:setupErrors,phases:Object.fromEntries(phases.map(p=>[p.name,
      {cdp:cdpSummary(p,available),playbackStats:countersBetween(p.start,p.end)}])),
      note:'CDP samples are diagnostic, not per-callback deadlines. Interval units follow CDP. Playback counters can update late or be visibility-limited; zero is not proof of no underruns.'};
  }
  return {mark,finish,cleanup};
}
