import { bit, percentiles } from './capacity-windows.mjs';

const stageKeys = ['planned','admitted','posted','arrived','accepted','committed','submitted','enqueued','consumed'];
const stageCounts = () => Object.fromEntries(stageKeys.map(key => [key, 0]));
const eventKeys = stageKeys.slice(1,6);

function accumulator() {
  const failures = {
    rejected:0, silent:0, skipped:0, timeout:0, cancelled:0,
    stale:0, late:0, degraded:0, missing:0, duplicate:0,
  };
  return {
    stages:stageCounts(), stageFrames:stageCounts(), failures, dispatch:[], headroom:[],
    enqueueHistogram:new Map(), observedLead:null, actualLead:null, rows:0, consumedFrames:0,
    partialLanes:0, quietQuanta:0, wrongRoute:0, expectedMissing:0, unprimed:0,
  };
}

function add(state, key, frames) {
  state.stages[key]++;
  state.stageFrames[key] += frames;
}

function stageFailures(failures, mask) {
  if (((mask & 32) && !(mask & 1)) || ((mask & 4) && !(mask & 8))) failures.rejected++;
  if ((mask & 8) && !(mask & 16)) failures.stale++;
  if ((mask & 63) !== 63) failures.missing++;
  if (mask & 64) failures.degraded++;
}

function modules(state, graph, i, span) {
  const { columns:c, count } = graph;
  if (!c.planned[i]) state.failures.skipped++;
  let committed = 0;
  for (let device=0; device<count; device++) {
    const mask = c.stages[i * count + device] ?? 0;
    add(state, 'planned', span);
    for (let k=0; k<eventKeys.length; ++k) if (mask & 1 << k) add(state, eventKeys[k], span);
    stageFailures(state.failures, mask);
    if ((mask & 63) === 63) committed++;
  }
  const flags = c.failures[i];
  if (flags & 1) state.failures.stale++;
  if (flags & 2) state.failures.duplicate++;
  if (flags & 4) state.failures.timeout++;
  if (flags & 8) state.failures.cancelled++;
  if (committed !== count || c.done[i] !== count) return;
  if (c.commit[i] < c.dispatch[i] || c.submit[i] < c.commit[i]) { state.failures.missing++; return; }
  state.dispatch.push(c.commit[i] - c.dispatch[i]);
  if (c.cursor[i] >= 0) {
    const lead = graph.firstFrame + i * 512 - c.cursor[i];
    state.observedLead = Math.max(state.observedLead ?? -Infinity, lead);
  }
}

function enqueue(state, sink, i, span) {
  const { columns:c, lanes } = sink;
  let latest = Infinity, accepted = 0;
  for (let k=0; k<lanes.length; ++k) {
    const slot = i * lanes.length + k;
    const outcome = c.admission[slot];
    if (!outcome) { state.failures.missing++; continue; }
    const margin = c.margin[slot];
    state.enqueueHistogram.set(margin, (state.enqueueHistogram.get(margin) ?? 0) + 1);
    if (margin < 0) state.failures.late++;
    if (outcome !== 1 && outcome !== 2) { state.failures.rejected++; continue; }
    add(state, 'enqueued', span);
    accepted++;
    latest = Math.min(latest, margin);
    state.actualLead = Math.max(state.actualLead ?? -Infinity, margin);
  }
  if (accepted === lanes.length) state.headroom.push(latest);
}

function completeQuantum(state, { sink, fixed }, q) {
  const { columns:c, lanes, coverage } = sink;
  let complete = true;
  if (c.quiet[q]) state.quietQuanta++;
  for (const lane of lanes) {
    const expected = bit(c.expected,q,lane), present = bit(c.present,q,lane);
    if (fixed && !bit(c.direct,q,lane)) state.wrongRoute++;
    if (!expected && fixed) state.unprimed++;
    if (coverage.has(q*73 + lane) || !present) complete = false;
    if (!present && (expected || fixed)) state.expectedMissing++;
  }
  return complete;
}

function consumption(state, inputs, {lo, hi}) {
  const { columns:c, lanes, coverage } = inputs.sink;
  let covered = 0;
  for (let q=lo; q<hi; ++q) if (completeQuantum(state, inputs, q)) covered += 128;
  for (const lane of lanes) {
    let count = 0;
    for (let q=lo; q<hi; ++q) {
      if (!bit(c.present,q,lane)) continue;
      const partial = coverage.get(q * 73 + lane);
      if (partial !== undefined) state.partialLanes++;
      count += partial ?? 128;
    }
    state.stageFrames.consumed += count;
    if (count === (hi-lo) * 128) state.stages.consumed++;
    else state.failures.missing++;
  }
  state.consumedFrames += covered;
}

function observePlan(state, inputs, i, limits) {
  const { graph, sink, fixed } = inputs;
  const { lo, hi } = limits;
  const span = (hi-lo) * 128;
  state.rows++;
  modules(state, graph, i, span);
  for (const lane of sink.lanes) {
    if (bit(graph.columns.submitted,i,lane)) add(state,'submitted',span);
    else state.failures.missing++;
  }
  enqueue(state, sink, i, span);
  consumption(state, {sink, fixed}, limits);
}

// The two endpoint plans may straddle a phase edge. Count one observed lane
// or processor for each intersecting interval, but only its overlapping frames.
export function inspectInterval({ graph, sink, fixed }, [start, end]) {
  const state = accumulator();
  const from = (start - graph.firstFrame) / 128, until = (end - graph.firstFrame) / 128;
  if (Number.isInteger(from) && Number.isInteger(until) && from >= 0 && until > from && until <= graph.length*4) {
    for (let i=Math.floor(from/4); i<Math.ceil(until/4); i++) {
      observePlan(state, {graph,sink,fixed}, i, {lo:Math.max(from,i*4), hi:Math.min(until,i*4+4)});
    }
  } else state.failures.missing++;
  const { dispatch, headroom, enqueueHistogram, ...counts } = state;
  return {
    ...counts, dispatch:percentiles(dispatch), headroom:percentiles(headroom),
    enqueues:[...enqueueHistogram].sort((a,b)=>a[0]-b[0]), startFrame:start, endFrame:end,
  };
}
