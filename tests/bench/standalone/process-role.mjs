import { editorCpu } from './process-main.mjs';
import { self } from './process-read.mjs';

function category(label) {
  const role = label.toLowerCase();
  if (['renderer','browser','gpu'].includes(role)) return role;
  if (role.includes('audio')) return 'audio';
  if (role.includes('network')) return 'network';
  return 'utility';
}

function census(data, sample, mark, fail) {
  const map = new Map();
  for (const {alias,role,seconds,editor} of mark.rows) {
    if (!sample.rows.has(alias) || map.has(alias) || !Number.isFinite(seconds) || seconds<0) {
      fail.add('incomplete browser census');
      continue;
    }
    map.set(alias, {role:category(role),cpuMs:seconds*1000,editor});
  }
  let native = 0;
  for (const [id,row] of sample.rows) {
    const identity = data.identities.get(id);
    if (identity.native || identity.detached) {
      if (identity.native) native++;
      if (map.has(id)) fail.add('overlapping service identity');
      map.set(id,{role:identity.native?'native':'crashpad',cpuMs:row[7]*data.ms});
    }
    if (!map.has(id)) fail.add('missing browser identity');
  }
  if (native !== Number(data.settings.host==='desktop')) fail.add('native helper mismatch');
  if (map.get(1)?.role !== 'browser') fail.add('browser root mismatch');
  return map;
}

function commonRole(x,y,fail) {
  if (x && y && x.role !== y.role) fail.add('process role changed');
  return {role:y?.role ?? x?.role ?? 'unknown', editor:x?.editor && y?.editor};
}

function processClocks(data, pair, id, census, life) {
  const before = pair.start.rows.get(id);
  const after = life.latest.get(id);
  const x = census.left.get(id), y = census.right.get(id);
  const {role,editor} = commonRole(x,y,life.fail);
  const nativeDelta = data.ms * (self(after) - (before ? self(before) : 0));
  const taskDelta = data.ms * (after[7] - (before?.[7] ?? 0));
  const reference = (y?.cpuMs ?? after[7]*data.ms) - (x?.cpuMs ?? 0);
  if (reference < 0 || !after[7] || (before && !before[7])) life.fail.add('unavailable CPU clock');
  return {id,role,nativeDelta,reference,taskDelta,editor};
}

function checkClocks(data, pair, life, tolerance) {
  const {start,end,a,b} = pair;
  const left = census(data,start,a,life.fail), right = census(data,end,b,life.fail);
  let browser = 0, task = 0;
  const totals = {}, roles = new Map(), processes = [];
  for (const id of life.latest.keys()) {
    const info = processClocks(data,pair,id,{left,right},life);
    const {role,nativeDelta,reference,taskDelta} = info;
    if (Math.abs(nativeDelta-reference) > tolerance || Math.abs(nativeDelta-taskDelta) > tolerance) {
      life.fail.add('process CPU disagreement');
    }
    browser += reference;
    task += taskDelta;
    roles.set(id,role);
    totals[role] = (totals[role] ?? 0)+nativeDelta;
    processes.push(info);
  }
  if (Math.abs(browser-life.cpuMs)>tolerance || Math.abs(task-life.cpuMs)>tolerance) {
    life.fail.add('inclusive CPU disagreement');
  }
  return {browser,task,totals,roles,processes};
}

function threadDeltas(data, pair, roles) {
  const left = data.threads.get(pair.a.name), right = data.threads.get(pair.b.name);
  if (!left || !right) return null;
  if ([...left.missing,...right.missing].some(id => roles.get(id)==='renderer')) return null;
  const before = new Map(left.rows.map(([id,tid,role,ns]) => [tid,{id,role,ns}]));
  const totals = {};
  let workers = 0;
  for (const [id,tid,role,ns] of right.rows) {
    const start = before.get(tid);
    if (start?.id !== id || start.role !== role || start.ns > ns) return null;
    if (roles.get(id)==='renderer') {
      totals[role] = (totals[role] ?? 0)+(ns-start.ns)/1e6;
      if (role==='worker') workers++;
    }
    before.delete(tid);
  }
  return before.size ? null : {threadMs:totals,workers};
}

export function roleClocks(data, pair, life) {
  const tolerance = Math.max(2, pair.skewMs, Math.abs(life.cpuMs)*.01);
  const clocks = checkClocks(data,pair,life,tolerance);
  const threads = threadDeltas(data,pair,clocks.roles);
  const editor = editorCpu(data,pair,clocks.processes,tolerance);
  return {...clocks,threadMs:threads?.threadMs ?? null,workers:threads?.workers ?? null,...editor,tolerance};
}
