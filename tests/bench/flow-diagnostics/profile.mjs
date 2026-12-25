import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { observer, usage } from './processes.mjs';
import { beginTrace } from './trace.mjs';

const interval = 65536;
const fields = ['ThreadTime','ProcessTime','ScriptDuration','TaskDuration','LayoutDuration',
  'JSHeapUsedSize','JSHeapTotalSize','Nodes','Documents','Frames'];

async function metrics(cdp) {
  const values = await cdp.send('Performance.getMetrics').catch(() => null);
  const all = new Map(values?.metrics.map(m => [m.name, m.value]) ?? []);
  return Object.fromEntries(fields.map(key => [key, all.get(key) ?? null]));
}

function audio() {
  const s = window.__wubl, st = s.studio;
  return {
    playing:s.playing, streaming:s.devices.filter(d => d.status === 'streaming').length,
    reduced:st.performanceReport?.reduced ?? null, adaptive:st.performanceReport?.adaptiveQuality ?? null,
    xruns:st.xruns, lost:st.lostBlocks, skipped:st.skippedBlocks ?? null, frame:st.audibleFrame,
    peak:Math.max(...st.meters.master), horizon:st.horizonLock ?? st.horizonMs,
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

function delta(before, after) {
  return typeof before === 'number' && after >= before && after !== null ? after-before : null;
}

function totals(records, count) {
  const first = records[0], last = records.at(-1), elapsedMs = last.atMs - first.atMs;
  const diff = key => delta(first.audio[key], last.audio[key]);
  const threadSec = delta(first.metrics.ThreadTime, last.metrics.ThreadTime);
  const processes = usage(records.map(r => r.processes));
  return {
    elapsedMs, processes, mainThreadPct:threadSec === null ? null : 100000 * threadSec / elapsedMs,
    xruns:diff('xruns'), lost:diff('lost'), skipped:diff('skipped'),
    observedFrames:diff('frame'), peak:Math.max(...records.map(r => r.audio.peak)),
    observedStreaming:records.every(r => r.audio.playing && r.audio.streaming === count),
  };
}

export async function profile({ browser, page, pid }, signal, count) {
  const cdp = await browser.newBrowserCDPSession();
  const renderer = await page.context().newCDPSession(page);
  const { snapshot, roles } = observer(pid, cdp, signal);
  const records = [];
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.seek(56 * 3840);
    s.togglePlay();
  });
  await page.waitForTimeout(2000);
  await renderer.send('Performance.enable', { timeDomain:'threadTicks' }).catch(() => renderer.send('Performance.enable'));
  const stopTrace = await beginTrace(cdp, roles);
  const stopSampling = await startSampling(renderer);
  const start = performance.now();
  for (const at of [0, 8500, 17000, 25500, 34000]) {
    await delay(Math.max(0, at + start - performance.now()), undefined, { signal });
    const [processes, counters, state] = await Promise.all([snapshot(), metrics(renderer), page.evaluate(audio)]);
    records.push({ atMs:performance.now()-start, processes, metrics:counters, audio:state });
  }
  const allocations = await stopSampling();
  const trace = await stopTrace();
  const tracedMs = performance.now() - start;
  const afterDump = await snapshot();
  await page.evaluate(() => { if (window.__wubl.playing) window.__wubl.togglePlay(); });
  const result = totals(records, count);
  assert.ok(result.observedFrames > 0, 'No frame progress');
  return { result, records, allocations, trace, tracedMs, afterDump };
}
