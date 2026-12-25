import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

export function observer(pid, cdp, signal) {
  const identities = new Map(), roles = new Map();
  const clock = performance.now();

  function label(r) {
    const key = r.pid + '-' + r.birth;
    if (!identities.has(key)) identities.set(key, 'p' + (identities.size + 1));
    return identities.get(key);
  }

  async function snapshot() {
    const at = performance.now();
    const info = await cdp.send('SystemInfo.getProcessInfo').catch(() => null);
    const types = new Map(info?.processInfo.map(p => [p.id, p.type]) ?? []);
    const captured = await promisify(execFile)('/usr/bin/python3', [
      '-I', '-S', join(import.meta.dirname,'processes.py'), String(pid),
    ], { signal, timeout:3000, maxBuffer:256*1024 }).catch(() => null);
    signal.throwIfAborted();
    const data = captured ? JSON.parse(captured.stdout) : { rows:[], issues:['libproc unavailable'], mach:null };
    const rows = data.rows.map(r => {
      const row = { id:label(r), role:types.get(r.pid) ?? 'other', rss:r.rss, physical:r.physical, cpu:r.cpu };
      roles.set(r.pid, { id:row.id, role:row.role });
      return row;
    });
    if (!rows.length) data.issues.push('missing process tree');
    const total = field => data.issues.length ? null : rows.reduce((sum, r) => sum + r[field], 0);
    return {
      atMs:performance.now()-clock, durationMs:performance.now()-at, rows, issues:data.issues, mach:data.mach,
      rss:total('rss'), physical:total('physical'),
    };
  }
  return { snapshot, roles };
}

export function usage(snapshots) {
  const first = snapshots[0], last = snapshots.at(-1);
  if (!first || !last || last.atMs <= first.atMs) return null;
  const initial = new Map(first.rows.map(r => [r.id, r.cpu]));
  const steady = snapshots.every(s => !s.issues.length && s.rows.length === initial.size &&
    s.rows.every(r => initial.has(r.id) && r.cpu >= initial.get(r.id)));
  const elapsedMs = last.atMs-first.atMs;
  if (!steady || !initial.size) return { complete:false, elapsedMs, pct:null, per:null };
  const per = last.rows.map(r => ({ id:r.id, role:r.role, pct:100000*(r.cpu-initial.get(r.id))/elapsedMs }));
  return { complete:true, elapsedMs, pct:per.reduce((sum,r) => sum+r.pct, 0), per };
}
