import { boundary } from '../standalone/capacity-session.mjs';

// The page continues rendering during a delayed timer. Keep the process
// deadline on the independent driver clock and report the observed skew.
export async function playbackWindow(run, options, matrix) {
  const { page } = run;
  if (!matrix) return page.evaluate(collectWindow, options);
  const begin = await boundary(run, 'steady-start');
  const duration = options.secs * 1000;
  const until = begin.pageMs + duration;
  let timer;
  try {
    const ending = new Promise(resolve => {
      timer = setTimeout(resolve, begin.nodeMs + duration - performance.now());
    }).then(() => boundary(run, 'steady-end'));
    const [measurement] = await Promise.all([page.evaluate(collectWindow, {...options, until}), ending]);
    return measurement;
  } finally { clearTimeout(timer); }
}

async function collectWindow({secs, started, until}) {
  const s = window.__wubl, st = s.studio;
  window.__clockProof.mark('steady');
  window.__wublNativeTiming?.steady();
  window.__wublRouterMeter?.begin();
  const x0 = st.xruns, lost0 = st.lostBlocks, f0 = st.audibleFrame, t0 = performance.now();
  const native0 = st.audio?.diagnostics && {...st.audio.diagnostics};
  const startupCounts = (start,native,route) => ({
    xruns:x0-start.xruns, lost:lost0-start.lost, skipped:window.__wublProbe.startupSkipped,
    sinkErrors:route?.sinkErrors ?? null,
    sinkWorkerFailures:route?.sinkWorkerFailures ?? null,
    nativeLost:start.nativeLost===null ? null : native.lost-start.nativeLost,
    late:start.late===null ? null : native.late-start.late,
    dropped:start.dropped===null ? null : native.dropped-start.dropped,
  });
  const startup = startupCounts(started,native0,st.routingDiagnostics);
  const skip0 = st.skippedBlocks;
  let peak = 0, lastTick = t0, reduced = 0, frames = 0, previous = x0;
  const hs = [], heap = [], uiDelay = [], rafGaps = [], fps = new Set(), bad = new Set();
  let lastFrame, raf;
  const onFrame = at => {
    if (lastFrame !== undefined) rafGaps.push(at - lastFrame);
    lastFrame = at;
    frames++;
    raf = requestAnimationFrame(onFrame);
  };
  raf = requestAnimationFrame(onFrame);
  const finish = until ?? t0 + secs * 1000;
  const nextDelay = () => until ? Math.min(100, Math.max(0, finish - performance.now())) : 100;
  while (performance.now() < finish) {
    const delay = nextDelay();
    await new Promise(r => setTimeout(r, delay));
    const tick = performance.now();
    uiDelay.push(Math.max(0, tick - lastTick - delay));
    lastTick = tick;
    if (performance.memory) heap.push(performance.memory.usedJSHeapSize);
    peak = Math.max(peak, ...st.meters.master);
    if (st.xruns > previous) bad.add(Math.floor((tick - t0) / 1000));
    previous = st.xruns;
    hs.push(st.horizonLock ?? st.horizonMs);
    if (st.performanceReport) {
      reduced = Math.max(reduced, st.performanceReport.reduced);
      fps.add(st.performanceReport.fps);
    }
  }
  cancelAnimationFrame(raf);
  const elapsed = performance.now() - t0;
  const routerTiming = window.__wublRouterMeter?.finish();
  window.__clockProof.mark('drain');
  window.__wublNativeTiming?.drain();
  window.__wublProbe.pause();
  const stats = v => {
    v.sort((a,b) => a-b);
    const q = n => v[Math.max(0,Math.ceil(v.length*n)-1)];
    return { n:v.length, p05:q(.05), median:q(.5), p95:q(.95), p99:q(.99), max:q(1) };
  };
  const nativeEnd = st.audio?.diagnostics;
  const native = native0 && nativeEnd ? { callbacks: nativeEnd.callbacks - native0.callbacks, late: nativeEnd.late - native0.late,
    lost: nativeEnd.lost - native0.lost, dropped: nativeEnd.dropped - native0.dropped, buffer: nativeEnd.buffer } : null;
  return { elapsed, native, startup, startupXruns: startup.xruns, routerTiming,
    schedulerSkipped: skip0 === undefined ? null : st.skippedBlocks - skip0, audioSec: (st.audibleFrame - f0) / 48000, xruns: st.xruns - x0, badSeconds: bad.size,
    uiDelay: stats(uiDelay), rafGaps: stats(rafGaps), displayFps: [...fps], frames, heapBytes: stats(heap),
    adaptiveQuality: st.performanceReport?.adaptiveQuality ?? false, reduced, liveLatencyMs: st.liveLatencyMs,
    horizonFinal: st.horizonLock ?? st.horizonMs, horizonMax: Math.max(...hs), horizon: stats(hs), peak, lost: st.lostBlocks - lost0,
    streaming: s.devices.filter(d => d.status === 'streaming').length,
    statuses: s.devices.reduce((o, d) => ((o[d.status] = (o[d.status] ?? 0) + 1), o), {}) };
}
