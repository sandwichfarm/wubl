import { self, waited } from './process-read.mjs';

export function driverClock() {
  const origin = process.hrtime.bigint();
  const cpu = process.cpuUsage();
  return () => {
    const {user,system} = process.cpuUsage(cpu);
    return {ageNs:Number(process.hrtime.bigint()-origin),cpuUs:user+system,rssBytes:process.memoryUsage.rss()};
  };
}

function snapshot(data, cut) {
  if (!cut) return null;
  let active=0, accrued=0, services=0;
  for (const [id,row] of cut.rows) {
    if (data.identities.get(id).detached) services += self(row)+waited(row);
    else {
      active += self(row);
      accrued += waited(row);
    }
  }
  return {
    atNs:cut.mid, activeSelfMs:active*data.ms, waitedMs:accrued*data.ms,
    detachedMs:services*data.ms, issues:cut.issues,
  };
}

// A launchd child cannot supply a direct parent's final wait4. Retain the
// observed lower bound, its coverage span and the outstanding terminal gap.
function detachedSpan(data,id) {
  const rows = data.samples.filter(sample => sample.rows.has(id));
  const first = rows[0], last = rows.at(-1);
  const startedNs = data.identities.get(id).born;
  const exitedNs = data.events.find(e => e.exit && e.alias===id)?.at ?? null;
  const cpuMs = cut => cut ? (self(cut.rows.get(id))+waited(cut.rows.get(id)))*data.ms : null;
  return {id,startedNs,firstObservedNs:first?.mid ?? null,firstCpuMs:cpuMs(first),
    lastObservedNs:last?.mid ?? null,lastCpuMs:cpuMs(last),exitedNs};
}

// Fork notes can coalesce. Keep parent-specific counts so a surplus on
// one parent cannot silently cancel a deficit on another.
function forkCensus(data) {
  const counts = new Map();
  function record(id,key) {
    if (!counts.has(id)) counts.set(id,{id,forkNotes:0,childrenSeen:0});
    counts.get(id)[key]++;
  }
  for (const info of data.identities.values()) if (info.parent) record(info.parent,'childrenSeen');
  for (const event of data.events) if (event.fork) record(event.alias,'forkNotes');
  return [...counts.values()];
}

export function launchExposure(data) {
  const driver = data.outcome?.driver;
  if (!driver) return {};
  const ids = [...data.identities].filter(([,info]) => info.detached);
  return {exposure:{
    driver, ...(data.settings.nativeCheck ? {parents:forkCensus(data)} : {}),
    rootBornNs:data.identities.get(1)?.born ?? null,
    rootWait4Ns:data.receipt?.reapedNs ?? null, terminalNs:data.receipt?.ageNs ?? null,
    firstPage:snapshot(data,data.cuts.get('launch')),
    finalMark:snapshot(data,data.cuts.get([...data.marks.keys()].at(-1))),
    detached:ids.map(([id]) => detachedSpan(data,id)),
  }};
}

export function cutExposure(data,pair,totalMs) {
  if (!pair.a.driver || !pair.b.driver) return {};
  const first = data.threads.get(pair.a.name)?.observerNs;
  const last = data.threads.get(pair.b.name)?.observerNs;
  const delta = snapshot(data,pair.end).detachedMs-snapshot(data,pair.start).detachedMs;
  return {exposure:{
    driverCpuMs:(pair.b.driver.cpuUs-pair.a.driver.cpuUs)/1000,
    observerCpuMs:last>=first ? (last-first)/1e6 : null,
    rootTreeCpuMs:totalMs===null ? null : totalMs-delta,
    detachedCpuMs:totalMs===null ? null : delta,
  }};
}
