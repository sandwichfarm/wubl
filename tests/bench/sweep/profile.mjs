// Optional CDP profiling. Never enable during the low-overhead A/B sweep.
// A trace reports only instrumented activity; CPU time uses Chrome thread timestamps (tts/tdur),
// never wall duration. Per-thread interval unions avoid double-counting nested trace events.
import { StringDecoder } from 'node:string_decoder';
const MAX_BYTES = 128 * 1024 * 1024;
const MAX_EVENT_BYTES = 2 * 1024 * 1024;
const MAX_EVENTS = 300_000;
const CATEGORIES = ['devtools.timeline', 'v8', 'toplevel', 'blink.user_timing'];
const CATEGORY = [
  ['gc', /^(?:MinorGC|MajorGC|V8\.GC|GCEvent)/i],
  ['style', /^(?:UpdateLayoutTree|RecalculateStyles|ScheduleStyleRecalculation|ParseAuthorStyleSheet)/],
  ['layout', /^Layout/],
  ['paint', /^(?:Paint|PrePaint|PaintImage|RasterTask|CompositeLayers|UpdateLayer)/],
  ['script', /^(?:FunctionCall|EvaluateScript|RunScript|V8\.Execute|EventDispatch|FireAnimationFrame|TimerFire|CompileScript|RunMicrotasks)/],
];
const classify = name => CATEGORY.find(([,re]) => re.test(name))?.[0] ?? 'other';

// Computes the union and exclusive categories over one clock, using the deepest named
// active interval. Overlapping intervals are attributed once, even if malformed/crossing.
export function intervalStats(items, start, duration) {
  const boundaries = [];
  for (const e of items) {
    const a = e[start], d = e[duration];
    if (!Number.isFinite(a) || !Number.isFinite(d) || d <= 0) continue;
    const entry = {start:a,end:a+d,cat:classify(e.name), name:e.name};
    boundaries.push([a,1,entry], [a+d,-1,entry]);
  }
  boundaries.sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  const active = new Set(), totals = {other:0,script:0,style:0,layout:0,paint:0,gc:0};
  let previous, total = 0;
  for (const [at, kind, entry] of boundaries) {
    if (previous !== undefined && at > previous && active.size) {
      let best;
      for (const e of active) if (!best || (best.cat === 'other' && e.cat !== 'other') || (best.cat !== 'other') === (e.cat !== 'other') && (e.start > best.start || e.start === best.start && e.end < best.end)) best = e;
      const dt = at-previous; total += dt; totals[best.cat] += dt;
    }
    if (kind === 1) active.add(entry); else active.delete(entry);
    previous = at;
  }
  return {total, categories:totals};
}

function traceMetadata(e, index, mainFrame) {
  if (e.name === 'wubl-sweep-main' && Number.isInteger(e.pid)) index.framePids.set(mainFrame, e.pid);
  if (e.name === 'process_name' && e.args?.name) index.processes.set(e.pid,e.args.name);
  if (e.name === 'thread_name' && e.args?.name) index.names.set(`${e.pid}:${e.tid}`,e.args.name);
  const frames = e.args?.data?.frames ?? e.args?.frames;
  if (Array.isArray(frames)) for (const f of frames) if (f.frame && Number.isInteger(f.processId)) index.framePids.set(f.frame,f.processId);
}
function traceInterval(e, index) {
  if (!Number.isInteger(e.pid) || !Number.isInteger(e.tid)) return;
  const id = `${e.pid}:${e.tid}`;
  if (e.ph === 'B') { const stack = index.stacks.get(id) ?? []; stack.push(e); index.stacks.set(id,stack); return; }
  let x = e;
  if (e.ph === 'E') {
    const begin = index.stacks.get(id)?.pop(); if (!begin) return;
    x = {...begin, ph:'X', dur:e.ts-begin.ts, ...(Number.isFinite(e.tts) && Number.isFinite(begin.tts) ? {tdur:e.tts-begin.tts} : {})};
  }
  if (x.ph !== 'X' || !Number.isFinite(x.dur) || x.dur <= 0) return;
  const list = index.groups.get(id) ?? []; list.push(x); index.groups.set(id,list);
}
function traceIndex(events, mainFrame) {
  const index = {processes:new Map(), names:new Map(), groups:new Map(), stacks:new Map(), framePids:new Map()};
  for (const e of events.slice(0, MAX_EVENTS)) { traceMetadata(e,index,mainFrame); traceInterval(e,index); }
  return index;
}
function traceRole({name,pid,mainPid,mainFrame,framePids}) {
  if (/AudioWorklet/i.test(name)) return 'audio-worklet';
  if (/DedicatedWorker|WorkerThread|Worker thread/i.test(name)) return 'worker';
  if (/Compositor/i.test(name)) return 'compositor';
  if (!/^(CrRendererMain|RendererMain)$/.test(name)) return 'other';
  if (mainPid === undefined) return 'renderer-main-unknown-frame';
  const hasIframe = [...framePids.entries()].some(([frame,p]) => frame !== mainFrame && p === pid);
  if (pid === mainPid) return hasIframe ? 'main-renderer-shared' : 'main-renderer';
  return hasIframe ? 'iframe-renderer' : 'renderer-other';
}
function gcIntervals(items) {
  const gc = items.filter(e => classify(e.name) === 'gc').sort((a,b)=>a.ts-b.ts || b.dur-a.dur);
  let end = -Infinity, count = 0;
  for (const e of gc) if (e.ts >= end) { count++; end=e.ts+e.dur; } else end=Math.max(end,e.ts+e.dur);
  return {gc,count};
}
function summarizeThread({id,items,index,mainFrame,seconds}) {
  const [pid,tid] = id.split(':').map(Number), name = index.names.get(id) ?? 'unknown', process = index.processes.get(pid) ?? 'unknown';
  const role = traceRole({name,pid,mainPid:index.framePids.get(mainFrame),mainFrame,framePids:index.framePids});
  if (role === 'other') return null;
  const wall = intervalStats(items,'ts','dur'), cpuItems = items.filter(e => Number.isFinite(e.tts) && Number.isFinite(e.tdur));
  const cpu = intervalStats(cpuItems,'tts','tdur'), {gc,count} = gcIntervals(items);
  const perSecond = value => Math.round(value / 1000 / seconds * 100) / 100;
  const convert = o => Object.fromEntries(Object.entries(o).map(([k,v])=>[k,perSecond(v)]));
  return {pid,tid,name,process,role, cpuMsPerSec:cpuItems.length ? perSecond(cpu.total) : null, activityWallMsPerSec:perSecond(wall.total), cpuCategoriesMsPerSec:cpuItems.length ? convert(cpu.categories) : null, activityCategoriesMsPerSec:convert(wall.categories), gcCount:count, gcWallMsPerSec:perSecond(intervalStats(gc,'ts','dur').total), instrumentedEvents:items.length, cpuTimedEvents:cpuItems.length};
}
export function parseTrace(events, mainFrame, seconds) {
  const index = traceIndex(events,mainFrame), mainPid = index.framePids.get(mainFrame);
  const threads = [...index.groups].map(([id,items])=>summarizeThread({id,items,index,mainFrame,seconds})).filter(Boolean);
  return {mainFramePid:mainPid ?? null, frameMappingAvailable:mainPid !== undefined, truncated:events.length > MAX_EVENTS, threads};
}

// Parse the traceEvents array incrementally; cap bytes, event count, and any one event.
// This keeps useful early events if Chrome emits more trace data than the budget.
function traceArgs(e) {
  if (['thread_name','process_name','TracingStartedInBrowser','FrameCommittedInBrowser'].includes(e.name)) return e.args;
  // Preserve actual buffer sizes at the Chromium graph and device boundaries.
  if (e.name==='AudioDestination::Render' || e.name==='RealtimeAudioDestinationHandler::Render') return {frames:e.args?.frames};
}

export class TraceStreamParser {
  events = [];
  truncated = false;
  privateHeader = '';
  found = false;
  depth = 0;
  quoted = false;
  escape = false;
  pieces = [];
  itemBytes = 0;
  dropping = false;
  finished = false;
  header(chunk) {
    const header = this.privateHeader + chunk;
    const match = /"traceEvents"\s*:\s*\[/.exec(header);
    if (!match) { this.privateHeader = header.slice(-4096); return null; }
    this.privateHeader = ''; this.found = true;
    return header.slice(match.index + match[0].length);
  }
  complete(part) {
    this.itemBytes += part.length;
    if (!this.dropping && this.itemBytes <= MAX_EVENT_BYTES) {
      this.pieces.push(part);
      const e=JSON.parse(this.pieces.join(''));
      const args = traceArgs(e);
      this.events.push({name:e.name,pid:e.pid,tid:e.tid,ph:e.ph,ts:e.ts,dur:e.dur,tts:e.tts,tdur:e.tdur,...(args ? {args} : {})});
      if (this.events.length >= MAX_EVENTS) { this.truncated=true; this.finished=true; }
    } else this.truncated=true;
    this.pieces=[];
  }
  character(c) {
    if (this.quoted) {
      if (this.escape) this.escape=false;
      else if (c === '\\') this.escape=true;
      else if (c === '"') this.quoted=false;
    } else if (c === '"') this.quoted=true;
    else if (c === '{' || c === '[') this.depth++;
    else if (c === '}' || c === ']') this.depth--;
  }
  remainder(part) {
    this.itemBytes += part.length;
    if (this.itemBytes > MAX_EVENT_BYTES) { this.dropping=true; this.pieces=[]; this.truncated=true; }
    else if (!this.dropping) this.pieces.push(part);
  }
  push(chunk) {
    if (this.finished) return;
    if (!this.found) { chunk = this.header(chunk); if (chunk === null) return; }
    let segment = this.depth ? 0 : -1;
    for (let i=0;i<chunk.length;i++) {
      const c=chunk[i];
      if (!this.depth) {
        if (c === ']') { this.finished=true; break; }
        if (c !== '{') continue;
        this.depth=1; this.quoted=false; this.escape=false; segment=i; this.itemBytes=0; this.dropping=false;
        continue;
      }
      this.character(c);
      if (!this.depth) { this.complete(chunk.slice(segment,i+1)); segment=-1; if (this.finished) break; }
    }
    if (this.depth && segment >= 0) this.remainder(chunk.slice(segment));
  }
}

async function streamTrace(cdp, stream) {
  let size = 0;
  const parser = new TraceStreamParser(), decoder = new StringDecoder('utf8');
  try {
    for (;;) {
      const part = await cdp.send('IO.read',{handle:stream,size:1024*1024});
      const chunk = Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8');
      size += chunk.length;
      if (size > MAX_BYTES) { parser.truncated=true; break; }
      parser.push(decoder.write(chunk));
      if (part.eof || parser.finished) break;
    }
    parser.push(decoder.end());
    if (!parser.found) throw new Error('traceEvents array missing');
    return {events:parser.events,bytes:size,truncated:parser.truncated || !parser.finished};
  } finally { await cdp.send('IO.close',{handle:stream}).catch(() => { /* The target may have already closed. */ }); }
}

export async function readTrace(cdp,complete,isBufferFull) {
  await cdp.send('Tracing.end');
  let timer;
  const timeout = new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error('trace completion timed out')),10000);
  });
  const result = await Promise.race([complete,timeout]).finally(()=>clearTimeout(timer));
  if (!result.stream) throw new Error('Chrome returned no trace stream');
  const read = await streamTrace(cdp,result.stream);
  const truncated = read.truncated || read.events.length >= MAX_EVENTS;
  const bufferFull=isBufferFull(), dataLoss=!!result.dataLossOccurred;
  return {...read,truncated,dataLoss,bufferFull,partial:truncated || dataLoss || bufferFull};
}

export async function startProfile(page) {
  let cdp;
  try { cdp = await page.context().newCDPSession(page); } catch (e) { return {stop: async () => ({seconds:0,trace:null,allocations:null,errors:[`CDP unavailable: ${String(e)}`]})}; }
  const errors = [];
  let frame = null, tracing = false, sampling = false, collectedObjects = false;
  try { frame = (await cdp.send('Page.getFrameTree')).frameTree.frame.id; } catch (e) { errors.push(`frame lookup: ${String(e)}`); }
  try {
    await cdp.send('HeapProfiler.enable');
    try { await cdp.send('HeapProfiler.startSampling',{samplingInterval:32768,includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true}); collectedObjects = true; }
    catch { await cdp.send('HeapProfiler.startSampling',{samplingInterval:32768}); }
    sampling = true;
  } catch (e) { errors.push(`allocation sampling: ${String(e)}`); }
  let bufferFull = false;
  cdp.on('Tracing.bufferUsage', usage => { if ((usage.percentFull ?? 0) >= .99) bufferFull = true; });
  let completed;
  const complete = new Promise(resolve => { completed=resolve; });
  cdp.on('Tracing.tracingComplete', completed);
  try { await cdp.send('Tracing.start',{transferMode:'ReturnAsStream',bufferUsageReportingInterval:1000,traceConfig:{recordMode:'recordUntilFull',includedCategories:CATEGORIES}}); tracing = true; }
  catch (e) { errors.push(`trace: ${String(e)}`); }
  const started = performance.now();
  if (tracing) await page.evaluate(() => performance.mark('wubl-sweep-main'));
  return { async stop() {
    const seconds = Math.max(.001,(performance.now()-started)/1000);
    let trace = null, allocations = null;
    // Stop both clocks before parsing either result. Reading a large trace can take seconds.
    const heap = sampling ? cdp.send('HeapProfiler.stopSampling').catch(e => {
      errors.push('allocation sampling stop: ' + String(e));
      return undefined;
    }) : undefined;
    if (tracing) {
      try {
        const {events,...metadata} = await readTrace(cdp,complete,()=>bufferFull);
        trace = {...parseTrace(events,frame,seconds),...metadata};
        if (trace.dataLoss) errors.push('Chrome trace buffer reported data loss');
        if (trace.bufferFull) errors.push('Chrome trace buffer reached capacity; trace may be incomplete');
        if (trace.partial) errors.push('trace is partial: per-second figures are lower bounds and thread coverage may be incomplete');
      } catch (e) { errors.push(`trace read: ${String(e)}`); }
    }
    const samples = await heap;
    if (samples) {
      try {
        const {profile} = samples;
        const sites = new Map();
        const sum = n => {
          if (n.selfSize > 0) {
            const frame = n.callFrame ?? {};
            const key = [frame.functionName, frame.url?.split('/').pop()?.slice(0,100), frame.lineNumber, frame.columnNumber].join('/');
            sites.set(key, (sites.get(key) ?? 0) + n.selfSize);
          }
          return n.selfSize + n.children.reduce((a,c)=>a+sum(c),0);
        };
        const bytes = sum(profile.head);
        allocations = {sampledBytes:bytes, sampledBytesPerSec:Math.round(bytes/seconds), sampleCount:profile.samples?.length ?? null, collectedObjectsRequested:collectedObjects, collectedObjectsIncluded:collectedObjects ? 'requested-not-verified' : false, target:'main page', topSites:[...sites].sort((a,b) => b[1]-a[1]).slice(0,8)};
      } catch (e) { errors.push(`allocation sampling stop: ${String(e)}`); }
    }
    await cdp.detach().catch(() => { /* The profiling target may have already closed. */ });
    return {seconds,trace,allocations,errors,notes:['CPU uses Chrome thread timestamps and activity uses wall time. Both cover instrumented events only.','Allocations are sampled estimates for the page target.']};
  }};
}
