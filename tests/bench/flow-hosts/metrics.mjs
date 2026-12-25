import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';

function hostClock() {
  let total = 0, idle = 0;
  const processors = cpus();
  for (const { times } of processors) {
    total += times.user + times.nice + times.sys + times.idle + times.irq;
    idle += times.idle;
  }
  return { total, idle, n: processors.length };
}
function tree(root) {
  const rows = execFileSync('ps', ['-ax', '-o', 'pid=,ppid=,rss=,time='], { encoding: 'utf8' })
    .trim().split('\n').map(line => {
      const [pid, ppid, rss, time] = line.trim().split(/\s+/);
      return { pid: +pid, ppid: +ppid, rss: +rss / 1024, cpu: time.split(':').reduce((n, s) => n * 60 + Number(s), 0) };
    });
  const ids = new Set([root]);
  let count;
  do {
    count = ids.size;
    for (const p of rows) if (ids.has(p.ppid)) ids.add(p.pid);
  } while (ids.size > count);
  const family = rows.filter(p => ids.has(p.pid));
  assert(family.some(p => p.pid === root) && family.length >= 2 && family.every(p => Number.isFinite(p.cpu)));
  return { time: performance.now(), clock: hostClock(), processes: family };
}
async function system(cdp) {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  const processes = processInfo.map(p => ({ pid: p.id, type: p.type, cpu: p.cpuTime }));
  return { time: performance.now(), processes };
}
async function pageTimes(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const result = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
  for (const key of ['ThreadTime', 'TaskDuration', 'ScriptDuration', 'Timestamp']) assert(Number.isFinite(result[key]), key);
  return result;
}
function total(procs, key) {
  return procs.reduce((sum, p) => sum + p[key], 0);
}
function processDelta(a, b, replies) {
  const first = new Map(a.processes.map(p => [p.pid, p.cpu]));
  const joined = [];
  let seconds = 0;
  for (const p of b.processes) {
    if (first.has(p.pid)) {
      seconds += p.cpu - first.get(p.pid);
      first.delete(p.pid);
    } else joined.push(p.pid);
  }
  const gone = [...first.keys()];
  const ms = b.time - a.time;
  return { ms, seconds, pct: seconds * 100000 / ms, us: seconds * 1e6 / replies,
    gone, joined, complete: !gone.length && !joined.length && seconds > 0 };
}
function summarize(start, end, replies) {
  const ps = processDelta(start.os, end.os, replies);
  const cdp = processDelta(start.system, end.system, replies);
  const a = start.page, b = end.page;
  const ms = 1000 * (b.Timestamp - a.Timestamp);
  const scale = 100000 / ms;
  const threadSec = b.ThreadTime - a.ThreadTime;
  const before = start.os.clock, after = end.os.clock;
  const hostPct = 100 * after.n * (1 - (after.idle - before.idle) / (after.total - before.total));
  const portion = key => (b[key] - a[key]) * scale;
  return { ms, main: threadSec * scale, mainUs: 1e6 * threadSec / replies, task: portion('TaskDuration'),
    script: portion('ScriptDuration'), ps, cdp, hostPct, otherPct: ps.complete ? Math.max(0, hostPct - ps.pct) : null,
    rssInitial: total(start.os.processes, 'rss'), rssEnd: total(end.os.processes, 'rss') };
}

export async function counters(browser, page) {
  const cdp = await browser.newBrowserCDPSession();
  const perf = await page.context().newCDPSession(page);
  await perf.send('Performance.enable');
  const root = (await system(cdp)).processes.find(p => p.type.toLowerCase() === 'browser')?.pid;
  assert(root > 0);
  return async config => {
    const start = { os: tree(root), system: await system(cdp), page: await pageTimes(perf) };
    await page.evaluate(c => window.trial.measure(c), config);
    const end = { page: await pageTimes(perf), system: await system(cdp), os: tree(root) };
    const output = await page.evaluate(() => window.trial.summary());
    return { ...output, cpu: summarize(start, end, output.replies), raw: { start, end } };
  };
}
