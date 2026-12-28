import { inclusive, self, waited } from './process-read.mjs';

function waitReceipt(header, receipt) {
  const values = receipt?.wait4Us;
  if (values?.length !== 2 || receipt.childrenUs?.length !== 2 || header.childrenUs?.length !== 2) return null;
  const matches = values.every((n,i) =>
    Number.isSafeInteger(n) && n >= 0 && n === receipt.childrenUs[i]-header.childrenUs[i]);
  return matches ? (values[0]+values[1])/1000 : null;
}

function shutdown({ receipt, outcome, identities, events }) {
  const reasons = [];
  if (!receipt || !outcome?.clean || !outcome.linked) reasons.push('incomplete shutdown');
  if (receipt?.status !== 0 || receipt.interrupted) reasons.push('abnormal exit');
  const exited = new Set(events.filter(e => e.exit).map(e => e.alias));
  const unknown = [...identities.keys()].filter(id => !exited.has(id));
  if (!identities.has(1) || unknown.length || events.some(e => e.error)) reasons.push('unconfirmed exit');
  return {reasons,unknown};
}

function childScope(data,reasons) {
  const {services,settings,receipt,identities,samples,ms} = data;
  const ids = new Set();
  for (const [id,info] of identities) {
    if (info.detached) ids.add(id);
    else if (!info.parent && id!==1) reasons.push('unattributed service');
  }
  if (settings) {
    const expected = settings.host==='web' ? 2 : 0;
    if (services?.found!==expected || services?.issues.length || ids.size!==expected) {
      reasons.push('incomplete detached census');
    }
    if (!receipt?.detachedReleased) reasons.push('unconfirmed service teardown');
  }
  const elapsed = new Map();
  for (const {rows} of samples) {
    for (const id of ids) {
      const row = rows.get(id);
      if (row) elapsed.set(id,Math.max(elapsed.get(id) ?? 0,self(row)+waited(row)));
    }
  }
  const observedMs = [...elapsed.values()].reduce((s,v) => s+v,0)*ms;
  return {ids,observedMs};
}

function rootFloor(data,excluded) {
  // A launchd-owned handler cannot be reaped by the browser. Keep its
  // observations separate from the direct parent's wait4 lower bound.
  let selves = 0;
  for (const [id,info] of data.identities) if (!excluded.has(id)) selves += info.maxSelf;
  return data.samples.reduce((max,s) => {
    if (s.issues.length) return max;
    let live = 0;
    for (const [id,row] of s.rows) if (!excluded.has(id)) live += self(row)+waited(row);
    return Math.max(max,live);
  },selves)*data.ms;
}

export function terminal(data) {
  const { receipt, header, identities, events, samples } = data;
  const {reasons,unknown} = shutdown(data);
  const detached = childScope(data,reasons);
  const floorMs = rootFloor(data,detached.ids);
  const wait4Ms = waitReceipt(header,receipt);
  if (wait4Ms === null) reasons.push('missing or inconsistent wait4 receipt');
  if (wait4Ms === null || wait4Ms+.002 < floorMs) reasons.push('terminal CPU below observed work');
  return {
    ok:!reasons.length, reasons, status:receipt?.status ?? null, wait4Ms, floorMs,
    wait4Us:receipt?.wait4Us ?? null, observerMs:(receipt?.observerCpuNs ?? 0)/1e6,
    detached:{...data.services,ids:[...detached.ids],observedMs:detached.observedMs,
      released:receipt?.detachedReleased ?? null},
    enrolled:identities.size, unknown, forks:events.filter(e => e.fork).length,
    unstableScans:samples.filter(s => s.issues.length).length,
  };
}

function checkTransition(prev, next, life) {
  for (const [id, row] of prev) {
    const after = next.get(id);
    if (!after) {
      life.exits.add(id);
      continue;
    }
    if (row.some((v,i) => (i < 4 || i === 7) && v > after[i])) life.fail.add('counter regression');
  }
  for (const id of next.keys()) {
    if (!prev.has(id)) life.joins.add(id);
    if (life.exits.has(id)) life.fail.add('identity returned after exit');
  }
}

function edges(a,b) {
  if (!a || !b || a.position+1 !== b.position || a.issues.length || a.rows.size !== b.rows.size) return false;
  return [...a.rows].every(([id,row]) => b.rows.has(id) && waited(row) === waited(b.rows.get(id)));
}

function members(data, sample, detached, latest, fail) {
  if (detached.some(([id]) => !sample.rows.has(id))) fail.add('missing detached service');
  if (sample.issues.length || !sample.rows.has(1)) fail.add('incomplete process sample');
  for (const [id,row] of sample.rows) {
    latest.set(id,row);
    const info = data.identities.get(id);
    if (info.parent && !info.detached && !sample.rows.has(info.parent)) fail.add('unobserved parent');
    if (info.reused) fail.add('PID reuse');
  }
}

function observations(data, start, end) {
  const rows = data.samples.slice(start.position,end.position+1);
  const fail = new Set(), joins = new Set(), exits = new Set(), latest = new Map();
  for (const cut of [start,end]) {
    if (!edges(data.cuts.get(cut.name+'/check'),cut)) fail.add('unstable boundary');
  }
  const detached = [...data.identities].filter(([,info]) => info.detached);
  let maxGapMs = 0;
  let previous;
  for (const sample of rows) {
    members(data,sample,detached,latest,fail);
    if (previous) {
      maxGapMs = Math.max(maxGapMs,(sample.mid-previous.mid)/1e6);
      checkTransition(previous.rows,sample.rows,{joins,exits,fail});
      if (inclusive(sample.rows)<inclusive(previous.rows)) fail.add('tree counter regression');
    }
    previous = sample;
  }
  const events = data.events.filter(e => e.at >= start.at && e.at <= end.end);
  return {rows,latest,joins,exits,events,maxGapMs,fail};
}

function reconcile(data, life, start, end) {
  const {joins,exits,events,fail} = life;
  const starts = new Map(), forks = new Map(), departed = new Map();
  const add = (map, id, n) => map.set(id,(map.get(id) ?? 0)+n);
  for (const {alias,error,exit,fork} of events) {
    if (error || (exit && !exits.has(alias))) fail.add('unmatched process event');
    if (fork) add(forks,alias,1);
  }
  for (const id of joins) {
    const {born,parent} = data.identities.get(id);
    if (born < start.end || born > end.at) fail.add('preexisting or ambiguous join');
    add(starts,parent,1);
  }
  for (const id of new Set([...starts.keys(),...forks.keys()])) {
    if (starts.get(id) !== forks.get(id)) fail.add('unmatched child birth');
  }
  for (const id of exits) {
    const {parent} = data.identities.get(id);
    if (!end.rows.has(parent) || !events.some(e => e.exit && e.alias===id)) fail.add('unmatched child exit');
    const row = life.latest.get(id);
    add(departed,parent,self(row)+waited(row));
  }
  for (const [id,row] of end.rows) {
    const accrued = waited(row) - (start.rows.has(id) ? waited(start.rows.get(id)) : 0);
    if (accrued < (departed.get(id) ?? 0)) fail.add('missing child roll-up');
    if (accrued > 0 && !departed.has(id)) fail.add('unobserved waited work');
  }
}

export function lifetime(data, start, end) {
  const obs = observations(data,start,end);
  reconcile(data,obs,start,end);
  const total = inclusive(end.rows)-inclusive(start.rows);
  const churn = obs.joins.size + obs.exits.size + obs.events.length > 0;
  return { ...obs, churn, cpuMs:total*data.ms };
}
