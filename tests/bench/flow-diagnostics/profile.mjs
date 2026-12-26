import { setTimeout as delay } from 'node:timers/promises';
import { unmodified } from './plan.mjs';
import { beginTrace, roleHistory, summarizeTrace } from './trace.mjs';

const interval = 65536;
const fields = ['ThreadTime','ProcessTime','Timestamp','ScriptDuration','TaskDuration','LayoutDuration',
  'JSHeapUsedSize','JSHeapTotalSize','Nodes','Documents','Frames'];
const checkpoints = [0,8500,17000,25500,34000];

async function metrics(cdp) {
  const values = await cdp.send('Performance.getMetrics').catch(() => null);
  const all = new Map(values?.metrics.map(m => [m.name, m.value]) ?? []);
  return Object.fromEntries(fields.map(key => [key, all.get(key) ?? null]));
}

function audio() {
  const s = window.__wubl, st = s.studio, report = st.performanceReport;
  return {
    pageMs:performance.now(), playing:s.playing, streaming:s.devices.filter(d => d.status === 'streaming').length,
    reduced:report?.reduced ?? null, adaptive:report?.adaptiveQuality ?? null,
    xruns:st.xruns, lost:st.lostBlocks, skipped:st.skippedBlocks ?? null, frame:st.audibleFrame,
    peak:st.meters?.master?.length ? Math.max(...st.meters.master) : null, horizon:st.horizonLock,
  };
}

export function allocation(profile) {
  if (!profile?.head) return null;
  let bytes = 0, nodes = 0;
  const stack = [profile.head];
  while (stack.length) {
    const node = stack.pop();
    if (!Number.isFinite(node.selfSize) || node.selfSize < 0) return null;
    nodes++;
    bytes += node.selfSize;
    for (const child of node.children ?? []) stack.push(child);
  }
  return { interval, bytes, nodes, samples:profile.samples?.length ?? null };
}

async function startSampling(cdp) {
  const options = { samplingInterval:interval, includeObjectsCollectedByMajorGC:true, includeObjectsCollectedByMinorGC:true };
  const enabled = await cdp.send('HeapProfiler.startSampling', options).then(() => true, () => false);
  return async () => {
    if (!enabled) return null;
    const profile = await cdp.send('HeapProfiler.stopSampling').catch(() => null);
    return allocation(profile?.profile);
  };
}

function totals(records, count) {
  const first = records[0], last = records.at(-1), elapsedMs = last.atMs - first.atMs;
  const diff = key => {
    const values = records.map(r => r.audio[key]);
    const valid = values.every((n,i) => Number.isFinite(n) && (!i || n >= values[i-1]));
    return valid ? values.at(-1) - values[0] : null;
  };
  const peaks = records.map(r => r.audio.peak);
  return {
    elapsedMs, xruns:diff('xruns'), lost:diff('lost'), skipped:diff('skipped'),
    observedFrames:diff('frame'), peak:peaks.every(Number.isFinite) ? Math.max(...peaks) : null,
    observedStreaming:records.every(r => r.audio.playing && r.audio.streaming === count),
  };
}

async function collectSample(session, ctx, at) {
  const { row, clock, roles, renderer } = ctx;
  const edge = at === 0 ? 'start' : at === 34000 ? 'end' : String(at);
  row.stage = 'profile-' + edge;
  const requestMs = clock();
  const [state, counters] = await Promise.all([
    session.page.evaluate(audio), renderer ? metrics(renderer) : null, session.mark(row.stage),
  ]);
  const processes = roles.observe(session.processRoles());
  row.records.push({ scheduledMs:at, requestMs, atMs:clock(), processes, metrics:counters, audio:state });
}

async function drain(session, ctx) {
  const { row, clock, pause, mark } = ctx;
  await pause(Math.max(0,34250-clock()));
  row.drainAtMs = clock();
  await mark('drain-end');
  await session.page.evaluate(() => { if (window.__wubl.playing) window.__wubl.togglePlay(); });
}

async function captureSegment(session, ctx, target) {
  const { row, clock, roles, cdp, pause, mark, stopSampling } = ctx;
  const first = target === checkpoints[1];
  const requestedMs = first ? ctx.traceRequestedMs : clock();
  const stop = first ? ctx.firstTrace : cdp && await beginTrace(cdp, roles.roles);
  const startMs = first ? 0 : clock();
  await pause(Math.max(0, target-clock()));
  const last = target === 34000;
  if (last) await mark('steady-end');
  await collectSample(session, ctx, target);
  // A slow trace shutdown must never become extra playback time.
  const endMs = clock();
  const [trace, allocations] = await Promise.all([
    stop?.(last), last && stopSampling?.(), last && drain(session,ctx),
  ]);
  if (trace) row.segments.push({ ...trace, requestedMs, startMs, endMs, collectedMs:clock() });
  if (last && stopSampling) row.allocations = allocations;
}

async function telemetry({ browser, page }) {
  const cdp = await browser.newBrowserCDPSession();
  const renderer = await page.context().newCDPSession(page);
  await renderer.send('Performance.enable', { timeDomain:'threadTicks' });
  return { cdp, renderer };
}

// The native recorder owns process identities and fixed-time samples in every
// mode. Only the memory arm adds CDP heap sampling and browser tracing.
export async function profile(session, ctx) {
  const { row, signal, services } = ctx;
  const { now = () => performance.now(), wait = delay } = services;
  const graph = !unmodified(row);
  const pause = ms => wait(ms, undefined, { signal });
  const mark = name => graph ? services.boundary(session, name) : session.mark(name);
  const roles = roleHistory();
  const instruments = row.series === 'memory' ? await telemetry(session) : {};
  const { page } = session;
  row.records = [];
  if (instruments.cdp) row.segments = [];
  await pause(900); // Graph readiness already included 600 ms of the original 1.5 s settle.
  row.stage = 'play';
  row.beforePlay = await page.evaluate(audio);
  if (graph) await services.startObservation(session);
  await mark('play');
  await page.evaluate(() => {
    const s = window.__wubl;
    s.seek(56 * 3840);
    globalThis.__flowGraph?.press();
    s.togglePlay();
  });
  await pause(2000);
  row.stage = 'steady-start';
  const setup = now();
  const stopSampling = instruments.renderer && await startSampling(instruments.renderer);
  // Chromium lazily starts a process for tracing. Include that process at both
  // edges rather than invalidating every strict and fixed-time memory window.
  const requested = now();
  const firstTrace = instruments.cdp && await beginTrace(instruments.cdp, roles.roles);
  const start = now(), clock = () => now()-start;
  row.profileSetupMs = start-setup;
  const sampling = {
    ...instruments, row, roles, clock, mark, pause, stopSampling, firstTrace, traceRequestedMs:requested-start,
  };
  await mark('steady-start');
  await collectSample(session, sampling, 0);
  for (const at of checkpoints.slice(1)) await captureSegment(session, sampling, at);
  row.result = totals(row.records, row.count);
  row.stage = 'finish-profile';
  if (stopSampling) {
    await session.mark('profile-dump');
    row.afterDump = roles.observe(session.processRoles());
    row.trace = summarizeTrace(row.segments, row.afterDump.reused);
    delete row.segments;
  }
  if (graph) await services.endObservation(session);
}
