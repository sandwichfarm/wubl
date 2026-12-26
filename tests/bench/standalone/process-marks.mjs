import assert from 'node:assert/strict';
import { bounded } from './process-link.mjs';

export const validMark = name => typeof name === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(name);
const now = () => process.hrtime.bigint();

function electronCensus({ app, BrowserWindow }) {
  const windows = BrowserWindow.getAllWindows();
  const editor = windows.length === 1 ? windows[0].webContents.getOSProcessId() : null;
  const processInfo = app.getAppMetrics().map(item => ({
    id:item.pid, type:item.type === 'Tab' ? 'renderer' : item.type,
    cpuTime:item.cpu.cumulativeCPUUsage,
  }));
  return { editor, processInfo };
}

export async function counters({ page, browser, app }) {
  const root = browser && await browser.newBrowserCDPSession();
  const pageClock = await page.context().newCDPSession(page);
  await pageClock.send('Performance.enable', {timeDomain:'threadTicks'});
  return {
    system:() => app ? app.evaluate(electronCensus) : root.send('SystemInfo.getProcessInfo'),
    main:() => pageClock.send('Performance.getMetrics'),
    objects:() => ({workers:page.workers().length, frames:page.frames().length}),
    async close() {
      await Promise.allSettled([pageClock.detach(), root?.detach()]);
    },
  };
}

function browserClock(main) {
  const entries = new Map(main?.metrics.map(item => [item.name, item.value]));
  return {
    threadSec:entries.get('ThreadTime') ?? null, processSec:entries.get('ProcessTime') ?? null,
    tickSec:entries.get('Timestamp') ?? null,
  };
}

export function linkRoles(census, ids) {
  const roles = new Map();
  const rows = (census?.processInfo ?? []).map(({id, type, cpuTime}) => {
    const alias = ids.get(id) ?? null;
    const role = /^[\w .-]{1,96}$/.test(type) ? type : 'unknown';
    if (alias) roles.set(id, {id:'p'+alias, role});
    return {alias, role, seconds:cpuTime ?? null, editor:census.editor === id};
  });
  return {roles,rows};
}

async function observe({ name, context, link, clocks, elapsed, leadNs }) {
  const requestNs = elapsed();
  const [sample, system, page] = await Promise.allSettled([
    link.sample(name), bounded(clocks.system()), bounded(clocks.main()),
  ]);
  const replyNs = elapsed();
  const {rows, roles} = linkRoles(system.value, sample.value ?? new Map());
  return {
    roles, record:{
      name, requestNs, replyNs, leadNs, pageMs:context.pageMs ?? null, frame:context.frame ?? null,
      captured:[sample,system,page].map(r => r.status === 'fulfilled'),
      ...browserClock(page.value), ...clocks.objects(), rows,
    },
  };
}

export function marks({ link, clocks, append, schedule = setTimeout }) {
  const origin = now();
  const elapsed = () => Number(now()-origin);
  const known = new Set();
  let active, planned, failure, firstTick, roles = new Map();
  async function mark(name, context = {}) {
    assert.ok(validMark(name) && !known.has(name), 'Invalid or duplicate process boundary');
    known.add(name);
    // Include any graph/sink reads ahead of this call in the same uncertainty bound.
    const leadNs = context.nodeMs===undefined ? 0 : Math.round((performance.now()-context.nodeMs)*1e6);
    assert.ok(Number.isSafeInteger(leadNs) && leadNs>=0);
    if (context.t15) {
      assert.ok(name==='steady-start', 'Settled time must share the steady clock origin');
      planned = schedule(() => mark('settled').catch(error => { failure = error; }),Math.max(0,15000-leadNs/1e6));
    }
    // issue the reads synchronously with the driver's call, even on a busy page
    const observation = observe({name,context,link,clocks,elapsed,leadNs});
    active = Promise.all([active,observation]).then(([, result]) => {
      roles = result.roles;
      const {tickSec} = result.record;
      if (tickSec!==null) {
        firstTick ??= tickSec;
        result.record.tickSec -= firstTick;
      }
      append(result.record);
    });
    return active;
  }
  return {
    mark,
    processRoles:() => new Map(roles),
    async close() {
      clearTimeout(planned);
      try {
        await active;
        if (failure) throw failure;
      } finally { await clocks.close(); }
    },
  };
}
