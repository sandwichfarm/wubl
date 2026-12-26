// The matched matrix uses the launch-scoped observer. Older ad hoc sweeps use ps.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { openMeasuredBrowser, trackResources } from '../standalone/process-run.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const OUT_DIR = resolve(REPO, 'test-results/sweep');
mkdirSync(OUT_DIR, { recursive: true });
const req = createRequire(REPO + '/package.json');
export const { chromium } = req('playwright');
const { serve } = req(REPO + '/apps/desktop/server.cjs');

export async function launch({ dist = resolve(REPO, 'apps/studio/dist'), channel, query = '', dir, resourceMode, steadyMs } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'wubl-sweep-'));
  const options = {
    headless: true,
    ...(process.env.FLOW_MATRIX==='1' ? {chromiumSandbox:true} : {}),
    ...(channel ? { channel } : {}),
    // Keep Chromium muted after the mixer. The worklet and all internal meters still run.
    args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
  };
  let http, proc, browser, measured;
  async function close() {
    try {
      if (measured) return await measured.close();
      await browser?.close().catch(() => { /* Still close the server. */ });
      await proc?.close().catch(() => { /* It may already have exited. */ });
    } finally {
      http?.close();
      rmSync(folder, {recursive:true, force:true});
    }
  }
  try {
    http = await serve(dist, folder);
    if (trackResources(resourceMode)) {
      measured = await openMeasuredBrowser({host:'web', options, dir, resourceMode, steadyMs});
      browser = measured.browser;
    } else {
      proc = await chromium.launchServer(options);
      browser = await chromium.connect(proc.wsEndpoint());
    }
    const page = await browser.newPage({viewport:{width:1440, height:900}});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await measured?.attach(page);
    await page.goto(http.origin + '/' + query);
    await page.waitForFunction(() => window.__wubl?.audioError || (window.__wubl?.devices?.length && window.__wubl.audioRunning), null, {timeout:30000});
    const err = await page.evaluate(() => window.__wubl.audioError);
    if (err) throw new Error(err);
    await measured?.mark('ready');
    return { ...measured, browser, page, pid:measured?.pid ?? proc.process().pid, version:browser.version(),
      errors, close, child:proc?.process() };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function ready(page, n, timeout = 60000) {
  await page.waitForFunction((n) => {
    const s = window.__wubl;
    return s?.devices.length === n && s.devices.every((d) => d.status === 'streaming') && s.studio.audibleFrame > 0;
  }, n, { timeout });
}

// Process tree of the browser root: [{pid,ppid,rss,cpu,comm,args}]
export function tree(pid) {
  const rows = execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,rss=,time=,command='], { encoding: 'utf8' }).trim().split('\n').map((l) => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    return m && { pid: m[1], ppid: m[2], rss: Number(m[3]) / 1024, cpu: m[4].split(':').reduce((n, s) => n * 60 + Number(s), 0), args: m[5] };
  }).filter(Boolean);
  const ids = new Set([String(pid)]);
  for (let n = 0; n < 10; n++) for (const r of rows) if (ids.has(r.ppid)) ids.add(r.pid);
  return rows.filter((r) => ids.has(r.pid)).map((r) => ({ ...r, type: (r.args.match(/--type=(\S+)/) || [, 'browser'])[1], util: (r.args.match(/--utility-sub-type=(\S+)/) || [])[1] }));
}
function hostClock() {
  let total = 0, idle = 0;
  const processors = cpus();
  for (const { times } of processors) {
    total += times.user + times.nice + times.sys + times.idle + times.irq;
    idle += times.idle;
  }
  return { total, idle, n: processors.length };
}

// Sample machine load around the same interval on both fixtures. A missing
// process only gives a lower bound for app CPU, so omit the background split.
function hostLoad(a,b,pct,complete) {
  const count = a.host?.n;
  if (!count || count !== b.host?.n || b.now <= a.now) return {};
  const total = b.host.total - a.host.total, idle = b.host.idle - a.host.idle;
  if (!(total > 0 && idle >= 0 && idle <= total)) return {};
  const hostPct = +(100 * count * (1 - idle / total)).toFixed(1);
  return { hostPct, backgroundPct:complete ? +Math.max(0,hostPct-pct).toFixed(1) : null,
    clock:{cores:count,totalMs:total,idleMs:idle,wallMs:b.now-a.now} };
}

export function sample(pid) {
  const t = tree(pid);
  return { now: performance.now(), host:hostClock(), cpu: t.reduce((n, r) => n + r.cpu, 0), rss: t.reduce((n, r) => n + r.rss, 0), procs: t };
}
export function cpuDelta(a, b) {
  const scale = 100000 / (b.now - a.now);
  const per = {};
  const prev = new Map(a.procs.map((r) => [r.pid, r]));
  const joined = [];
  let pct = 0, busiestRenderer = null;
  let countersValid = b.procs.length > 0 && b.now > a.now;
  for (const r of b.procs) {
    const start = prev.get(r.pid);
    if (!start) { joined.push(r.type); continue; }
    prev.delete(r.pid);
    const k = r.type + (r.util ? ':' + r.util.split('.').pop() : '');
    const delta = (r.cpu - start.cpu) * scale;
    if (!Number.isFinite(delta) || delta < 0) countersValid = false;
    pct += delta;
    if (r.type === 'renderer') busiestRenderer = Math.max(busiestRenderer ?? 0, delta * 10);
    per[k] = (per[k] ?? 0) + delta;
  }
  // With PID churn this is only the CPU of the surviving processes, never a negative delta.
  const complete = countersValid && !prev.size && !joined.length;
  return { pct, per, procs:b.procs.length, complete, ...hostLoad(a,b,pct,complete), joined, left:[...prev.values()].map(r=>r.type),
    maxRendererMsPerSec:complete && busiestRenderer !== null ? +busiestRenderer.toFixed(2) : null };
}

// Preserve the full interval even when a renderer from the previous project
// exits. A second, preselected interval needs its own process continuity proof.
export function endingCpu(first, later, end) {
  if (!later || !(first.now < later.now && end.now - later.now >= 5000)) return null;
  return {offsetMs:later.now-first.now, durationMs:end.now-later.now, ...cpuDelta(later,end)};
}

// Ignore generated instance and region IDs, keeping the actual sequence, patch and strip layout.
export async function layoutHash(page) {
  return digestLayout(await layoutShape(page));
}

export async function layoutShape(page) {
  return page.evaluate(() => {
    const s = window.__wubl, p = s.project;
    // Normalize linked identifiers by position, including sidechain sources, strip sends,
    // groups and automation. Keep all note, patch, timing, FX and bus settings in the hash.
    const ids = new Map();
    function device(d, key) { if (d) ids.set(d.id, key); }
    for (const [i,t] of [...p.tracks,...(p.returns ?? [])].entries()) {
      ids.set(t.id, 'strip-'+i);
      device(t.instrument, 'inst-'+i);
      t.effects.forEach((d,j)=>device(d, 'fx-'+i+'-'+j));
    }
    p.masterEffects?.forEach((d,i)=>device(d,'master-'+i));
    const ref = id => ids.get(id) ?? id;
    const module = d => d && ({...d, id:ref(d.id), sidechain:ref(d.sidechain)});
    const clip = c => c && ({...c, id:undefined});
    const strip = t => ({...t,id:ref(t.id),output:ref(t.output),instrument:module(t.instrument),
      effects:t.effects.map(module), slots:t.slots?.map(clip)});
    const arr = s.arrangement;
    return {
      bpm:p.bpm, swing:p.swing, scenes:p.scenes, launchQuantum:p.launchQuantum, masterVolume:p.masterVolume,
      tracks:p.tracks.map(strip), returns:p.returns?.map(strip), masterEffects:p.masterEffects?.map(module),
      arrangement:{ ...arr,
        lanes:arr.lanes.map(lane=>lane.map(r=>({...r,id:undefined,clip:clip(r.clip)}))),
        automation:arr.automation?.map(a=>({...a,device:a.device.startsWith('mix:') ? 'mix:'+ref(a.device.slice(4)) : ref(a.device),
          param:a.param.startsWith('send:') ? 'send:'+ref(a.param.slice(5)) : a.param})),
      },
    };
  });
}

export function digestLayout(shape) {
  return createHash('sha256').update(JSON.stringify(shape)).digest('hex');
}
