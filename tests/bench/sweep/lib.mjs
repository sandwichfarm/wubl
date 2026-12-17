// Shared launch helpers for the module-count sweep (#109). Headless Chromium only; macOS for the per-thread CPU readings (ps -M).
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const OUT_DIR = resolve(REPO, 'test-results/sweep');
mkdirSync(OUT_DIR, { recursive: true });
const req = createRequire(REPO + '/package.json');
export const { chromium } = req('playwright');
const { serve } = req(REPO + '/apps/desktop/server.cjs');

export async function launch({ dist = resolve(REPO, 'apps/studio/dist'), channel, query = '' } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'wubl-sweep-'));
  const http = await serve(dist, folder);
  const proc = await chromium.launchServer({
    headless: true,
    ...(channel ? { channel } : {}),
    ignoreDefaultArgs: ['--mute-audio'],
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  const pid = proc.process().pid;
  const browser = await chromium.connect(proc.wsEndpoint());
  const version = browser.version();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(http.origin + '/' + query);
  await page.waitForFunction(() => window.__wubl?.audioError || (window.__wubl?.devices?.length && window.__wubl.audioRunning), null, { timeout: 30000 });
  const err = await page.evaluate(() => window.__wubl.audioError);
  if (err) throw new Error(err);
  async function close() { await browser.close().catch(() => {}); await proc.close().catch(() => {}); http.close(); }
  return { browser, page, pid, version, errors, close };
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
export function sample(pid) {
  const t = tree(pid);
  return { now: performance.now(), cpu: t.reduce((n, r) => n + r.cpu, 0), rss: t.reduce((n, r) => n + r.rss, 0), procs: t };
}
export function cpuDelta(a, b) {
  const pct = ((b.cpu - a.cpu) * 100000) / (b.now - a.now);
  const per = {};
  const prev = new Map(a.procs.map((r) => [r.pid, r]));
  for (const r of b.procs) {
    const k = r.type + (r.util ? ':' + r.util.split('.').pop() : '');
    per[k] = (per[k] ?? 0) + ((r.cpu - (prev.get(r.pid)?.cpu ?? 0)) * 100000) / (b.now - a.now);
  }
  return { pct, per, procs: b.procs.length };
}

// Per-thread CPU seconds of one process (macOS ps -M; thread 0 is the main thread).
export function threadTimes(pid) {
  const lines = execFileSync('ps', ['-M', '-p', String(pid)], { encoding: 'utf8' }).trim().split('\n').slice(1);
  const sec = (s) => s.split(':').reduce((n, x) => n * 60 + Number(x), 0);
  return lines.map((l) => { const m = l.match(/(\d+:\d+\.\d+)\s+(\d+:\d+\.\d+)/); return m ? sec(m[1]) + sec(m[2]) : 0; });
}
export function threadDelta(a, b, ms) {
  const d = b.map((v, i) => ((v - (a[i] ?? 0)) * 1000) / (ms / 1000));
  const others = d.slice(1).map((v, i) => [i + 1, +v.toFixed(1)]).sort((x, y) => y[1] - x[1]).slice(0, 4);
  return { mainMsPerSec: +d[0].toFixed(1), allMsPerSec: +d.reduce((n, v) => n + v, 0).toFixed(1), threads: b.length, topOthers: others };
}
