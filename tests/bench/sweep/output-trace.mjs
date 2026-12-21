// Separate from allocation and UI profiling. Count wall time at both of
// Chromium's rendering boundaries, including preemption on the audio thread.
import { readTrace } from './profile.mjs';
import { startWebTiming } from './web-timing.mjs';

const names = {graph:'RealtimeAudioDestinationHandler::Render',output:'AudioDestination::Render'};
function distribution(values) {
  values.sort((a,b)=>a-b);
  const at=f=>values[Math.ceil(values.length*f)-1] ?? null;
  return {n:values.length,p50:at(.5),p95:at(.95),p99:at(.99),max:at(1)};
}
function timing(events,name,rate) {
  const calls=events.filter(e=>e.name===name && e.ph==='X');
  const threads=new Set(calls.map(e=>e.pid+'/'+e.tid)), sizes=new Set();
  const elapsed=[],margins=[];
  let frames=0, over=0;
  for (const e of calls) {
    const n=e.args?.frames;
    if (!Number.isSafeInteger(n) || n<=0 || !Number.isFinite(e.dur) || e.dur<0 || !(rate>0)) continue;
    const margin=n*1e6/rate-e.dur;
    if (margin<0) over++;
    elapsed.push(e.dur);
    margins.push(margin);
    sizes.add(n);
    frames+=n;
  }
  margins.sort((a,b)=>a-b);
  return {
    threads:threads.size, bufferFrames:[...sizes], seconds:frames>0 ? frames/rate : null,
    calls:calls.length, invalid:calls.length-elapsed.length, elapsedMicros:distribution(elapsed),
    marginP05Micros:margins[Math.ceil(margins.length*.05)-1] ?? null,
    overBudget:elapsed.length ? over : null,
  };
}

export function summarizeOutput({events, ...meta},sampleRate,elapsedMs) {
  const graph=timing(events,names.graph,sampleRate);
  const output=timing(events,names.output,sampleRate);
  const covers=boundary=>boundary.threads===1 && !boundary.invalid && boundary.seconds>0 &&
    Math.abs(boundary.seconds*1000-elapsedMs)<=Math.max(100,elapsedMs*.05);
  return {...meta,sampleRate,elapsedMs,graph,output,complete:!meta.partial && covers(graph) && covers(output),
    note:'Elapsed wall time compared to the reported frame count. Multiple graph quanta may share an output callback. Budget crossings are distinct from reported output underruns.'};
}

async function startTrace(page) {
  const session=await page.context().newCDPSession(page);
  let bufferFull=false;
  session.on('Tracing.bufferUsage',event=>{ if (event.percentFull>=.99) bufferFull=true; });
  const complete=new Promise(resolve=>session.once('Tracing.tracingComplete',resolve));
  try {
    await session.send('Tracing.start',{transferMode:'ReturnAsStream',bufferUsageReportingInterval:1000,
      traceConfig:{recordMode:'recordUntilFull',includedCategories:['audio','webaudio']}});
  } catch (error) {
    await session.detach();
    throw error;
  }
  return async () => {
    try { return await readTrace(session,complete,()=>bufferFull); }
    finally { await session.detach(); }
  };
}

export async function watchWebOutput(page) {
  const monitor=await startWebTiming(page);
  let endTrace, pending, ended=false;
  const errors=[];
  async function mark(phase) {
    if (phase==='drain' && endTrace) {
      pending=endTrace().catch(error=>{errors.push(String(error));return null;});
      endTrace=undefined;
    }
    await monitor.mark(phase);
    if (phase==='steady') {
      try {endTrace=await startTrace(page);}
      catch(error) {errors.push(String(error));}
    }
  }
  async function finish(elapsedMs) {
    const timing=await monitor.finish();
    ended=true;
    const read=await pending, steady=timing.phases.steady;
    const rate=steady?.cdp.contextMetadata[0]?.sampleRate;
    const trace=read ? summarizeOutput(read,rate,elapsedMs) : null;
    const counts=Object.values(timing.phases).map(p=>p.playbackStats.deltas?.underrunEvents);
    const events=counts.length===3 && counts.every(Number.isFinite) ? counts.reduce((x,y)=>x+y,0) : null;
    const over=trace?.output.overBudget;
    return {timing,trace,errors,underrunEvents:events,
      status:events>0 || over>0 ? 'dirty' :
        events===0 && steady.playbackStats.complete && steady.cdp.complete && trace?.complete ? 'observed-clean' : 'incomplete'};
  }
  async function cleanup() {
    if (!ended) await monitor.cleanup();
    if (endTrace) await endTrace().catch(error=>errors.push(String(error)));
    if (pending) await pending;
  }
  return {mark,finish,cleanup};
}
