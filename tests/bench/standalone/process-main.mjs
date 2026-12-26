import { self } from './process-read.mjs';

function candidates({a,b,wallMs},processes,tolerance) {
  if (![a.threadSec,b.threadSec,a.processSec,b.processSec].every(Number.isFinite)) return null;
  const delta = 1000*(b.threadSec-a.threadSec);
  const process = 1000*(b.processSec-a.processSec);
  if (!(delta>0 && delta<=wallMs+tolerance && delta<=process+tolerance)) return null;
  const matches = processes.filter(r => r.role==='renderer' && Math.abs(r.nativeDelta-process)<=tolerance);
  const known = processes.some(r => r.editor);
  return {delta,hosts:known ? matches.filter(r => r.editor) : matches};
}

function editorChanged({a,b}) {
  const editors = mark => mark.rows.filter(row => row.editor).map(row => row.alias);
  const x = editors(a), y = editors(b);
  return x.length>1 || y.length>1 || (x.length===1 && y.length===1 && x[0]!==y[0]);
}

function nativeClock(data, pair, id) {
  const values = [pair.a,pair.b].map(({name}) => {
    const threads = data.threads.get(name);
    if (!threads || threads.missing.includes(id)) return null;
    const rows = threads.rows.filter(([actor,,role]) => actor===id && role==='main');
    return rows.length>1 ? 'ambiguous' : rows[0];
  });
  const [a,b] = values;
  if (a==='ambiguous' || b==='ambiguous') return {status:'discontinuous',nativeMs:null};
  if (!a || !b) return {status:'missing',nativeMs:null};
  if (a[1]!==b[1] || b[3]<a[3]) return {status:'discontinuous',nativeMs:null};
  return {status:'matched',nativeMs:(b[3]-a[3])/1e6};
}

function matchesEdges(data,pair,id) {
  return [[pair.a,pair.start],[pair.b,pair.end]].every(([mark,cut]) => {
    const row = cut.rows.get(id);
    const tolerance = Math.max(2,(mark.replyNs-mark.requestNs+mark.leadNs)/1e6);
    return row && Math.abs(self(row)*data.ms-mark.processSec*1000)<=tolerance;
  });
}

function compare(data,pair,host,delta) {
  const {status,nativeMs} = nativeClock(data,pair,host.id);
  const toleranceMs = Math.max(2,pair.skewMs);
  const differenceMs = nativeMs===null ? null : Math.abs(delta-nativeMs);
  const valid = differenceMs===null || differenceMs<=toleranceMs;
  const mainClock = {alias:host.id,status:valid ? status : 'disagrees',nativeMs,differenceMs,toleranceMs};
  const main = valid && status!=='discontinuous' ? {host,mainMs:delta} : null;
  return {mainClock,main};
}

export function editorCpu(data,pair,processes,tolerance) {
  const page = candidates(pair,processes,tolerance);
  if (!page) return {main:null};
  const {hosts,delta} = page;
  // Retain exact replay of the archived qualification runs. The production
  // operator requires v2, which records independent Darwin corroboration.
  if (!data.settings.nativeCheck) return {main:hosts.length===1 ? {mainMs:delta,host:hosts[0]} : null};
  if (editorChanged(pair)) return {main:null,mainClock:{status:'editor changed'}};
  if (hosts.length===1) return compare(data,pair,hosts[0],delta);
  const unique = hosts.filter(host => matchesEdges(data,pair,host.id))
    .map(host => compare(data,pair,host,delta))
    .filter(row => row.mainClock.status==='matched');
  if (unique.length!==1) return {main:null,mainClock:{status:'ambiguous'}};
  unique[0].mainClock.disambiguated = true;
  return unique[0];
}
