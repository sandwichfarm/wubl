// Install in the page before playback; the callback receives the real native meter stream.
export function installNativeTiming() {
  const st = window.__wubl.studio, original = st.onAudio;
  if (!st.audio.native) { window.__wublNativeTiming = null; return; }
  if (window.__wublNativeTiming) throw Error('Native callback timing already installed');
  const phases = {}, MAX_SAMPLES = 20000;
  let current, observeEnd;
  const counter = (d, key) => Number.isSafeInteger(d?.[key]) && d[key] >= 0 ? d[key] : null;
  function begin(name) {
    const d = st.audio.diagnostics;
    current = {startCallbacks:counter(d,'callbacks'),startOver:counter(d,'overBudgetCallbacks'),lastCallbacks:counter(d,'callbacks'),lastOver:counter(d,'overBudgetCallbacks'),
      samples:[],missing:0,dropped:0,resets:0,overBudgetWindows:0,observedMaxMicros:null,lowestBudgetMicros:null};
    phases[name] = current;
  }
  function readSample(m) {
    const reportedRate = Number.isFinite(m.callbackRate) && m.callbackRate > 0 ? m.callbackRate : null;
    const fallbackRate = Number.isFinite(st.output?.rate) && st.output.rate > 0 ? st.output.rate : null;
    const rate = reportedRate ?? fallbackRate;
    const valid = Number.isFinite(m.maxMicros) && m.maxMicros >= 0 && Number.isFinite(m.buffer) && m.buffer > 0 && rate !== null;
    return {valid,reportedRate,rate};
  }
  function trackCounters(callbacks,over) {
    if (callbacks !== null && current.lastCallbacks !== null && callbacks < current.lastCallbacks) current.resets++;
    if (over !== null && current.lastOver !== null && over < current.lastOver) current.resets++;
    if (callbacks !== null) current.lastCallbacks = callbacks;
    if (over !== null) current.lastOver = over;
  }
  function add(m) {
    if (!current) return;
    const callbacks = counter(m,'callbacks'), over = counter(m,'overBudgetCallbacks');
    const {valid,reportedRate,rate} = readSample(m);
    if (!valid || reportedRate === null || callbacks === null || over === null) current.missing++;
    trackCounters(callbacks,over);
    const share = Number.isFinite(m.maxBudgetShare) && m.maxBudgetShare >= 0 ? m.maxBudgetShare : null;
    // A shared meter window can still include a callback from before the phase.
    if (share > 1 && (over === null || current.startOver === null || over > current.startOver)) current.overBudgetWindows++;
    if (!valid) return;
    const budgetMicros = m.buffer * 1e6 / rate;
    current.observedMaxMicros = Math.max(current.observedMaxMicros ?? 0, m.maxMicros);
    current.lowestBudgetMicros = Math.min(current.lowestBudgetMicros ?? Infinity, budgetMicros);
    if (current.samples.length >= MAX_SAMPLES) { current.dropped++; return; }
    current.samples.push({maxMicros:m.maxMicros,budgetMicros,share,buffer:m.buffer,rate,reportedRate:reportedRate !== null});
  }
  function stats(values) {
    const sorted=values.slice().sort((a,b)=>a-b), q=p=>sorted.length ? sorted[Math.ceil(p*sorted.length)-1] : null;
    return {n:sorted.length,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
  }
  function summarize(p) {
    if (!p) return null;
    const diff=(a,b)=>a !== null && b !== null && b >= a ? b-a : null;
    const callbacks=diff(p.startCallbacks,p.lastCallbacks), overBudgetCallbacks=diff(p.startOver,p.lastOver);
    const missingBaseline = p.startCallbacks === null || p.startOver === null;
    const covered=p !== phases.drain || p.boundary?.observed > p.boundary?.target;
    const complete=covered && !missingBaseline && !p.missing && !p.dropped && !p.resets && callbacks !== null && callbacks > 0 && overBudgetCallbacks !== null && p.samples.length > 0;
    return {boundary:p.boundary,samples:p.samples.length,missing:p.missing,dropped:p.dropped,resets:p.resets,callbacks,overBudgetCallbacks,overBudgetWindows:p.overBudgetWindows,complete,
      observedMaxMicros:p.observedMaxMicros,lowestBudgetMicros:p.lowestBudgetMicros,
      maxMicros:stats(p.samples.map(x=>x.maxMicros)),budgetMicros:stats(p.samples.map(x=>x.budgetMicros)),
      maxBudgetShare:stats(p.samples.flatMap(x=>x.share === null ? [] : [x.share])),
      buffers:[...new Set(p.samples.map(x=>x.buffer))],rates:[...new Set(p.samples.map(x=>x.rate))],
      estimatedRateSamples:p.samples.filter(x=>!x.reportedRate).length};
  }
  st.onAudio = function(m) {
    if (m.t === 'meters') { add(m); observeEnd?.(m); }
    return original.call(this,m);
  };
  window.__wublNativeTiming = {
    begin() { begin('startup'); },
    steady() { begin('steady'); },
    drain() { begin('drain'); },
    // The Rust helper coalesces meter reports, so the latest diagnostics may still
    // precede the last output clock. Cover that clock before closing any probe.
    waitForDrain(timeoutMs=1000) {
      if (!current || current !== phases.drain || current.boundary) throw Error('Expected one native drain boundary');
      const target = counter(st,'audibleFrame');
      const boundary = current.boundary = {target,observed:null};
      if (target === null) return;
      return new Promise(resolve => {
        const finish = () => { clearTimeout(timer); observeEnd = undefined; resolve(); };
        const timer = setTimeout(finish,timeoutMs);
        observeEnd = m => {
          if (counter(m,'frame') > target) {
            boundary.observed = m.frame;
            finish();
          }
        };
      });
    },
    mark(name) {
      if (typeof name !== 'string' || !/^[a-z][a-zA-Z0-9]{0,31}$/.test(name) || Object.hasOwn(phases,name)) throw Error('Invalid or duplicate native timing phase');
      begin(name);
    },
    finish() {
      if (st.onAudio === wrapped) st.onAudio = original;
      current = undefined;
      delete window.__wublNativeTiming;
      return {...Object.fromEntries(Object.entries(phases).map(([name,value])=>[name,summarize(value)])),
        note:'maxBudgetShare pairs elapsed time and budget within each callback. maxMicros is an interval maximum and buffer/rate describe the latest callback. Cumulative overBudgetCallbacks covers collapsed reports and separates phases.'};
    },
  };
  const wrapped = st.onAudio;
}

function coveredClock(boundary) {
  return Number.isSafeInteger(boundary?.target) && boundary.target >= 0 &&
    Number.isSafeInteger(boundary.observed) && boundary.observed > boundary.target;
}

// A sampled over-budget window is negative evidence even when the cumulative counter is absent.
export function nativeTimingStatus(sample) {
  if (!sample) return 'incomplete';
  if (sample.overBudgetWindows > 0 || sample.overBudgetCallbacks > 0) return 'dirty';
  if (sample.boundary !== undefined && !coveredClock(sample.boundary)) return 'incomplete';
  if (sample.complete !== true || !Number.isSafeInteger(sample.samples) || sample.samples < 1 ||
      !Number.isSafeInteger(sample.callbacks) || sample.callbacks < 1 || sample.overBudgetWindows !== 0 ||
      sample.overBudgetCallbacks !== 0 || !Number.isFinite(sample.observedMaxMicros) || sample.observedMaxMicros < 0 ||
      !Number.isFinite(sample.lowestBudgetMicros) || sample.lowestBudgetMicros <= 0) return 'incomplete';
  return 'clean';
}
