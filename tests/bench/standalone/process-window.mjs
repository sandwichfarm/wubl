import { cutExposure } from './process-exposure.mjs';
import { lifetime } from './process-lifetime.mjs';
import { roleClocks } from './process-role.mjs';

function bounds(data, a, b, goal) {
  const start = data.cuts.get(a.name), end = data.cuts.get(b.name);
  if (!start || !end || end.mid <= start.mid) return null;
  const wallMs = (end.mid-start.mid)/1e6;
  const driverMs = ((b.requestNs-a.requestNs)+(b.replyNs-a.replyNs))/2e6;
  const skew = [a,b].map(m => (m.replyNs-m.requestNs+m.leadNs)/1e6);
  const skewMs = skew[0]+skew[1];
  const clockMs = [a.tickSec,b.tickSec].every(Number.isFinite) ? 1000*(b.tickSec-a.tickSec) : null;
  const timingQualified = [a,b].every(m => m.captured[0] && m.captured[2]) && Math.max(...skew)<=25 && skewMs<=wallMs*.01
    && Math.abs(driverMs-wallMs)<=skewMs && clockMs!==null && Math.abs(clockMs-wallMs)<=skewMs+.1
    && (!goal || Math.abs(wallMs-goal)<=skewMs+512/48);
  return {start,end,a,b,wallMs,driverMs,clockMs,skewMs,timingQualified};
}

function memory(rows, column, filter) {
  let sum = 0, start, end, peak = 0, prev;
  for (const {mid,rows:processes} of rows) {
    let value = 0;
    for (const [id,row] of processes) {
      if (filter && !filter(id)) continue;
      if (!row[column]) return null;
      value += row[column]/1048576;
    }
    if (prev !== undefined) sum += (end+value)*.5*(mid-prev);
    start ??= value;
    end = value;
    peak = Math.max(peak,value);
    prev = mid;
  }
  return {start,end,mean:sum/(prev-rows[0].mid),peak};
}

function processMemory(life, roles, ok) {
  if (!ok) return {physicalMiB:null,rssMiB:null,virtualMiB:null,roleMemoryMiB:null};
  const get = (column,filter) => memory(life.rows,column,filter);
  const roleMemoryMiB = {};
  for (const role of new Set(roles.values())) {
    const match = id => roles.get(id)===role;
    roleMemoryMiB[role] = {physical:get(5,match),rss:get(4,match)};
  }
  return {physicalMiB:get(5),rssMiB:get(4),virtualMiB:get(6),roleMemoryMiB};
}

function roles(clocks, strict, pair) {
  const rendererMs = strict ? clocks.totals.renderer ?? null : null;
  const main = strict && clocks.main;
  const threads = strict ? clocks.threadMs : null;
  const workerCensusMatches = pair.a.workers===pair.b.workers && pair.a.workers===clocks.workers;
  return {
    mainQualified:!!main, mainMs:main ? main.mainMs : null, rendererMs,
    editorRendererMs:main ? main.host.nativeDelta : null,
    otherRenderersMs:main ? rendererMs-main.host.nativeDelta : null,
    roleCpuMs:strict ? clocks.totals : null,
    observedThreadsMs:threads, matchedWorkers:workerCensusMatches ? clocks.workers : null,
    workerCpuMs:workerCensusMatches ? threads?.worker ?? null : null,
  };
}

function limitations(life, memoryQualified, cpuRoles, clocks) {
  const limits = [];
  if (life.churn) limits.push('membership changed');
  if (!memoryQualified) limits.push('continuous memory unavailable');
  if (!cpuRoles.mainQualified) limits.push('page clock or renderer attribution unavailable');
  if (clocks.mainClock?.status==='missing') limits.push('Darwin editor clock unavailable');
  if (!cpuRoles.observedThreadsMs) limits.push('thread membership unavailable');
  return limits;
}

function assess(data,pair,terminal) {
  const life = lifetime(data,pair.start,pair.end);
  const clocks = roleClocks(data,pair,life);
  const periodic = data.header.mode === 'full';
  const gap = life.maxGapMs>3*data.header.periodNs/1e6;
  if (!terminal.ok) life.fail.add('unqualified terminal receipt');
  if (!pair.timingQualified) life.fail.add('clock or interval mismatch');
  if (!pair.a.captured[1] || !pair.b.captured[1]) life.fail.add('missing browser counter');
  if (periodic && gap) life.fail.add('observer sampling gap');
  if (!(life.cpuMs>0)) life.fail.add('nonpositive work');
  const reconciled = life.fail.size===0, strict = reconciled && !life.churn;
  const cpuRoles = roles(clocks,strict,pair);
  const mem = processMemory(life,clocks.roles,strict && periodic);
  const memoryQualified = !!(mem.physicalMiB && mem.rssMiB);
  const limits = limitations(life,memoryQualified,cpuRoles,clocks);
  return {
    strict,reconciled,memoryQualified,...mem,...cpuRoles,...cutExposure(data,pair,reconciled?life.cpuMs:null),reasons:[...life.fail],limits,
    cpuMs:reconciled ? life.cpuMs : null, strictCpuMs:strict ? life.cpuMs : null,
    evidence:{...(clocks.mainClock ? {mainClock:clocks.mainClock} : {}),observedMs:life.cpuMs,browserReferenceMs:clocks.browser,taskReferenceMs:clocks.task,
      toleranceMs:clocks.tolerance,joins:[...life.joins],exits:[...life.exits],samples:life.rows.length,
      maxScanMs:life.rows.reduce((max,row) => Math.max(max,(row.end-row.at)/1e6),0)},
    maxGapMs:life.maxGapMs,
  };
}

function definitions(data) {
  const full = data.marks.has('settled') ? 'steady-start' : 'play';
  return {
    cold:['launch','ready'], mount:['ready','admitted'], startup:['play','steady-start'],
    steady:['steady-start','steady-end',data.settings.steadyMs], drain:['steady-end','drain-end'],
    full:[full,'steady-end'], settled:['settled','steady-end'], playback:['play','drain-end'],
    batch:['batch-start','batch-end'], live:['live-start','live-end'],
    export1:['export-1-start','export-1-end'], export2:['export-2-start','export-2-end'],
    profile:['profile-start','profile-end',data.settings.steadyMs],
  };
}

export function windows(data, terminal) {
  const records = {};
  for (const [name,[from,to,goal]] of Object.entries(definitions(data))) {
    const a = data.marks.get(from), b = data.marks.get(to);
    if (!a || !b) continue;
    const pair = bounds(data,a,b,goal);
    if (!pair) {
      records[name] = null;
      continue;
    }
    if (name==='settled') {
      const anchor = data.marks.get('steady-start');
      const offset = anchor && bounds(data,anchor,a,15000);
      if (!offset?.timingQualified) pair.timingQualified = false;
    }
    const {wallMs,driverMs,clockMs,skewMs,timingQualified} = pair;
    records[name] = {from,to,wallMs,driverMs,clockMs,skewMs,timingQualified,...assess(data,pair,terminal)};
  }
  return records;
}
